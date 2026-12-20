import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const from = vi.fn(() => ({}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => (from as (...x: unknown[]) => unknown)(...a), functions: { invoke: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/transactions/TransactionTimeline", () => ({ default: () => null, TransactionTimeline: () => null }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: () => null }));

import TopProductsCenter from "@/features/admin-top-products/TopProductsCenter";
import { issueParts, parseTopProducts, pct, productStateLabel, share, ticket, topProductsCSV, approval, type TopProduct } from "@/features/admin-top-products/topProductsModel";

/* ───────── dados ───────── */

const item = (over: Record<string, unknown> = {}) => ({
  product_id: "p1", name: "Planilha de Anúncios", image_url: null, price: 97, product_status: "active", deleted: false, classification: "white",
  seller_user_id: "s1", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com",
  rank: 1, attempts: 120, sales: 84, gross: 8148, net: 7577.64, fees: 570.36, buyers: 80, refunds: 0, refunded: 0, chargebacks: 0, chargeback_amount: 0, ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({ gross: 10000, sales: 100, net: 9300, fees: 700, selling: 3, without_sales: 0, refunds: 0, refunded: 0, chargebacks: 0, chargeback_amount: 0, ...over });
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, page_size: 25, summary: summary(), from: "2026-11-25", to: "2026-11-25", generated_at: "2026-11-25T12:00:00Z", ...over });

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = () => rpc.mock.calls.filter((c) => c[0] === "get_admin_top_products").map((c) => c[1] as Record<string, unknown>);
const last = () => calls().at(-1)!;
const money = (v: number) => `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12, 0, 0);
const range = (a = day(2026, 11, 25), b = day(2026, 11, 25)) => ({ from: a, to: b });

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const screenUi = (r = range()) => <TopProductsCenter dateRange={r} fmtCurrency={money} />;
const tableRows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

beforeEach(() => {
  rpc.mockReset(); from.mockClear();
  for (const k of Object.keys(handlers)) delete handlers[k];
  handlers.get_admin_top_products = () => ({
    data: pageOf([
      item(),
      item({ product_id: "p2", name: "Curso de Tráfego", rank: 2, seller_name: "Loja do Caio", sales: 10, attempts: 40, gross: 1500, net: 1400, chargebacks: 2, refunds: 1, refunded: 97, classification: "black" }),
      item({ product_id: "p3", name: "Produto antigo", rank: 3, sales: 1, attempts: 1, gross: 47, net: 44, deleted: true, product_status: "inactive" }),
    ], { summary: summary({ chargebacks: 2, chargeback_amount: 188, refunds: 1, refunded: 97, without_sales: 2 }) }),
    error: null,
  });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: null, error: null }));
});

/* ───────── modelo ───────── */

describe("topProductsModel", () => {
  it("lê a resposta do servidor e rejeita formato inesperado", () => {
    const page = parseTopProducts(pageOf([item({ gross: "8148.5", image_url: "" })]));
    expect(page.items[0]).toMatchObject({ name: "Planilha de Anúncios", gross: 8148.5, image_url: null, classification: "white" });
    expect(() => parseTopProducts(null)).toThrow();
    expect(() => parseTopProducts({ items: [] })).toThrow();
  });

  it("aprovação = ever_paid do servidor ÷ tentativas; sem ever_paid, a soma antiga", () => {
    // rodada 5: reembolso parcial de venda ainda paga entra em `refunds` e em `sales`; somar contaria duas vezes
    expect(approval({ sales: 8, refunds: 2, chargebacks: 0, attempts: 10, ever_paid: 8 })).toBe(80);
    expect(approval({ sales: 1, refunds: 0, chargebacks: 1, attempts: 4, ever_paid: 2 })).toBe(50);
    expect(approval({ sales: 6, refunds: 2, chargebacks: 0, attempts: 10, ever_paid: null })).toBe(80);
    expect(approval({ sales: 0, refunds: 0, chargebacks: 0, attempts: 0, ever_paid: 0 })).toBeNull();
    expect(parseTopProducts(pageOf([item({ ever_paid: 90, disputed: 2, disputed_amount: 194 })])).items[0]).toMatchObject({ ever_paid: 90, disputed: 2, disputed_amount: 194 });
    expect(parseTopProducts(pageOf([item()])).items[0].ever_paid).toBeNull();
    expect(issueParts({ chargebacks: 1, disputed: 2, refunds: 3 })).toEqual(["1 chargeback", "2 em disputa", "3 reembolsos"]);
    expect(issueParts({ chargebacks: 0, disputed: 0, refunds: 0 })).toEqual([]);
    expect(ticket({ gross: 100, sales: 4 })).toBe(25);
    expect(share(250, 1000)).toBe(25);
    expect(share(1, 0)).toBe(0);
    expect(pct(43.25)).toBe("43,3%");
  });

  it("situação só aparece quando o produto não está no ar", () => {
    expect(productStateLabel({ deleted: false, product_status: "active" })).toBeNull();
    expect(productStateLabel({ deleted: true, product_status: "inactive" })).toBe("Apagado");
  });

  it("CSV protege fórmula, usa ponto e vírgula e grava a posição do ranking inteiro (também com busca)", () => {
    const rows = parseTopProducts(pageOf([item({ name: "=SOMA(A1)", rank: 7 })])).items as TopProduct[];
    const [header, line] = topProductsCSV(rows, "2026-11-25", "2026-11-25", 10000).replace("\ufeff", "").split("\r\n");
    expect(header.startsWith('"Posição";"Início"')).toBe(true);
    expect(line.startsWith('"7";')).toBe(true);
    expect(line).toContain("\"'=SOMA(A1)\"");
    expect(header.endsWith('"Em disputa";"Valor em disputa"')).toBe(true);
  });
});

/* ───────── tela ───────── */

describe("TopProductsCenter", () => {
  it("pede o ranking do período, na primeira página, por faturamento; números do servidor", async () => {
    wrap(screenUi(range(day(2026, 11, 19), day(2026, 11, 25))));
    await screen.findByRole("table");
    expect(last()).toMatchObject({ _from: "2026-11-19", _to: "2026-11-25", _search: null, _sort: "gross", _page: 1, _page_size: 25 });
    expect(screen.getByText(/de 19\/11\/2026 a 25\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText("R$ 10.000,00")).toBeInTheDocument();
    expect(screen.getByText(/2 produtos tiveram tentativas e nenhuma paga no período/)).toBeInTheDocument();
    const rows = tableRows();
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("1º")).toBeInTheDocument();
    expect(within(rows[0]).getByText("70,0%")).toBeInTheDocument();
    expect(within(rows[1]).getByText("2 chargebacks")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Black")).toBeInTheDocument();
    expect(within(rows[2]).getAllByText("Apagado").length).toBeGreaterThan(0);
    expect(screen.queryByRole("list", { name: /três primeiros/i })).not.toBeInTheDocument(); // o pódio saiu
  });

  it("ordenação vai ao servidor e volta para a página 1", async () => {
    wrap(screenUi());
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Ordenar por vendas" }));
    await waitFor(() => expect(last()).toMatchObject({ _sort: "sales", _page: 1 }));
  });

  it("com busca a posição continua a do ranking inteiro (rodada 5)", async () => {
    wrap(screenUi());
    await screen.findByRole("table");
    expect(screen.getByRole("columnheader", { name: "Posição e produto" })).toBeInTheDocument();
    handlers.get_admin_top_products = () => ({ data: pageOf([item({ product_id: "p37", name: "Planilha 37", rank: 37 })]), error: null });
    fireEvent.change(screen.getByLabelText("Buscar no ranking"), { target: { value: " planilha " } });
    await waitFor(() => expect(last()._search).toBe("planilha"));
    expect(await screen.findByText("37º")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Posição e produto" })).toBeInTheDocument();
  });

  it("venda em disputa aparece nas contestações e o texto não diz mais que ela fica fora", async () => {
    handlers.get_admin_top_products = () => ({ data: pageOf([item({ disputed: 2, disputed_amount: 194, ever_paid: 84 })], { summary: summary({ disputed: 2, disputed_amount: 194 }) }), error: null });
    wrap(screenUi());
    await screen.findByRole("table");
    expect(within(tableRows()[0]).getByText("2 em disputa")).toBeInTheDocument();
    expect(screen.queryByText(/disputa fica fora/)).toBeNull();
  });

  it("trocar o período mantém busca e ordenação e volta para a página 1", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    handlers.get_admin_top_products = (a) => ({ data: pageOf([item({ rank: ((a._page as number) - 1) * 25 + 1 })], { total: 60 }), error: null });
    const view = render(<QueryClientProvider client={client}>{screenUi(range(day(2026, 11, 25), day(2026, 11, 25)))}</QueryClientProvider>);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Ordenar por contestações" }));
    fireEvent.change(screen.getByLabelText("Buscar no ranking"), { target: { value: "planilha" } });
    await waitFor(() => expect(last()).toMatchObject({ _sort: "risk", _search: "planilha" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Próxima" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(last()._page).toBe(2));
    view.rerender(<QueryClientProvider client={client}>{screenUi(range(day(2026, 10, 26), day(2026, 11, 25)))}</QueryClientProvider>);
    await waitFor(() => expect(last()).toMatchObject({ _from: "2026-10-26", _to: "2026-11-25", _page: 1, _sort: "risk", _search: "planilha" }));
    expect(screen.getByLabelText("Buscar no ranking")).toHaveValue("planilha");
  });

  it("falha mostra o erro, o selo de erro e trava o CSV", async () => {
    let fail = true;
    handlers.get_admin_top_products = () => (fail ? { data: null, error: new Error("falhou") } : { data: pageOf([item()]), error: null });
    wrap(screenUi());
    expect(await screen.findByText("Não foi possível carregar o ranking.")).toBeInTheDocument();
    expect(screen.getByText("Não foi possível carregar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Exportar CSV/ })).toBeDisabled();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("sem venda no período explica e não tem o que exportar", async () => {
    handlers.get_admin_top_products = () => ({ data: pageOf([], { summary: summary({ gross: 0, sales: 0, net: 0, fees: 0, selling: 0 }) }), error: null });
    wrap(screenUi());
    expect(await screen.findByText("Nenhuma venda no período", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Exportar CSV/ })).toBeDisabled();
  });

  it("Exportar CSV baixa o período inteiro, página por página", async () => {
    handlers.get_admin_top_products = (a) => {
      const size = a._page_size as number, page = a._page as number;
      const n = size === 100 ? (page === 1 ? 100 : 30) : 25;
      return { data: pageOf(Array.from({ length: n }, (_, i) => item({ product_id: `p${page}-${i}`, rank: (page - 1) * size + i + 1, name: `Produto ${page}-${i}` })), { total: 130 }), error: null };
    };
    const created: Blob[] = [];
    (URL as unknown as Record<string, unknown>).createObjectURL = (b: Blob) => { created.push(b); return "blob:x"; };
    (URL as unknown as Record<string, unknown>).revokeObjectURL = () => undefined;
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    wrap(screenUi());
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: /Exportar CSV/ }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(calls().filter((a) => a._page_size === 100).map((a) => a._page)).toEqual([1, 2]);
    const text = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(created[0]); });
    expect(text.trim().split("\r\n")).toHaveLength(131);
    click.mockRestore();
  });

  it("clicar na linha abre a ficha do produto com os números do período", async () => {
    handlers.get_admin_product_detail = () => ({ data: { product: { id: "p1", name: "Planilha de Anúncios", status: "active", created_at: "2026-11-01T00:00:00Z" }, seller: { user_id: "s1", name: "Marina Duarte" }, stats: {}, methods: [], recent_sales: [], bumps: [], disputes: {}, affiliate: {}, courses: [], history: [] }, error: null });
    wrap(screenUi());
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Planilha de Anúncios, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText(/No período/)).toBeInTheDocument();
    expect(within(sheet).getByText("Compradores")).toBeInTheDocument();
    expect(within(sheet).getByText("R$ 570,36")).toBeInTheDocument(); // taxas: antes só no CSV
  });
});
