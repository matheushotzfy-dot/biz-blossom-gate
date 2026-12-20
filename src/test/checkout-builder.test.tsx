import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";

/* Supabase falso: registra cada chamada (tabela, operação, dados, filtros) e responde pelo que o teste definir. */
type Call = { table: string; op: string; payload?: Record<string, unknown>; filters: unknown[][] };
const h = vi.hoisted(() => ({
  calls: [] as Call[],
  respond: (_call: Call): { data?: unknown; error?: unknown } => ({ data: null, error: null }),
  uploads: [] as string[],
  uploadError: null as null | { message: string },
  navigate: [] as unknown[][],
  toasts: [] as string[],
  preview: null as null | { payload: { product: Record<string, unknown>; bumps: Array<{ bumpId: string; id: string }> }; focus: string | null },
  products: [] as unknown[],
  uploadGate: null as null | Promise<void>,
  updateGate: null as null | Promise<void>,
}));

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const call: Call = { table, op: "select", filters: [] };
    const chain: Record<string, unknown> = {};
    const filter = (name: string) => (...args: unknown[]) => { call.filters.push([name, ...args]); return chain; };
    Object.assign(chain, {
      select: () => chain, maybeSingle: () => chain,
      insert: (payload: Record<string, unknown>) => { call.op = "insert"; call.payload = payload; return chain; },
      update: (payload: Record<string, unknown>) => { call.op = "update"; call.payload = payload; return chain; },
      delete: () => { call.op = "delete"; return chain; },
      eq: filter("eq"), neq: filter("neq"), is: filter("is"), in: filter("in"), order: filter("order"),
      then: (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) => { h.calls.push(call); const gate = call.op === "update" && call.table === "products" ? h.updateGate : null; return Promise.resolve(gate).then(() => ({ data: null, error: null, ...h.respond(call) })).then(resolve, reject); },
    });
    return chain;
  };
  const storage = { from: () => ({
    upload: async (path: string) => { h.uploads.push(path); if (h.uploadGate) await h.uploadGate; return { data: h.uploadError ? null : {}, error: h.uploadError }; },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
  }) };
  return { supabase: { from, storage } };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useSellerSkin", () => ({ useSellerSkin: () => undefined }));
