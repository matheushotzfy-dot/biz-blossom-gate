import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const channel = vi.fn();
function plain(result: () => Res) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "in", "eq", "maybeSingle"]) b[m] = () => b;
  b.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return b;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => plain(() => ({ data: null, error: null })), channel: (...a: unknown[]) => channel(...a), removeChannel: vi.fn(), functions: { invoke: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/transactions/TransactionTimeline", () => ({ default: () => null, TransactionTimeline: () => null }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div>ficha do seller {userId}</div> : null) }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));

import { toast } from "sonner";
import ProductsCenter from "@/features/admin-products/ProductsCenter";
import {
  actionEffect, actionLabel, actionPlan, actionSuccess, approvalOf, availableActions, deliveryLabel, offerHiddenReason, parseProductDetail, parseProductsPage, paymentLabel, productApproval, stateNote, statusInfo,
} from "@/features/admin-products/productsModel";
import { salesSub } from "@/features/admin-products/ProductsList";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const product = (over: Record<string, unknown> = {}) => ({
  id: "p1", name: "Método Lançamento 7D", description: "Aulas.", price: 297, status: "pending_review", classification: "white", rejection_reason: null,
  image_url: null, checkout_url: "https://exemplo.com/pay/abc", created_at: ago(50), updated_at: ago(2), deleted_at: null, approved_at: null,
  seller_user_id: "s1", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com",
  attempts: 0, sales: 0, gross: 0, refunds: 0, refunded: 0, chargebacks: 0, ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({ live: 3, pending_review: 1, active: 1, draft: 0, inactive: 1, deleted: 1, ...over });
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, summary: summary(), class_counts: { all: 3, white: 2, gray: 1, black: 0 }, ...over });
const detail = (p: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  product: { id: "p1", name: "Método Lançamento 7D", description: "Aulas e planilhas.", price: 297, status: "pending_review", classification: "white", rejection_reason: null, approved_at: null, image_url: null, checkout_url: "https://exemplo.com/pay/abc", created_at: ago(50), updated_at: ago(2), deleted_at: null, delivery_type: "email", pix: true, card: true, boleto: false, timer: 15, guarantee: true, address_required: false, affiliate_enabled: true, affiliate_commission: 30, co_production_enabled: false, upsell_enabled: true, downsell_enabled: false, ...p },
  seller: { user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com", phone: null, document_masked: "•••8809", account_status: "approved", products_total: 4 },
  stats: { attempts: 1, sales: 1, gross: 297, net: 280, fees: 17, pending: 0, failed: 1, refunds: 0, refunded: 0, chargebacks: 0, chargeback_amount: 0 },
  methods: [], recent_sales: [{ id: "t1", amount: 297, status: "approved", payment_method: "pix", created_at: ago(2), buyer: "Ana" }], bumps: [],
  disputes: { total: 0, open: 0, amount: 0, items: [] }, affiliate: { sales: 0, commission: 0 }, courses: [], history: [], ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1] as Record<string, unknown>);
const listCalls = () => calls("get_admin_products_page").filter((a) => a._page_size === 25);
function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const openRow = async (name: RegExp) => { fireEvent.click(await screen.findByRole("button", { name })); return screen.findByRole("dialog"); };

beforeEach(() => {
  rpc.mockReset(); channel.mockReset(); confirmSpy.mockClear();
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_products_page = (a) => ({
    data: a._page_size === 1 ? pageOf([], { total: 3, summary: summary({ pending_review: 4, active: 9 }) })
      : pageOf([product(), product({ id: "p2", name: "Planilha de Anúncios", status: "active", approved_at: ago(400), sales: 84, attempts: 120, gross: 8148 })]),
    error: null,
  });
  handlers.get_admin_product_detail = () => ({ data: detail(), error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { ok: true }, error: null }));
});

/* ───────── modelo ───────── */

