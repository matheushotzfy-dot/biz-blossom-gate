import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/** Supabase falso: registra cada chamada (tabela, operação, dados, filtros) e responde pelo que o teste definir. */
interface Call { table: string; op: "select" | "insert" | "update" | "delete"; payload?: Record<string, unknown>; filters: unknown[][] }
const h = vi.hoisted(() => {
  const state = {
    calls: [] as Array<{ table: string; op: string; payload?: Record<string, unknown>; filters: unknown[][] }>,
    respond: (_call: { table: string; op: string; payload?: Record<string, unknown>; filters: unknown[][] }): { data?: unknown; error?: unknown } => ({ data: null, error: null }),
    uploads: [] as string[],
    uploadError: null as null | { message: string },
    navigate: (() => undefined) as (...args: unknown[]) => void,
    invalidate: (() => undefined) as (...args: unknown[]) => void,
    kyc: { resolved: true, approved: true, state: "approved" },
    toasts: [] as string[],
  };
  return state;
});

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const call = { table, op: "select", filters: [] as unknown[][] } as { table: string; op: string; payload?: Record<string, unknown>; filters: unknown[][] };
    const chain: Record<string, unknown> = {};
    const filter = (name: string) => (...args: unknown[]) => { call.filters.push([name, ...args]); return chain; };
    Object.assign(chain, {
      select: () => chain, maybeSingle: () => chain,
      insert: (payload: Record<string, unknown>) => { call.op = "insert"; call.payload = payload; return chain; },
      update: (payload: Record<string, unknown>) => { call.op = "update"; call.payload = payload; return chain; },
      delete: () => { call.op = "delete"; return chain; },
      eq: filter("eq"), neq: filter("neq"), is: filter("is"), in: filter("in"), order: filter("order"), limit: filter("limit"),
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => { h.calls.push(call); return Promise.resolve({ data: null, error: null, ...h.respond(call) }).then(resolve, reject); },
    });
    return chain;
  };
  const storage = { from: () => ({
    upload: async (path: string) => { h.uploads.push(path); return { data: h.uploadError ? null : {}, error: h.uploadError }; },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
  }) };
  return { supabase: { from, storage } };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1", email: "eu@loja.com" } }) }));