vi.mock("@/hooks/useQueryData", () => ({
  useProducts: () => ({ data: h.products, isLoading: false, isError: false, refetch: () => undefined }),
  useCoupons: () => ({ data: [] }),
}));
vi.mock("@/features/public-checkout/copyText", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("sonner", () => ({ toast: { success: (m: string) => { h.toasts.push(m); }, error: (m: string) => { h.toasts.push(m); } } }));
vi.mock("react-router-dom", async (original) => ({ ...(await original<typeof import("react-router-dom")>()), useNavigate: () => (...args: unknown[]) => { h.navigate.push(args); } }));
vi.mock("@/components/products/CheckoutLivePreview", () => ({
  CheckoutLivePreview: (props: { payload: never; focus?: string | null }) => { h.preview = { payload: props.payload, focus: props.focus ?? null }; return <div data-testid="preview" />; },
}));

import CheckoutBuilder from "@/pages/vendas/CheckoutBuilder";
import CheckoutList from "@/pages/vendas/Checkout";
import {
  bumpCandidates, bumpState, buttonLook, colorIssue, diffRow, effective, fromProduct, liveBumpCounts, moveBump, nextSortOrder,
  previewOf, rowOf, snapshotOf, savedSnapshotOf, sortBumps, timerIssue, toRow, type BumpProduct, type BumpRow, type Product,
} from "@/features/checkout-builder/builderModel";

const product = (over: Partial<Product> = {}): Product => ({
  id: "p1", user_id: "u1", name: "Método Escala 10x", description: "Passo a passo.", price: 297, status: "active", image_url: null, display_name: "Lucker",
  checkout_url: "https://app.test/pay/esc10x", checkout_pix_enabled: true, checkout_credit_card_enabled: true, checkout_boleto_enabled: false,
  checkout_email_confirm: true, checkout_address_required: false, checkout_button_color: "#10b981", checkout_theme: "gray",
  checkout_timer_enabled: true, checkout_timer_minutes: 15, checkout_guarantee_enabled: true, checkout_social_proof: true,
  checkout_banner_desktop_url: null, checkout_banner_mobile_url: null, deleted_at: null, ...over,
} as Product);
const other = (id: string, over: Partial<BumpProduct> = {}): BumpProduct => ({ id, name: `Produto ${id}`, description: null, price: 47, image_url: null, status: "active", ...over });
const bump = (id: string, target: string, sort: number, active = true): BumpRow => ({ id, bump_product_id: target, sort_order: sort, is_active: active });

const writes = (table: string, op: string) => h.calls.filter((c) => c.table === table && c.op === op);

function server(over: { product?: Product | null; productError?: unknown; account?: Record<string, boolean> | null; bumps?: BumpRow[]; bumpsError?: unknown; others?: BumpProduct[]; updateErrors?: number; insert?: Record<string, unknown>; insertError?: unknown } = {}) {
  let failures = over.updateErrors ?? 0;
  h.respond = (call) => {
    if (call.table === "profiles") return over.account === null ? { error: { message: "rede" } } : { data: over.account ?? { pix_enabled: true, credit_card_enabled: true, boleto_enabled: true } };
    if (call.table === "products" && call.op === "update") { if (failures > 0) { failures -= 1; return { error: { message: "rede" } }; } return { error: null }; }
    if (call.table === "products" && call.filters.some((f) => f[0] === "neq")) return { data: over.others ?? [other("p3"), other("p7", { price: 39.9 })] };
    if (call.table === "products") return over.productError ? { error: over.productError } : { data: over.product === undefined ? product() : over.product };
    if (call.table === "order_bumps" && call.op === "select") return over.bumpsError ? { error: over.bumpsError } : { data: over.bumps ?? [] };
    if (call.table === "order_bumps" && call.op === "insert") return over.insertError ? { error: over.insertError } : { data: { id: "nb1", is_active: true, ...call.payload, ...over.insert } };
    return { data: null, error: null };
  };
}

function open(state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/vendas/produtos/p1/checkout-builder", state, key: "abc" }]}>
      <Routes><Route path="/vendas/produtos/:productId/checkout-builder" element={<CheckoutBuilder />} /></Routes>
    </MemoryRouter>,
  );
}
const ready = () => screen.findByText("Tudo salvo");

Object.assign(URL, { createObjectURL: () => "blob:http://localhost/teste", revokeObjectURL: () => undefined });

beforeEach(() => { h.uploadGate = null; h.updateGate = null; h.calls = []; h.uploads = []; h.uploadError = null; h.navigate = []; h.toasts = []; h.preview = null; h.products = []; server(); });
afterEach(() => { cleanup(); });

/* ───────────────────────── Regras puras ───────────────────────── */