describe("productsModel: aprovação e ações", () => {
  const inactive = (o: Record<string, unknown> = {}) => ({ status: "inactive", deleted_at: null, rejection_reason: null, approved_at: ago(100), ...o });

  it("approved_at decide; sem o campo só o certo (no ar ou aprovação no histórico)", () => {
    expect(approvalOf({ status: "inactive", deleted_at: null, approved_at: "2026-01-02T12:00:00Z" })).toEqual({ kind: "approved", at: "2026-01-02T12:00:00Z" });
    expect(approvalOf({ status: "inactive", deleted_at: null, approved_at: null })).toEqual({ kind: "never" });
    expect(approvalOf({ status: "inactive", deleted_at: null })).toEqual({ kind: "unknown" });
    expect(approvalOf({ status: "active", deleted_at: null })).toEqual({ kind: "approved", at: null });
    expect(approvalOf({ status: "inactive", deleted_at: null }, [{ action: "product_active", created_at: "2026-02-01T00:00:00Z" }])).toMatchObject({ kind: "approved", last: true });
  });

  it("parse distingue campo ausente (desconhecido) de nulo (nunca aprovado)", () => {
    const without = { ...product() } as Record<string, unknown>; delete without.approved_at;
    expect(parseProductsPage(pageOf([without])).items[0].approved_at).toBeUndefined();
    expect(parseProductsPage(pageOf([product()])).items[0].approved_at).toBeNull();
    expect(parseProductDetail(detail({ approved_at: "2026-01-01T00:00:00Z" })).product.approved_at).toBe("2026-01-01T00:00:00Z");
  });

  it("quem tirou do ar aparece na linha", () => {
    expect(stateNote(inactive({ rejection_reason: "Nicho não permitido" }))).toEqual({ text: "Desativado pela equipe: Nicho não permitido", tone: "bad" });
    expect(stateNote(inactive({ approved_at: null }))?.text).toBe("Nunca foi ao ar");
    expect(stateNote(inactive())?.text).toBe("Sem motivo da equipe");
    expect(stateNote({ status: "inactive", deleted_at: ago(1), rejection_reason: null })?.text).toBe("Apagado pelo seller");
    expect(stateNote({ status: "active", deleted_at: null })).toBeNull();
  });

  it("uma principal por situação; reativar o que o seller pausou fica no menu", () => {
    const never = { kind: "never" } as const, ok = { kind: "approved", at: null } as const;
    expect(actionPlan({ status: "pending_review", deleted_at: null }, never)).toEqual({ primary: "approve", footer: ["deactivate"], menu: ["delete"] });
    expect(actionPlan({ status: "active", deleted_at: null }, ok)).toEqual({ primary: null, footer: ["review", "deactivate"], menu: ["delete"] });
    expect(actionPlan(inactive({ rejection_reason: "Conteúdo ilegal" }), ok).primary).toBe("approve");
    expect(actionPlan(inactive(), ok)).toEqual({ primary: null, footer: ["review"], menu: ["approve", "delete"] });
    expect(actionPlan(inactive({ approved_at: null }), never).primary).toBe("approve");
    expect(actionPlan({ status: "inactive", deleted_at: ago(1) }, ok)).toEqual({ primary: "restore", footer: [], menu: [] });
    // o servidor continua aceitando as mesmas ações
    expect(availableActions({ status: "inactive", deleted_at: null })).toEqual(["approve", "review", "delete"]);
  });

  it("rótulos e efeitos dizem o que acontece de verdade", () => {
    expect(actionLabel("approve", inactive(), { kind: "approved", at: null })).toBe("Reativar");
    expect(actionLabel("approve", inactive({ approved_at: null }), { kind: "never" })).toBe("Aprovar");
    expect(actionEffect("approve", inactive(), { kind: "approved", at: null })).toMatch(/quem tirou do ar foi o seller/);
    expect(actionEffect("delete", { status: "draft", deleted_at: null })).toMatch(/não recebe aviso/);
    expect(actionEffect("delete", { status: "inactive", deleted_at: null })).toMatch(/produto removido/);
    expect(actionEffect("restore", { status: "inactive", deleted_at: ago(1) }, { kind: "never" })).toMatch(/mandar para revisão/);
    expect(actionSuccess("restore", { status: "inactive", deleted_at: ago(1) }, undefined, { approved_before: true })).toMatch(/pode reativar/);
    expect(actionSuccess("restore", { status: "inactive", deleted_at: ago(1) }, undefined, { approved_before: false })).toMatch(/mandar para revisão/);
  });

  it("textos com os nomes do seller", () => {
    expect(deliveryLabel("email")).toBe("Acesso por e-mail");
    expect(deliveryLabel(null)).toBe("Área de membros");
    expect(deliveryLabel("xyz")).toBe("Outra forma de entrega");
    expect(paymentLabel("crypto")).toBe("Outra forma");
    expect(statusInfo({ status: "inactive", deleted_at: ago(1) }).label).toBe("Apagado");
  });
});