vi.mock("@/hooks/useKycStatus", () => ({ useKycStatus: () => h.kyc }));
vi.mock("@/hooks/useQueryData", () => ({ useInvalidateAll: () => (...args: unknown[]) => h.invalidate(...args) }));
vi.mock("@/hooks/useSellerSkin", () => ({ useSellerSkin: () => undefined }));
vi.mock("@/components/PixelSettingsDialog", () => ({ default: () => null }));
vi.mock("@/components/seller-ui/copy", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("sonner", () => ({ toast: { success: (m: string) => { h.toasts.push(m); }, error: (m: string) => { h.toasts.push(m); }, info: (m: string) => { h.toasts.push(m); } } }));
vi.mock("react-router-dom", async (original) => ({ ...(await original<typeof import("react-router-dom")>()), useNavigate: () => (...args: unknown[]) => h.navigate(...args) }));

import { QuickCreateDialog } from "@/features/product-create/QuickCreateDialog";
import { duplicateProduct } from "@/features/product-create/productApi";
import ProductEditor from "@/pages/vendas/ProductEditor";
import type { Product } from "@/features/product-create/productRules";

const calls = () => h.calls as Call[];
const writes = (table: string, op: Call["op"]) => calls().filter((call) => call.table === table && call.op === op);
const DESCRIPTION = "Do zero ao primeiro cliente, com aulas gravadas e encontros ao vivo.";
const account = { pix_enabled: true, credit_card_enabled: true, boleto_enabled: false };

const product = (over: Partial<Product> = {}): Product => ({
  id: "p9", user_id: "u1", name: "Formação em marketing", description: DESCRIPTION, price: 297, status: "draft",
  image_url: "https://cdn.test/capa.png", page_url: "https://formacao.com", display_name: "Ana Ribeiro", support_email: "suporte@formacao.com", support_phone: "(44) 99999-0000",
  delivery_type: "link", checkout_url: "https://app.test/pay/ab12cd34", checkout_pix_enabled: true, checkout_credit_card_enabled: true, checkout_boleto_enabled: false,
  checkout_email_confirm: true, checkout_address_required: false, checkout_button_color: "#2563eb", checkout_theme: "dark", checkout_timer_enabled: true, checkout_timer_minutes: 10, checkout_guarantee_enabled: true,
  checkout_banner_desktop_url: null, checkout_banner_mobile_url: null, checkout_social_proof: false,
  upsell_enabled: false, upsell_type: "none", upsell_name: null, upsell_price: null, upsell_discount: 30, upsell_url: null, downsell_enabled: false, downsell_url: null, downsell_price: null, downsell_delay: 5,
  email_timing: "immediate", rejection_reason: null, deleted_at: null, affiliate_enabled: true, affiliate_commission: 40, co_production_enabled: true, co_producer_email: "socio@x.com", co_production_split: 30,
  classification: "white", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...over,
} as Product);

/** Resposta padrão: a conta pode Pix e cartão; inserir produto devolve a linha com id. */
function server(over: { product?: Product | null; productError?: unknown; insertError?: unknown; updateError?: unknown; others?: unknown[] } = {}) {
  h.respond = (call) => {
    if (call.table === "profiles") return { data: account };
    if (call.table === "products" && call.op === "insert") return over.insertError ? { error: over.insertError } : { data: product({ ...(call.payload as Partial<Product>), id: "p-novo" }) };
    if (call.table === "products" && call.op === "update") return { error: over.updateError ?? null };
    // Lista dos outros produtos da conta (order bump, upsell): a consulta exclui o produto aberto.
    if (call.table === "products" && call.op === "select" && call.filters.some((f) => f[0] === "neq")) return { data: over.others ?? [] };
    if (call.table === "products" && call.op === "select") return over.productError ? { error: over.productError } : { data: over.product === undefined ? product() : over.product };
    if (call.table === "courses" && call.op === "select") return { data: null }; // o produto ainda não tem Área de membros
    return { data: [] };
  };
}

const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const fillQuick = () => { fill("Nome do produto", "Formação em marketing"); fill("Valor", "29700"); fill("Descrição", DESCRIPTION); };
const quick = (replace = false) => render(<MemoryRouter><QuickCreateDialog open onOpenChange={() => undefined} replace={replace} /></MemoryRouter>);
const file = (name: string, type: string, size = 1200) => { const f = new File(["x"], name, { type }); Object.defineProperty(f, "size", { value: size }); return f; };

beforeEach(() => {
  h.calls.length = 0; h.uploads.length = 0; h.toasts.length = 0; h.uploadError = null;
  h.navigate = vi.fn(); h.invalidate = vi.fn();
  h.kyc = { resolved: true, approved: true, state: "approved" };
  server();
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:previa";
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
});

describe("criação rápida de produto", () => {
  it("pede só nome, valor, descrição e a foto opcional, e mostra os dois finais", () => {
    quick();
    expect(screen.getByRole("heading", { name: "Novo produto" })).toBeInTheDocument();
    expect(screen.getAllByRole("textbox").map((el) => el.getAttribute("id"))).toEqual(["quick-name", "quick-price", "quick-description"]);
    expect(screen.getByText("opcional", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar produto" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar e abrir a construção avançada" })).toBeInTheDocument();
  });

  it("vazio não cria nada e diz o que falta em cada campo", async () => {
    quick();
    click("Criar produto");
    expect(await screen.findByText("Dê um nome ao produto.")).toBeInTheDocument();
    expect(screen.getByText("Informe o valor.")).toBeInTheDocument();
    expect(screen.getByText("Descreva o que o comprador recebe.")).toBeInTheDocument();
    expect(writes("products", "insert")).toHaveLength(0);
  });

  it("'Criar produto' grava um rascunho com o essencial e mostra a situação, o que falta, o link e os atalhos", async () => {
    quick();
    fillQuick();
    click("Criar produto");
    expect(await screen.findByRole("heading", { name: "Produto criado" })).toBeInTheDocument();

    const [insert] = writes("products", "insert");
    expect(insert.payload).toMatchObject({
      name: "Formação em marketing", description: DESCRIPTION, price: 297, image_url: null, status: "draft", user_id: "u1", delivery_type: "link",
      checkout_pix_enabled: true, checkout_credit_card_enabled: true, checkout_boleto_enabled: false,
    });
    expect(String(insert.payload?.checkout_url)).toMatch(/\/pay\/[0-9a-f]{8}$/);

    expect(screen.getByText("Rascunho")).toBeInTheDocument();
    expect(screen.getByText(/Falta: foto do produto/)).toBeInTheDocument();
    expect(screen.getByLabelText("Link do checkout")).toHaveValue(`${window.location.origin}/pay/${String(insert.payload?.checkout_url).split("/").pop()}`);
    expect(screen.getByText(/só abre para compradores depois da aprovação/)).toBeInTheDocument();
    expect(h.invalidate).toHaveBeenCalledWith(["products"]);

    click(/Personalizar o checkout/);
    expect(h.navigate).toHaveBeenCalledWith("/vendas/produtos/p-novo/checkout-builder", expect.anything());
    click(/Abrir a construção avançada/);
    expect(h.navigate).toHaveBeenCalledWith("/vendas/produtos/p-novo/editar", { replace: false });
  });

  it("'Criar e abrir a construção avançada' cria e abre o editor no produto novo", async () => {
    quick(true);
    fillQuick();
    click("Criar e abrir a construção avançada");
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith("/vendas/produtos/p-novo/editar", { replace: true }));
    expect(writes("products", "insert")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: "Produto criado" })).toBeNull();
  });

  it("dois cliques seguidos criam um produto só", async () => {
    quick();
    fillQuick();
    const create = screen.getByRole("button", { name: "Criar produto" });
    const advanced = screen.getByRole("button", { name: "Criar e abrir a construção avançada" });
    fireEvent.click(create); fireEvent.click(create); fireEvent.click(advanced);
    await screen.findByRole("heading", { name: "Produto criado" });
    expect(writes("products", "insert")).toHaveLength(1);
  });

  it("forma de pagamento bloqueada na conta não vai ligada no produto novo", async () => {
    h.respond = (call) => (call.table === "profiles" ? { data: { pix_enabled: true, credit_card_enabled: false, boleto_enabled: true } } : { data: product({ id: "p-novo" }) });
    quick();
    fillQuick();
    click("Criar produto");
    await screen.findByRole("heading", { name: "Produto criado" });
    expect(writes("products", "insert")[0].payload).toMatchObject({ checkout_pix_enabled: true, checkout_credit_card_enabled: false, checkout_boleto_enabled: false });
  });

  it("a foto sobe antes, com a extensão do tipo do arquivo (o nome pode vir sem extensão)", async () => {
    quick();
    fillQuick();
    fireEvent.change(screen.getByLabelText("Arquivo da foto do produto"), { target: { files: [file("IMG 0042", "image/jpeg")] } });
    expect(await screen.findByRole("img", { name: "Foto do produto" })).toBeInTheDocument();
    click("Criar produto");
    await screen.findByRole("heading", { name: "Produto criado" });
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0]).toMatch(/^u1\/[0-9a-f-]{36}\.jpg$/);
    expect(String(writes("products", "insert")[0].payload?.image_url)).toMatch(/^https:\/\/cdn\.test\/u1\/[0-9a-f-]{36}\.jpg\?v=\d+$/);
  });

  it("se a foto não sobe, nada é criado e o motivo aparece", async () => {
    h.uploadError = { message: "new row violates row-level security policy" };
    quick();
    fillQuick();
    fireEvent.change(screen.getByLabelText("Arquivo da foto do produto"), { target: { files: [file("capa.png", "image/png")] } });
    click("Criar produto");
    expect(await screen.findByText(/Não foi possível enviar a foto/)).toBeInTheDocument();
    expect(writes("products", "insert")).toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "Produto criado" })).toBeNull();
  });

  it("arquivo que não é imagem aceita, ou grande demais, é recusado na hora", async () => {
    quick();
    fireEvent.change(screen.getByLabelText("Arquivo da foto do produto"), { target: { files: [file("logo.svg", "image/svg+xml")] } });
    expect(await screen.findByText("Use uma imagem JPG, PNG, WebP ou GIF.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Arquivo da foto do produto"), { target: { files: [file("grande.png", "image/png", 6 * 1024 * 1024)] } });
    expect(await screen.findByText("A imagem passa de 5 MB. Escolha um arquivo menor.")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Foto do produto" })).toBeNull();
  });

  it("recusa do banco aparece dentro do popup, com o motivo de verdade", async () => {
    server({ insertError: { message: "Conta congelada — criação de produtos suspensa" } });
    quick();
    fillQuick();
    click("Criar produto");
    expect(await screen.findByRole("alert")).toHaveTextContent("Sua conta está congelada e não pode criar produtos agora. Fale com o suporte.");
    expect(screen.getByLabelText("Nome do produto")).toHaveValue("Formação em marketing");
  });

  it("conta ainda não aprovada vê o motivo e o caminho, não um formulário que vai falhar", () => {
    h.kyc = { resolved: true, approved: false, state: "pending_review" };
    quick();
    expect(screen.getByRole("heading", { name: "Sua conta está em análise" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Nome do produto")).toBeNull();
    expect(screen.getByRole("link", { name: "Ver a verificação" })).toHaveAttribute("href", "/perfil?tab=identidade");
  });
});

describe("duplicar produto", () => {
  it("copia o que o vendedor configurou; completo vai para a análise", async () => {
    const result = await duplicateProduct("u1", product({ status: "active", checkout_theme: "dark", upsell_enabled: true, upsell_url: "https://loja.com/pay/x" }));
    expect(result).toEqual({ ok: true, status: "pending_review" });
    const copy = writes("products", "insert")[0].payload!;
    expect(copy).toMatchObject({ name: "Formação em marketing (cópia)", status: "pending_review", page_url: "https://formacao.com", support_phone: "(44) 99999-0000", checkout_theme: "dark", upsell_url: "https://loja.com/pay/x" });
    expect(copy.checkout_url).not.toBe("https://app.test/pay/ab12cd34");
    for (const column of ["affiliate_enabled", "co_production_enabled", "co_producer_email", "checkout_banner_desktop_url"]) expect(copy).not.toHaveProperty(column);
  });

  it("faltando dado para a análise, a cópia nasce rascunho", async () => {
    const result = await duplicateProduct("u1", product({ status: "active", support_phone: null }));
    expect(result.status).toBe("draft");
    expect(writes("products", "insert")[0].payload).toMatchObject({ status: "draft" });
  });
});

const editor = (path = "/vendas/produtos/p9/editar") => render(
  <MemoryRouter initialEntries={[path]}><Routes><Route path="/vendas/produtos/:productId/editar" element={<ProductEditor />} /></Routes></MemoryRouter>,
);
const updates = () => writes("products", "update");

describe("construção avançada", () => {
  it("o endereço de produto novo abre a criação rápida", () => {
    editor("/vendas/produtos/novo/editar");
    expect(screen.getByRole("heading", { name: "Novo produto" })).toBeInTheDocument();
    expect(calls().filter((call) => call.table === "products")).toHaveLength(0);
  });

  it("abre o produto do próprio usuário, sem os apagados, e mostra as sete etapas", async () => {
    editor();
    expect(await screen.findByRole("heading", { name: "Formação em marketing" })).toBeInTheDocument();
    const read = calls().find((call) => call.table === "products" && call.op === "select")!;
    expect(read.filters).toEqual(expect.arrayContaining([["eq", "id", "p9"], ["eq", "user_id", "u1"], ["is", "deleted_at", null]]));
    const steps = Array.from(screen.getByRole("navigation", { name: "Etapas do produto" }).querySelectorAll("button")).map((el) => el.textContent);
    expect(steps).toEqual(["Produto", "Pagamento e entrega", "Checkout", "Order bump", "Upsell e downsell", "Coprodução", "Links"]);
    expect(screen.getByText("Tudo salvo")).toBeInTheDocument();
  });

  it("salvar manda só o que mudou: nada de afiliados, coprodução, aparência do checkout nem situação", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fill("Valor", "39700");
    expect(screen.getByText("Alterações não salvas")).toBeInTheDocument();
    click("Salvar");
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].payload).toEqual({ price: 397 });
    expect(updates()[0].filters).toEqual(expect.arrayContaining([["eq", "id", "p9"], ["eq", "user_id", "u1"]]));
    await waitFor(() => expect(screen.getByText("Tudo salvo")).toBeInTheDocument());
    expect(h.toasts).toContain("Alterações salvas.");
  });

  it("rascunho incompleto pode ser salvo, mas só vai para a análise com tudo preenchido", async () => {
    server({ product: product({ image_url: null, page_url: null, display_name: null, support_email: null, support_phone: null }) });
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Faltam 4 itens");
    expect(screen.getByRole("button", { name: "Enviar para análise" })).toBeDisabled();
    const missing = Array.from(screen.getByRole("list", { name: "O que falta para a análise" }).querySelectorAll("button")).map((el) => el.textContent);
    expect(missing).toEqual(["Foto do produto", "Página de vendas", "Nome do produtor", "Contato de suporte"]);

    fill("Nome do produto", "Formação completa");
    click("Salvar");
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].payload).toEqual({ name: "Formação completa" });
  });

  it("'Enviar para análise' grava o que mudou junto com a situação nova", async () => {
    server({ product: product({ support_phone: null }) });
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fill("Telefone de suporte", "44999990000");
    expect(screen.getByLabelText("Telefone de suporte")).toHaveValue("(44) 99999-0000");
    click("Salvar e enviar para análise");
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].payload).toEqual({ support_phone: "(44) 99999-0000", status: "pending_review" });
    expect(await screen.findByText("Em análise")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Enviar para análise/ })).toBeNull();
  });

  it("produto desativado pela equipe mostra o motivo e pode voltar para a análise", async () => {
    server({ product: product({ status: "inactive", rejection_reason: "A página promete resultado garantido." }) });
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    expect(screen.getByText("Desativado pela equipe", { selector: ".pe-status-title" })).toBeInTheDocument();
    expect(screen.getByText("A página promete resultado garantido.", { exact: false })).toBeInTheDocument();
    click("Enviar para análise");
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].payload).toEqual({ status: "pending_review" });
  });

  it("campo preenchido errado não salva e mostra onde está o problema", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fill("E-mail de suporte", "sem-arroba");
    click("Salvar");
    expect(await screen.findByText("Corrija o campo destacado para salvar.")).toBeInTheDocument();
    expect(screen.getByText("Digite um e-mail válido.")).toBeInTheDocument();
    expect(updates()).toHaveLength(0);
  });

  it("recusa do banco aparece na tela com o motivo, e a alteração continua pendente", async () => {
    server({ updateError: { message: "Cartão não está liberado para esta conta" } });
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fill("Valor", "39700");
    click("Salvar");
    expect(await screen.findByRole("alert")).toHaveTextContent("Cartão não está liberado para esta conta. Desligue essa forma de pagamento ou fale com o suporte.");
    expect(screen.getByText("Alterações não salvas")).toBeInTheDocument();
  });

  it("se a foto nova não sobe, nada é gravado", async () => {
    h.uploadError = { message: "falhou" };
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fireEvent.change(screen.getByLabelText("Arquivo da foto do produto"), { target: { files: [file("nova.webp", "image/webp")] } });
    click("Salvar");
    expect(await screen.findByText("A foto não foi enviada, então nada foi salvo.")).toBeInTheDocument();
    expect(updates()).toHaveLength(0);
  });

  it("foto nova: sobe, grava o endereço público e nunca o endereço local", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fireEvent.change(screen.getByLabelText("Arquivo da foto do produto"), { target: { files: [file("nova", "image/webp")] } });
    click("Salvar");
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(Object.keys(updates()[0].payload!)).toEqual(["image_url"]);
    expect(String(updates()[0].payload!.image_url)).toMatch(/^https:\/\/cdn\.test\/u1\/[0-9a-f-]{36}\.webp\?v=\d+$/);
  });

  it("fechar com alteração não salva pergunta antes; sem alteração fecha direto", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Close");
    expect(h.navigate).toHaveBeenCalledWith("/vendas/produtos");
    (h.navigate as ReturnType<typeof vi.fn>).mockClear();

    fill("Valor", "39700");
    click("Close");
    expect(await screen.findByText("Sair sem salvar?")).toBeInTheDocument();
    expect(h.navigate).not.toHaveBeenCalled();
    click("Continuar editando");
    await waitFor(() => expect(screen.queryByText("Sair sem salvar?")).toBeNull());
    expect(screen.getByLabelText("Valor")).toHaveValue("397,00");
  });

  it("entrega pela Área de membros cria a área do produto ao salvar, uma vez", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Pagamento e entrega");
    fireEvent.click(screen.getByRole("radio", { name: /Área de membros/ }));
    click("Salvar");
    await waitFor(() => expect(writes("courses", "insert")).toHaveLength(1));
    expect(updates()[0].payload).toEqual({ delivery_type: "digital" });
    expect(writes("courses", "insert")[0].payload).toMatchObject({ user_id: "u1", product_id: "p9", title: "Formação em marketing", is_published: false });
  });

  it("as opções de entrega dizem o que a plataforma faz de verdade", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Pagamento e entrega");
    expect(screen.getByText(/A plataforma só entrega sozinha a Área de membros/)).toBeInTheDocument();
    expect(screen.queryByText(/enviados por e-mail/)).toBeNull();
  });

  it("o que ainda não tem efeito diz isso: quando liberar o acesso", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Upsell e downsell");
    expect(screen.getByText("Ainda sem efeito")).toBeInTheDocument();
    expect(screen.getByText(/Hoje o acesso à Área de membros é liberado assim que o pagamento é confirmado/)).toBeInTheDocument();
  });

  it("a etapa Checkout resume o que está salvo e leva ao construtor (sem um segundo editor de cor e timer)", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Checkout");
    expect(screen.getByText("#2563EB")).toBeInTheDocument();
    expect(screen.getByText("Ligado, 10 min")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Código da cor|Minutos do timer/)).toBeNull();
    click(/Personalizar o checkout/);
    expect(h.navigate).toHaveBeenCalledWith("/vendas/produtos/p9/checkout-builder", expect.anything());
  });

  it("falha ao abrir oferece tentar de novo; produto que não existe diz que não existe", async () => {
    server({ productError: { message: "Failed to fetch" } });
    const view = editor();
    expect(await screen.findByText("Não foi possível abrir o produto")).toBeInTheDocument();
    server();
    await act(async () => { click("Tentar de novo"); });
    expect(await screen.findByRole("heading", { name: "Formação em marketing" })).toBeInTheDocument();
    view.unmount();

    server({ product: null });
    editor();
    expect(await screen.findByText("Produto não encontrado")).toBeInTheDocument();
  });

  it("excluir é exclusão lógica e volta para a lista", async () => {
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    fireEvent.keyDown(screen.getByRole("button", { name: "Mais ações do produto" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Excluir produto" }));
    fireEvent.click(await screen.findByRole("button", { name: "Excluir produto" }));
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].payload).toMatchObject({ status: "inactive" });
    expect(updates()[0].payload!.deleted_at).toEqual(expect.any(String));
    expect(writes("products", "delete")).toHaveLength(0);
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith("/vendas/produtos"));
  });
});