describe("o que o construtor grava", () => {
  it("só as colunas que mudaram, com a cor em minúsculas e nunca um endereço temporário", () => {
    const saved = rowOf(product());
    const next = toRow({ ...fromProduct(product()), theme: "dark", buttonColor: " #F97316 ", bannerDesktop: "blob:http://x/1" });
    expect(diffRow(saved, next)).toEqual({ checkout_theme: "dark", checkout_button_color: "#f97316" });
    expect(toRow({ ...fromProduct(product()), bannerDesktop: "blob:x" }, { desktop: "https://cdn.test/a.jpg?v=1" }).checkout_banner_desktop_url).toBe("https://cdn.test/a.jpg?v=1");
    expect(Object.keys(next)).not.toContain("checkout_social_proof");
  });

  it("forma que a conta não libera fica desligada, e abrir a tela não vira gravação", () => {
    const s = fromProduct(product({ checkout_boleto_enabled: true }));
    const cut = effective(s, { pix: true, card: true, boleto: false });
    expect(cut.boleto).toBe(false);
    expect(effective(s, null).boleto).toBe(true);
    expect(snapshotOf(cut)).toBe(savedSnapshotOf(toRow(cut)));
  });

  it("valida cor e cronômetro como o checkout", () => {
    expect(colorIssue({ buttonColor: "#10b98" })).toMatch(/#10b981/);
    expect(colorIssue({ buttonColor: "#10B981" })).toBeNull();
    expect(timerIssue({ timerEnabled: true, timerMinutes: "61" })).toMatch(/1 a 60/);
    expect(timerIssue({ timerEnabled: true, timerMinutes: "1e1" })).not.toBeNull();
    expect(timerIssue({ timerEnabled: false, timerMinutes: "" })).toBeNull();
  });

  it("texto do botão segue o contraste que o checkout usa", () => {
    expect(buttonLook("#eab308").color).toBe("#0b1220");
    expect(buttonLook("#1f2937").color).toBe("#ffffff");
    expect(buttonLook("vermelho").background).toBe("#10b981");
  });
});

describe("ordem e escolha das ofertas", () => {
  it("nova oferta entra depois da maior posição, mesmo depois de remover uma", () => {
    expect(nextSortOrder([])).toBe(0);
    expect(nextSortOrder([bump("a", "x", 1), bump("b", "y", 2)])).toBe(3);
  });

  it("mover troca as posições e regrava só o que mudou", () => {
    const rows = [bump("a", "x", 0), bump("b", "y", 1), bump("c", "z", 2)];
    const plan = moveBump(rows, "c", -1)!;
    expect(plan.rows.map((r) => r.id)).toEqual(["a", "c", "b"]);
    expect(plan.changes).toEqual([{ id: "c", sort_order: 1 }, { id: "b", sort_order: 2 }]);
    expect(moveBump(rows, "a", -1)).toBeNull();
    expect(sortBumps([bump("b", "y", 1), bump("a", "x", 1), bump("c", "z", 0)]).map((r) => r.id)).toEqual(["c", "b", "a"]);
  });

  it("candidatos: seus, no ar, com preço, ainda não usados e nunca o próprio produto", () => {
    const products = [other("p1"), other("p3"), other("p4", { status: "inactive" }), other("p5", { price: 0 }), other("p7")];
    expect(bumpCandidates(products, [bump("a", "p3", 0)], "p1").map((p) => p.id)).toEqual(["p7"]);
    expect(bumpCandidates(products, [bump("a", "p3", 0)], "p1", "p3").map((p) => p.id)).toEqual(["p3", "p7"]);
  });

  it("a prévia recebe só o que o comprador veria, na ordem do checkout", () => {
    const products = [other("p3"), other("p4", { status: "inactive" }), other("p7")];
    const rows = [bump("b2", "p7", 2), bump("b1", "p3", 1, false), bump("b3", "p4", 0), bump("b0", "p3", 3)];
    expect(bumpState(rows[1], products[0])).toBe("paused");
    expect(bumpState(rows[2], products[1])).toBe("offline");
    const preview = previewOf(product(), fromProduct(product()), rows, products);
    expect(preview.bumps.map((b) => b.bumpId)).toEqual(["b2", "b0"]);
    expect(liveBumpCounts([{ product_id: "p1", bump_product_id: "p7", is_active: true }, { product_id: "p1", bump_product_id: "p3", is_active: false }, { product_id: "p1", bump_product_id: "p4", is_active: true }], [product({ id: "p7", price: 10 }), product({ id: "p3" }), product({ id: "p4", status: "inactive" })]).get("p1")).toBe(1);
  });
});

/* ───────────────────────── Tela ───────────────────────── */

describe("construtor: carga e salvamento automático", () => {
  it("abre com o produto lido agora, sem gravar nada, e a prévia mostra o que está salvo", async () => {
    server({ product: product({ checkout_theme: "dark", checkout_boleto_enabled: true }), account: { pix_enabled: true, credit_card_enabled: true, boleto_enabled: false } });
    open({ product: product({ checkout_theme: "white" }) });
    await ready();
    expect(screen.getByRole("radio", { name: /Escuro/ })).toHaveAttribute("aria-checked", "true");
    await act(async () => { await new Promise((r) => setTimeout(r, 1400)); });
    expect(writes("products", "update")).toHaveLength(0);
    expect(h.preview?.payload.product).toMatchObject({ checkout_theme: "dark", checkout_boleto_enabled: false });
  });

  it("muda o tema e grava só essa coluna, depois mostra Tudo salvo", async () => {
    open();
    await ready();
    fireEvent.click(screen.getByRole("radio", { name: /Escuro/ }));
    expect(screen.getByText("Salvando…")).toBeInTheDocument();
    expect(h.preview?.payload.product).toMatchObject({ checkout_theme: "dark" });
    await waitFor(() => expect(writes("products", "update")).toHaveLength(1), { timeout: 3000 });
    expect(writes("products", "update")[0].payload).toEqual({ checkout_theme: "dark" });
    expect(writes("products", "update")[0].filters).toEqual(expect.arrayContaining([["eq", "id", "p1"], ["eq", "user_id", "u1"]]));
    await screen.findByText("Tudo salvo");
  });

  it("falha mostra Não salvou e Tentar de novo grava", async () => {
    server({ updateErrors: 1 });
    open();
    await ready();
    fireEvent.click(screen.getByRole("radio", { name: /Branco/ }));
    await screen.findByText("Não salvou", {}, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByText("Tudo salvo");
    expect(writes("products", "update")).toHaveLength(2);
  });

  it("cor incompleta não é gravada e a tela diz o que corrigir", async () => {
    open();
    await ready();
    fireEvent.change(screen.getByLabelText("Código da cor"), { target: { value: "#12" } });
    expect(screen.getByText("Corrija o campo marcado para salvar")).toBeInTheDocument();
    expect(screen.getByText(/Use o formato #10b981/)).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 1400)); });
    expect(writes("products", "update")).toHaveLength(0);
  });

  it("Voltar grava na hora e volta para a tela de onde veio", async () => {
    open();
    await ready();
    fireEvent.click(screen.getByRole("tab", { name: "Conteúdo" }));
    fireEvent.click(screen.getByRole("switch", { name: "Mostrar cronômetro" }));
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    await waitFor(() => expect(h.navigate).toEqual([[-1]]));
    expect(writes("products", "update")[0].payload).toEqual({ checkout_timer_enabled: false });
  });

  it("Voltar com campo inválido pergunta antes de sair", async () => {
    open();
    await ready();
    fireEvent.change(screen.getByLabelText("Código da cor"), { target: { value: "azul" } });
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Tem um campo para corrigir")).toBeInTheDocument();
    expect(h.navigate).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Sair sem essa mudança" }));
    await waitFor(() => expect(h.navigate).toEqual([[-1]]));
    expect(writes("products", "update")).toHaveLength(0);
  });

  it("banner sobe antes de gravar; se o envio falha, nada é gravado", async () => {
    h.uploadError = { message: "falhou" };
    open();
    await ready();
    fireEvent.click(screen.getByRole("tab", { name: "Conteúdo" }));
    const file = new File(["x"], "topo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Escolher a imagem do banner do computador"), { target: { files: [file] } });
    await screen.findByText("Não salvou", {}, { timeout: 3000 });
    expect(h.uploads).toEqual(["u1/p1-desktop.png"]);
    expect(writes("products", "update")).toHaveLength(0);

    h.uploadError = null;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByText("Tudo salvo");
    expect(String(writes("products", "update")[0].payload?.checkout_banner_desktop_url)).toMatch(/^https:\/\/cdn\.test\/u1\/p1-desktop\.png\?v=\d+$/);
  });

  it("conta sem as formas conferidas avisa e não trava nenhuma", async () => {
    server({ account: null });
    open();
    await ready();
    fireEvent.click(screen.getByRole("tab", { name: "Pagamento" }));
    expect(screen.getByText("Não conferimos as formas liberadas na sua conta")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Aceitar boleto" })).not.toBeDisabled();
  });

  it("forma bloqueada na conta aparece desligada e sem como ligar", async () => {
    server({ account: { pix_enabled: true, credit_card_enabled: false, boleto_enabled: false } });
    open();
    await ready();
    fireEvent.click(screen.getByRole("tab", { name: "Pagamento" }));
    const card = screen.getByRole("switch", { name: "Aceitar cartão de crédito" });
    expect(card).toBeDisabled();
    expect(card).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByText(/Não liberado na sua conta/)).toHaveLength(2);
  });

  it("banner trocado enquanto o anterior subia não se perde", async () => {
    let release: () => void = () => undefined;
    h.uploadGate = new Promise((r) => { release = r; });
    open();
    await ready();
    fireEvent.click(screen.getByRole("tab", { name: "Conteúdo" }));
    const input = screen.getByLabelText("Escolher a imagem do banner do computador");
    fireEvent.change(input, { target: { files: [new File(["a"], "a.png", { type: "image/png" })] } });
    await waitFor(() => expect(h.uploads).toHaveLength(1), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Trocar imagem" }));
    fireEvent.change(input, { target: { files: [new File(["bb"], "b.webp", { type: "image/webp" })] } });
    h.uploadGate = null;
    await act(async () => { release(); });
    // O segundo arquivo também sobe e é o último gravado.
    await waitFor(() => expect(h.uploads).toEqual(["u1/p1-desktop.png", "u1/p1-desktop.webp"]), { timeout: 4000 });
    await waitFor(() => expect(String(writes("products", "update").at(-1)?.payload?.checkout_banner_desktop_url)).toMatch(/p1-desktop\.webp\?v=/), { timeout: 4000 });
    await screen.findByText("Tudo salvo");
  });

  it("Voltar durante um salvamento espera ele terminar e sai", async () => {
    let release: () => void = () => undefined;
    open();
    await ready();
    h.updateGate = new Promise((r) => { release = r; });
    fireEvent.click(screen.getByRole("radio", { name: /Branco/ }));
    await waitFor(() => expect(writes("products", "update")).toHaveLength(1), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(h.navigate).toEqual([]);
    await act(async () => { release(); });
    await waitFor(() => expect(h.navigate).toEqual([[-1]]));
    expect(writes("products", "update")).toHaveLength(1);
  });

  it("sair da tela por outro caminho grava o que estava pendente", async () => {
    const view = open();
    await ready();
    fireEvent.click(screen.getByRole("radio", { name: /Escuro/ }));
    view.unmount();
    await waitFor(() => expect(writes("products", "update")).toHaveLength(1));
    expect(writes("products", "update")[0].payload).toEqual({ checkout_theme: "dark" });
  });

  it("erro de rede ao abrir não diz produto não encontrado", async () => {
    server({ productError: { message: "rede" } });
    open();
    expect(await screen.findByText("O construtor não abriu")).toBeInTheDocument();
    server();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await ready();
  });

  it("produto que ainda não está no ar avisa e não oferece o link", async () => {
    server({ product: product({ status: "pending_review" }) });
    open();
    await ready();
    expect(screen.getByText("Este produto ainda não está no ar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copiar link/ })).toBeNull();
  });

  it("a prévia acompanha a seção aberta", async () => {
    open();
    await ready();
    expect(h.preview?.focus).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Pagamento" }));
    expect(h.preview?.focus).toBe("ck-h-customer");
  });
});

describe("construtor: order bumps", () => {
  const openBumps = async () => { open(); await ready(); fireEvent.click(screen.getByRole("tab", { name: "Order bumps" })); };

  it("falha ao ler as ofertas não vira lista vazia", async () => {
    server({ bumpsError: { message: "rede" } });
    await openBumps();
    expect(screen.getByText("As ofertas não carregaram")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma oferta ainda")).toBeNull();
  });

  it("adiciona pelo popup, depois da maior posição, e a prévia passa a mostrar", async () => {
    server({ bumps: [bump("b1", "p3", 4)] });
    await openBumps();
    await screen.findByText("Produto p3");
    fireEvent.click(screen.getByRole("button", { name: /Adicionar order bump/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("Produto p3")).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Produto p7/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Adicionar ao checkout" }));
    await waitFor(() => expect(writes("order_bumps", "insert")).toHaveLength(1));
    expect(writes("order_bumps", "insert")[0].payload).toEqual({ product_id: "p1", bump_product_id: "p7", sort_order: 5, is_active: true });
    await waitFor(() => expect(h.preview?.payload.bumps.map((b) => b.id)).toEqual(["p3", "p7"]));
  });

  it("recusa do banco aparece dentro do popup", async () => {
    server({ insertError: { message: "order_bump_not_owner" } });
    await openBumps();
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar order bump/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Produto p3/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Adicionar ao checkout" }));
    expect(await within(dialog).findByText("Só dá para oferecer produtos da sua conta.")).toBeInTheDocument();
  });

  it("pausar grava is_active e some da prévia", async () => {
    server({ bumps: [bump("b1", "p3", 0)] });
    await openBumps();
    fireEvent.click(await screen.findByRole("switch", { name: "Mostrar Produto p3 no checkout" }));
    await waitFor(() => expect(writes("order_bumps", "update")).toHaveLength(1));
    expect(writes("order_bumps", "update")[0].payload).toEqual({ is_active: false });
    expect(h.preview?.payload.bumps).toEqual([]);
    expect(screen.getByText("Pausada")).toBeInTheDocument();
  });

  it("remover pede confirmação", async () => {
    server({ bumps: [bump("b1", "p3", 0)] });
    await openBumps();
    const trigger = await screen.findByRole("button", { name: "Mais ações de Produto p3" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Remover oferta/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(writes("order_bumps", "delete")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remover oferta" }));
    await waitFor(() => expect(writes("order_bumps", "delete")).toHaveLength(1));
    expect(writes("order_bumps", "delete")[0].filters).toEqual(expect.arrayContaining([["eq", "id", "b1"], ["eq", "product_id", "p1"]]));
    await screen.findByText("Nenhuma oferta ainda");
  });

  it("mover para baixo regrava as posições", async () => {
    server({ bumps: [bump("b1", "p3", 0), bump("b2", "p7", 1)] });
    await openBumps();
    fireEvent.keyDown(await screen.findByRole("button", { name: "Mais ações de Produto p3" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Mover para baixo/ }));
    await waitFor(() => expect(writes("order_bumps", "update")).toHaveLength(2));
    expect(writes("order_bumps", "update").map((c) => c.payload)).toEqual([{ sort_order: 0 }, { sort_order: 1 }]);
    expect(writes("order_bumps", "update").map((c) => c.filters.find((f) => f[1] === "id")?.[2])).toEqual(["b2", "b1"]);
    expect(h.preview?.payload.bumps.map((b) => b.bumpId)).toEqual(["b2", "b1"]);
  });

  it("trocar o produto mantém a posição e só oferece produto livre", async () => {
    server({ bumps: [bump("b1", "p3", 0)], others: [other("p3"), other("p7"), other("p8", { status: "draft" })] });
    await openBumps();
    fireEvent.keyDown(await screen.findByRole("button", { name: "Mais ações de Produto p3" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Trocar produto/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("radio").map((r) => r.textContent)).toEqual([expect.stringContaining("Produto p7")]);
    fireEvent.click(within(dialog).getByRole("radio", { name: /Produto p7/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Trocar produto" }));
    await waitFor(() => expect(writes("order_bumps", "update")).toHaveLength(1));
    expect(writes("order_bumps", "update")[0].payload).toEqual({ bump_product_id: "p7" });
    await waitFor(() => expect(h.preview?.payload.bumps).toEqual([expect.objectContaining({ bumpId: "b1", id: "p7" })]));
  });

  it("com 5 ofertas não oferece adicionar", async () => {
    server({ bumps: [0, 1, 2, 3, 4].map((i) => bump(`b${i}`, `x${i}`, i)), others: [0, 1, 2, 3, 4, 5].map((i) => other(`x${i}`)) });
    await openBumps();
    expect(await screen.findByText(/já tem 5 ofertas, o máximo/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Adicionar order bump/ })).toBeNull();
  });
});

describe("lista de checkouts", () => {
  const show = () => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HelmetProvider><MemoryRouter><CheckoutList /></MemoryRouter></HelmetProvider>
    </QueryClientProvider>,
  );

  it("mostra também o que ainda não está no ar, sem link, e leva ao construtor", async () => {
    h.products = [product(), product({ id: "p2", name: "Mentoria", status: "draft", checkout_url: "https://app.test/pay/ment01" })];
    h.respond = (call) => {
      if (call.table === "profiles") return { data: { pix_enabled: true, credit_card_enabled: false, boleto_enabled: false } };
      if (call.table === "order_bumps") return { data: [{ product_id: "p1", bump_product_id: "p2", is_active: true }] };
      return { data: null };
    };
    show();
    expect(screen.getByRole("button", { name: "Copiar link do checkout de Método Escala 10x" })).toBeInTheDocument();
    const waiting = screen.getByRole("region", { name: "Ainda não estão no ar" });
    expect(within(waiting).getByRole("heading", { name: "Mentoria" })).toBeInTheDocument();
    expect(within(waiting).getByText("Rascunho")).toBeInTheDocument();
    expect(within(waiting).queryByRole("button", { name: /Copiar link/ })).toBeNull();
    // Formas = produto E conta; oferta de produto em rascunho não conta.
    await screen.findAllByText("Pix");
    expect(screen.queryByText("1 order bump")).toBeNull();
    fireEvent.click(within(waiting).getByRole("button", { name: /Personalizar/ }));
    expect(h.navigate[0]).toEqual(["/vendas/produtos/p2/checkout-builder", { state: { product: expect.objectContaining({ id: "p2" }) } }]);
  });
});