/* ───────── tela ───────── */

describe("ProductsCenter", () => {
  it("quem não é admin vê o aviso e nada é consultado", () => {
    wrap(<ProductsCenter isAdmin={false} />);
    expect(screen.getByText("A curadoria de produtos é do administrador")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("números e selo vêm da leitura global, não mudam com a busca", async () => {
    wrap(<ProductsCenter />);
    expect(await screen.findByText("4 esperando análise")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar produto"), { target: { value: "planilha" } });
    await waitFor(() => expect(listCalls().at(-1)).toMatchObject({ _search: "planilha", _page: 1 }));
    expect(calls("get_admin_products_page").filter((a) => a._page_size === 1).every((a) => a._search === null && a._class === null)).toBe(true);
    expect(screen.getByText("4 esperando análise")).toBeInTheDocument();
    expect(channel).not.toHaveBeenCalled(); // as tabelas não são publicadas no realtime
  });

  it("leitura global que falha deixa o selo de erro, nunca o verde", async () => {
    handlers.get_admin_products_page = (a) => (a._page_size === 1 ? { data: null, error: { message: "boom" } } : { data: pageOf([product()]), error: null });
    wrap(<ProductsCenter />);
    expect(await screen.findByText("Não foi possível carregar")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum esperando análise")).not.toBeInTheDocument();
  });

  it("página que ficou vazia volta para a última página que existe", async () => {
    handlers.get_admin_products_page = (a) => {
      if (a._page_size === 1) return { data: pageOf([], { total: 30 }), error: null };
      if (a._page === 2) return { data: pageOf([], { total: 25 }), error: null };
      return { data: pageOf(Array.from({ length: 25 }, (_, i) => product({ id: `p${i}`, name: `Produto ${i}` })), { total: 30 }), error: null };
    };
    wrap(<ProductsCenter />);
    fireEvent.click(await screen.findByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(listCalls().some((a) => a._page === 2)).toBe(true));
    await waitFor(() => expect(listCalls().at(-1)?._page).toBe(1), { timeout: 3000 });
    expect(await screen.findByText("Produto 3", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText("Nenhum produto aqui")).not.toBeInTheDocument();
  });

  it("aprovar: ficha mostra que nunca foi ao ar, confirma, pede senha e chama a RPC", async () => {
    wrap(<ProductsCenter />);
    const sheet = await openRow(/Abrir Método Lançamento 7D/);
    expect(await within(sheet).findByText("Nunca foi ao ar")).toBeInTheDocument();
    expect(within(sheet).getByText("Acesso por e-mail")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Aprovar" }));
    const dlg = await screen.findByRole("dialog", { name: "Aprovar?" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aprovar" }));
    await waitFor(() => expect(calls("admin_set_product_status")).toEqual([{ _id: "p1", _status: "active", _reason: null }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/^Aprovar: Método Lançamento 7D, de Marina Duarte/));
    expect(toast.success).toHaveBeenCalledWith("Produto aprovado. O checkout já pode vender.");
  });

  it("desativar exige motivo e manda o motivo escolhido", async () => {
    wrap(<ProductsCenter />);
    const sheet = await openRow(/Abrir Método Lançamento 7D/);
    fireEvent.click(await within(sheet).findByRole("button", { name: "Desativar" }));
    const dlg = await screen.findByRole("dialog", { name: "Desativar?" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Desativar" }));
    expect(await within(dlg).findByText(/mínimo 5/)).toBeInTheDocument();
    expect(calls("admin_set_product_status")).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole("button", { name: "Nicho não permitido" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Desativar" }));
    await waitFor(() => expect(calls("admin_set_product_status")).toEqual([{ _id: "p1", _status: "inactive", _reason: "Nicho não permitido" }]));
  });

  it("produto pausado pelo seller: sem botão principal, reativar só no menu", async () => {
    handlers.get_admin_product_detail = () => ({ data: detail({ status: "inactive", approved_at: ago(300) }), error: null });
    wrap(<ProductsCenter />);
    const sheet = await openRow(/Abrir Método Lançamento 7D/);
    await within(sheet).findByText(/Aprovado em/);
    expect(within(sheet).queryByRole("button", { name: "Reativar" })).not.toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Colocar em revisão" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Mais ações do produto" })).toBeInTheDocument();
  });

  it("marcar Black pede confirmação; cancelar não grava", async () => {
    wrap(<ProductsCenter />);
    const sheet = await openRow(/Abrir Método Lançamento 7D/);
    fireEvent.click(await within(sheet).findByRole("radio", { name: /Black/ }));
    const ask = await screen.findByRole("alertdialog");
    expect(within(ask).getByText("Marcar como Black?")).toBeInTheDocument();
    fireEvent.click(within(ask).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(calls("admin_set_product_classification")).toHaveLength(0);
    fireEvent.click(within(sheet).getByRole("radio", { name: /Gray/ }));
    await waitFor(() => expect(calls("admin_set_product_classification")).toEqual([{ _id: "p1", _class: "gray", _note: null }]));
    expect(calls("get_admin_product_detail").length).toBeLessThanOrEqual(2); // uma releitura por clique, não duas
  });

  it("Analisar fila abre o mais antigo e, depois de decidir, avisa que a fila acabou", async () => {
    let decided = false;
    handlers.admin_set_product_status = () => { decided = true; return { data: { ok: true }, error: null }; };
    handlers.get_admin_products_page = (a) => {
      if (a._page_size === 1) return { data: pageOf([], { total: 3, summary: summary({ pending_review: 1 }) }), error: null };
      if (a._page_size === 2) return { data: pageOf(decided ? [] : [product()]), error: null };
      return { data: pageOf([product()]), error: null };
    };
    wrap(<ProductsCenter />);
    fireEvent.click(await screen.findByRole("button", { name: "Analisar fila (1)" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(await within(sheet).findByRole("button", { name: "Aprovar" }));
    const dlg = await screen.findByRole("dialog", { name: "Aprovar?" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Aprovar" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Fila em dia: nenhum outro produto esperando análise."));
    expect(calls("get_admin_products_page").filter((a) => a._page_size === 2).every((a) => a._status === "pending_review" && a._search === null)).toBe(true);
  });
});

/* ───────── rodada 5: chaves novas da lista e da ficha ───────── */

describe("Produtos, rodada 5", () => {
  const upsell = { enabled: true, type: "page", name: "Mentoria", price: 497, discount: 20, url: "https://exemplo.com/mentoria", shown: true };
  const downsell = { enabled: true, name: "ignorado", price: 197, delay: 5, url: "https://exemplo.com/plano-b", shown: false };

  it("aprovação = ever_paid ÷ tentativas; sem ever_paid não inventa número", () => {
    expect(productApproval({ ever_paid: 90, attempts: 120 })).toBe(75);
    expect(productApproval({ ever_paid: null, attempts: 120 })).toBeNull();
    expect(salesSub({ attempts: 120, ever_paid: 90 })).toBe("75,0% de 120 tentativas");
    expect(salesSub({ attempts: 120, ever_paid: null })).toBe("120 tentativas");
    expect(salesSub({ attempts: 0, ever_paid: 0 })).toBe("sem tentativas");
    expect(parseProductsPage(pageOf([product({ ever_paid: 3 })])).items[0].ever_paid).toBe(3);
  });

  it("ficha lê upsell, downsell (sem nome), métodos da conta e do comprador e afiliados estornados", () => {
    const d = parseProductDetail(detail({ upsell, downsell, account_methods: { pix: true, card: false, boleto: true }, buyer_methods: { pix: true, card: false, boleto: false } },
      { stats: { attempts: 10, sales: 6, ever_paid: 8 }, affiliate: { sales: 2, commission: 59.4, refunded_sales: 1, reversed_commission: 29.7 } }));
    expect(d.product.upsell).toMatchObject({ enabled: true, name: "Mentoria", shown: true, discount: 20 });
    expect(d.product.downsell).toMatchObject({ enabled: true, name: null, shown: false });
    expect(d.product.account_methods).toEqual({ pix: true, card: false, boleto: true });
    expect(d.stats.ever_paid).toBe(8);
    expect(d.affiliate).toEqual({ sales: 2, commission: 59.4, refunded_sales: 1, reversed_commission: 29.7 });
    expect(parseProductDetail(detail({ upsell: null })).product.upsell).toBeNull();
    expect(parseProductDetail(detail()).product.upsell).toBeUndefined();
  });

  it("diz por que a oferta ligada não aparece para o comprador", () => {
    const o = (x: Record<string, unknown>) => ({ enabled: true, name: null, price: null, url: "https://a.com", shown: false, type: "page", discount: null, delay: null, ...x });
    expect(offerHiddenReason("upsell", o({ type: "none" }), null, true)).toBe("o tipo da oferta não é página nem popup");
    expect(offerHiddenReason("upsell", o({ url: "http://a.com" }), null, true)).toBe("o link não é https");
    expect(offerHiddenReason("downsell", o({}), o({ shown: false }), true)).toBe("só aparece quando o upsell aparece");
    expect(offerHiddenReason("upsell", o({}), null, false)).toBe("o produto não está no ar");
  });

  it("aba Checkout: o que o comprador vê, ofertas e afiliados com estorno; aba Vendas: aprovação", async () => {
    handlers.get_admin_product_detail = () => ({
      data: detail({ status: "active", approved_at: ago(100), upsell, downsell, account_methods: { pix: true, card: false, boleto: false }, buyer_methods: { pix: true, card: false, boleto: false } },
        { stats: { attempts: 10, sales: 6, gross: 1782, net: 1700, fees: 82, pending: 0, failed: 2, refunds: 1, refunded: 297, chargebacks: 1, chargeback_amount: 297, ever_paid: 8 },
          affiliate: { sales: 2, commission: 59.4, refunded_sales: 1, reversed_commission: 29.7 } }),
      error: null,
    });
    wrap(<ProductsCenter />);
    const sheet = await openRow(/Abrir Método Lançamento 7D/);
    fireEvent.click(await within(sheet).findByRole("tab", { name: "Vendas" }));
    expect(await within(sheet).findByText("80,0%, 8 já pagas")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("tab", { name: "Checkout" }));
    expect(await within(sheet).findByText("O que o comprador vê: ligado no produto e liberado na conta do seller.")).toBeInTheDocument();
    expect(within(sheet).getByText("Ligado no produto, bloqueado na conta do seller")).toBeInTheDocument(); // cartão
    expect(within(sheet).getByText("Desligado no produto e bloqueado na conta")).toBeInTheDocument(); // boleto
    // estado, termos e link ficam no mesmo valor, separados por quebra de linha
    expect(within(sheet).getByText(/^Ligado: o comprador vê depois do pagamento aprovado/)).toHaveTextContent("Mentoria, R$ 497,00, 20% de desconto");
    expect(within(sheet).getByText(/Ligado, mas o comprador não vê/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/ignorado/)).toBeNull();
    expect(within(sheet).getByText("2, R$ 59,40 de comissão; 1 estornada, R$ 29,70 de comissão devolvida")).toBeInTheDocument();
  });

  it("upsell e downsell nulos aparecem como não configurados", async () => {
    handlers.get_admin_product_detail = () => ({ data: detail({ upsell: null, downsell: null }), error: null });
    wrap(<ProductsCenter />);
    const sheet = await openRow(/Abrir Método Lançamento 7D/);
    fireEvent.click(await within(sheet).findByRole("tab", { name: "Checkout" }));
    expect(await within(sheet).findAllByText("Não configurado")).toHaveLength(2);
  });
});