describe("upsell e downsell com um produto do vendedor", () => {
  const mentoria = { id: "p2", name: "Mentoria em grupo", price: 197, image_url: null, status: "active", checkout_url: "https://app.test/pay/mentoria9" };
  const ebook = { id: "p3", name: "E-book de bônus", price: 47, image_url: null, status: "active", checkout_url: "https://app.test/pay/ebook01" };
  const rascunho = { id: "p4", name: "Curso novo", price: 97, image_url: null, status: "draft", checkout_url: "https://app.test/pay/novo77" };
  const host = () => window.location.host;
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    (Element.prototype as unknown as { hasPointerCapture: () => boolean }).hasPointerCapture = () => false;
    (Element.prototype as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => undefined;
  });
  const open = async (over: Partial<Product>, others: unknown[] = [mentoria, ebook, rascunho]) => {
    server({ product: product({ upsell_enabled: true, upsell_type: "popup", ...over }), others });
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Upsell e downsell");
    await screen.findByRole("radio", { name: /Um produto seu/ });
  };

  it("diz que o checkout cobra a oferta de um produto seu, e não que só abre o link", async () => {
    await open({});
    expect(screen.queryByText(/nada é cobrado sozinho/)).toBeNull();
    expect(screen.getByText(/o checkout cobra a oferta ali mesmo/)).toBeInTheDocument();
    // Sem adquirente, a tela avisa o que acontece hoje.
    expect(screen.getByText("Os pagamentos ainda não estão no ar")).toBeInTheDocument();
  });

  it("escolher um produto vira o link do checkout dele, em https", async () => {
    await open({});
    expect(screen.getByRole("radio", { name: /Um produto seu/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(screen.getByLabelText("Produto oferecido"), { key: "Enter" });
    expect(screen.queryByRole("option", { name: /Curso novo/ })).toBeNull(); // rascunho não entra
    fireEvent.keyDown(await screen.findByRole("option", { name: /Mentoria em grupo/ }), { key: "Enter" });
    expect(await screen.findByLabelText("Preço da oferta (opcional)")).toBeInTheDocument();
    fill("Preço da oferta (opcional)", "9700");
    expect(screen.getByText(/O comprador paga R\$ 97,00, com o preço normal de R\$ 197,00 riscado/)).toBeInTheDocument();
    click("Salvar");
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].payload).toEqual({ upsell_url: `https://${host()}/pay/mentoria9`, upsell_price: 97 });
  });

  it("link salvo de um produto seu abre já com o produto escolhido; preço acima do normal avisa", async () => {
    await open({ upsell_url: "https://vemprapay.com/pay/mentoria9", upsell_price: 250 });
    expect(screen.getByText(/Igual ou acima do preço normal não vale: o comprador paga R\$ 197,00/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Nome da oferta")).toBeNull(); // o checkout usa o nome do produto
  });

  it("link de fora continua valendo: o botão só abre o link", async () => {
    await open({ upsell_url: "https://minhapagina.com/oferta", upsell_name: "Mentoria" });
    expect(screen.getByRole("radio", { name: /Outro link/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Link para comprar a oferta")).toHaveValue("https://minhapagina.com/oferta");
    expect(screen.getByLabelText("Nome da oferta")).toHaveValue("Mentoria");
    // Trocar para um produto e voltar devolve o link digitado.
    fireEvent.click(screen.getByRole("radio", { name: /Um produto seu/ }));
    expect(screen.queryByLabelText("Link para comprar a oferta")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Outro link/ }));
    expect(screen.getByLabelText("Link para comprar a oferta")).toHaveValue("https://minhapagina.com/oferta");
  });

  it("produto escolhido que saiu do ar avisa que a oferta não é cobrada", async () => {
    await open({ upsell_url: "https://vemprapay.com/pay/mentoria9" }, [{ ...mentoria, status: "inactive" }, ebook]);
    expect(screen.getByText(/Este produto não está ativo/)).toBeInTheDocument();
  });

  it("levar para a página cobra o preço normal no checkout do produto, e a tela diz isso", async () => {
    await open({ upsell_type: "page", upsell_url: "https://vemprapay.com/pay/mentoria9" });
    expect(screen.getByText(/paga o preço normal, R\$ 197,00/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Preço da oferta (opcional)")).toBeNull();
  });

  it("sem outro produto ativo, a oferta é por link", async () => {
    await open({}, [rascunho]);
    expect(screen.getByRole("radio", { name: /Um produto seu/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Outro link/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("Os pagamentos ainda não estão no ar")).toBeNull();
  });

  it("oferta ligada sem produto escolhido não salva e aponta o campo", async () => {
    server({ product: product({ upsell_enabled: false, upsell_type: "popup" }), others: [mentoria] });
    editor();
    await screen.findByRole("heading", { name: "Formação em marketing" });
    click("Upsell e downsell");
    fireEvent.click(screen.getByRole("switch", { name: "Ligar a oferta depois da compra" }));
    await screen.findByRole("radio", { name: /Um produto seu/ });
    click("Salvar");
    expect(await screen.findByText("Escolha o produto da oferta, ou desligue esta oferta.")).toBeInTheDocument();
    expect(updates()).toHaveLength(0);
  });
});
