import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const from = vi.fn(() => ({}));
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = () => ch; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => (from as (...x: unknown[]) => unknown)(...a), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() } } };
});
vi.mock("@/components/transactions/TransactionTimeline", () => ({ default: () => null, TransactionTimeline: () => null }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div>ficha do seller {userId}</div> : null) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));

import { toast } from "sonner";
import CouponsCenter from "@/features/admin-coupons/CouponsCenter";
import {
  checkReason, discountLabel, expiryLabel, historyLabel, isFullDiscount, parseCouponDetail, parseCouponsPage, stateInfo, usesLabel, zeroPriceCount, zeroesPrice,
} from "@/features/admin-coupons/couponsModel";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const coupon = (over: Record<string, unknown> = {}) => ({
  id: "k1", code: "BLACK20", state: "active", discount_type: "percentage", discount_value: 20, apply_to_bumps: false, max_uses: 100, current_uses: 38, is_active: true,
  expires_at: null, created_at: ago(200), hold_reason: null, hold_at: null, product_id: "p1", product_name: "Método Lançamento 7D", product_deleted: false,
  seller_user_id: "s1", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com", sales: 36, buyers: 34, discount: 1420.4, gross: 5680, open_reservations: 2, ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({ all: 3, active: 2, paused: 1, expired: 0, exhausted: 0, held: 1, full_discount: 1, sales: 41, buyers: 35, discount: 1618.4, ...over });
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, summary: summary(), generated_at: ago(0), ...over });

const sale = (over: Record<string, unknown> = {}) => ({ id: "t1", status: "completed", amount: 157.6, discount_amount: 39.4, payment_method: "pix", created_at: ago(3), buyer_name: "Rafael Menezes", buyer_email: "rafael@exemplo.com", simulated: false, ...over });
const detail = (over: Record<string, unknown> = {}) => ({
  coupon: { id: "k1", code: "BLACK20", state: "active", discount_type: "percentage", discount_value: 20, apply_to_bumps: true, max_uses: 100, current_uses: 38, is_active: true, expires_at: null, created_at: ago(200), hold_reason: null, hold_at: null },
  product: { id: "p1", name: "Método Lançamento 7D", price: 197, deleted: false },
  seller: { user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com", account_status: "active" },
  stats: { sales: 36, buyers: 34, discount: 1420.4, gross: 5680, refunds: 1, chargebacks: 0, open_reservations: 2, lost: 5, simulated: 1 },
  sales: [
    sale(),
    sale({ id: "t2", status: "pending", buyer_name: null, buyer_email: "ana@exemplo.com" }),
    sale({ id: "t3", status: "refunded", buyer_name: "Juliana Prado", buyer_email: "ju@exemplo.com" }),
    sale({ id: "t4", amount: 1, discount_amount: 99, buyer_name: "Teste", buyer_email: "teste@exemplo.com", simulated: true }),
  ],
  history: [{ id: "h1", action: "coupon_release", created_at: ago(50), admin_name: "Admin", details: { reason: "Seller corrigiu o cupom" } }],
  ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const tableRows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);
const openRow = async (code: string, seller = "Marina Duarte") => { fireEvent.click(await screen.findByRole("button", { name: `Abrir o cupom ${code}, de ${seller}` })); return screen.findByRole("dialog"); };

beforeEach(() => {
  rpc.mockReset(); from.mockClear(); confirmSpy.mockClear();
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_coupons_page = (a) => (a._page_size === 1 ? { data: pageOf([], { total: 12, summary: summary({ all: 12, active: 8, full_discount: 2, held: 3 }) }), error: null } : {
    data: pageOf([
      coupon(),
      coupon({ id: "k2", code: "GRATIS100", discount_value: 100, max_uses: null, current_uses: 2, sales: 2, buyers: 1, discount: 198, gross: 2, product_id: null, product_name: null, seller_name: "Loja do Caio" }),
      coupon({ id: "k3", code: "AUTOCOMPRA", state: "held", is_active: false, hold_at: ago(30), hold_reason: "Autocompra do seller", discount_value: 100, seller_name: "Loja do Caio" }),
    ]),
    error: null,
  });
  handlers.get_admin_coupon_detail = () => ({ data: detail(), error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { ok: true }, error: null }));
});

/* ───────── modelo ───────── */

describe("couponsModel", () => {
  it("lê lista e raio-X e rejeita formato inesperado", () => {
    expect(parseCouponsPage(pageOf([coupon()])).items[0].code).toBe("BLACK20");
    expect(() => parseCouponsPage(null)).toThrow();
    expect(parseCouponDetail(detail()).product?.price).toBe(197);
  });

  it("zera o preço: 100% ou valor fixo igual ou maior que o preço", () => {
    expect(isFullDiscount({ discount_type: "percentage", discount_value: 100 })).toBe(true);
    expect(zeroesPrice({ discount_type: "fixed", discount_value: 200 }, 197)).toBe(true);
    expect(zeroesPrice({ discount_type: "fixed", discount_value: 197 }, 197)).toBe(true);
    expect(zeroesPrice({ discount_type: "fixed", discount_value: 50 }, 197)).toBe(false);
    expect(zeroesPrice({ discount_type: "fixed", discount_value: 500 }, null)).toBe(false);
    expect(zeroesPrice({ discount_type: "percentage", discount_value: 20 }, 10)).toBe(false);
    // rodada 5: valor fixo que deixa só o centavo também zera; a chave do servidor vence a conta local
    expect(zeroesPrice({ discount_type: "fixed", discount_value: 196.99 }, 197)).toBe(true);
    expect(zeroesPrice({ discount_type: "fixed", discount_value: 500, zeroes_price: true }, null)).toBe(true);
    expect(zeroesPrice({ discount_type: "percentage", discount_value: 100, zeroes_price: false })).toBe(false);
    expect(zeroPriceCount({ full_discount: 1, zero_price: 4 })).toBe(4);
    expect(zeroPriceCount({ full_discount: 1 })).toBe(1);
    expect(parseCouponsPage(pageOf([coupon({ zeroes_price: true })], { summary: summary({ zero_price: 5 }) }))).toMatchObject({ summary: { zero_price: 5 }, items: [{ zeroes_price: true }] });
    expect("zeroes_price" in parseCouponsPage(pageOf([coupon()])).items[0]).toBe(false);
  });

  it("textos", () => {
    expect(stateInfo("held").label).toBe("Pausado pela equipe");
    expect(discountLabel({ discount_type: "fixed", discount_value: 25 })).toMatch(/R\$\s25,00/);
    expect(usesLabel({ current_uses: 1, max_uses: null })).toBe("1 uso");
    expect(expiryLabel({ expires_at: ago(48) })).toMatch(/^Expirou em/);
    expect(historyLabel("coupon_hold")).toBe("Pausado pela equipe");
    expect(checkReason("ab")).toMatch(/mínimo 5/);
  });
});

/* ───────── tela ───────── */

describe("CouponsCenter", () => {
  it("números e selo da leitura global; a busca muda só a lista", async () => {
    wrap(<CouponsCenter isAdmin />);
    expect(await screen.findByText("2 cupons no ar zeram o preço")).toBeInTheDocument();
    expect(screen.getByText("de 12 cupons")).toBeInTheDocument();
    expect(tableRows()).toHaveLength(3);
    expect(within(tableRows()[1]).getAllByText("A venda sai por R$ 0,01").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Buscar cupom"), { target: { value: "black" } });
    await waitFor(() => expect(calls("get_admin_coupons_page").at(-1)).toMatchObject({ _search: "black", _page: 1, _page_size: 25 }));
    expect(calls("get_admin_coupons_page").filter((a) => a._page_size === 1).every((a) => a._search === null)).toBe(true);
    expect(screen.getByText("2 cupons no ar zeram o preço")).toBeInTheDocument();
    expect(from).not.toHaveBeenCalled();
  });

  it("validade aparece na linha", async () => {
    handlers.get_admin_coupons_page = () => ({ data: pageOf([coupon({ state: "expired", expires_at: ago(48) })]), error: null });
    wrap(<CouponsCenter isAdmin />);
    expect((await screen.findAllByText(/^Expirou em/)).length).toBeGreaterThan(0);
  });

  it("ficha: regras, uso, vendas com forma de pagamento e histórico", async () => {
    wrap(<CouponsCenter isAdmin />);
    const sheet = await openRow("BLACK20");
    expect(await within(sheet).findByText("O desconto vale também nelas")).toBeInTheDocument();
    expect(within(sheet).getByText("1, fora das contas")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("tab", { name: /Vendas/ }));
    expect(within(sheet).getByText("Simulada")).toBeInTheDocument();
    expect(within(sheet).getAllByText(/Pix/).length).toBeGreaterThan(0);
    fireEvent.click(within(sheet).getByRole("tab", { name: "Histórico" }));
    expect(within(sheet).getByText("Seller corrigiu o cupom")).toBeInTheDocument();
  });

  it("cupom fixo maior que o preço avisa que derruba o preço", async () => {
    handlers.get_admin_coupon_detail = () => ({ data: detail({ coupon: { ...detail().coupon, discount_type: "fixed", discount_value: 250 } }), error: null });
    wrap(<CouponsCenter isAdmin />);
    const sheet = await openRow("BLACK20");
    expect(await within(sheet).findByText(/a venda de Método Lançamento 7D sai por R\$ 0,01/)).toBeInTheDocument();
  });

  it("rodada 5: o servidor decide se zera o preço e quantos produtos no ar ficam por R$ 0,01", async () => {
    handlers.get_admin_coupons_page = (a) => (a._page_size === 1
      ? { data: pageOf([], { total: 12, summary: summary({ full_discount: 1, zero_price: 3 }) }), error: null }
      : { data: pageOf([coupon({ code: "MENOS200", discount_type: "fixed", discount_value: 200, product_id: null, product_name: null, zeroes_price: true }), coupon({ id: "k9", code: "CEM", discount_value: 100, zeroes_price: false })]), error: null });
    handlers.get_admin_coupon_detail = () => ({ data: detail({ product: null, coupon: { ...detail().coupon, discount_type: "fixed", discount_value: 200, zeroes_price: true, zeroed_products: 2 } }), error: null });
    wrap(<CouponsCenter isAdmin />);
    expect(await screen.findByText("3 cupons no ar zeram o preço")).toBeInTheDocument();
    expect(within(tableRows()[0]).getAllByText("A venda sai por R$ 0,01").length).toBeGreaterThan(0);
    expect(within(tableRows()[1]).queryByText(/sai por/)).toBeNull();
    const sheet = await openRow("MENOS200");
    expect(await within(sheet).findByText(/a venda sai por R\$ 0,01 em 2 produtos no ar do seller/)).toBeInTheDocument();
  });

  it("pausar: exige motivo, pede senha, chama a RPC e avisa", async () => {
    wrap(<CouponsCenter isAdmin />);
    const sheet = await openRow("BLACK20");
    fireEvent.click(await within(sheet).findByRole("button", { name: "Pausar cupom" }));
    const dlg = await screen.findByRole("dialog", { name: "Pausar cupom?" });
    expect(within(dlg).getByText(/nem apagar o cupom/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Pausar cupom" }));
    expect(await within(dlg).findByText(/mínimo 5/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Autocompra do seller" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Pausar cupom" }));
    await waitFor(() => expect(calls("admin_set_coupon_hold")).toEqual([{ _id: "k1", _hold: true, _reason: "Autocompra do seller" }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/^Pausar cupom: BLACK20, de Marina Duarte/));
    expect(toast.success).toHaveBeenCalledWith("Cupom pausado. O checkout já recusa o código.");
  });

  it("liberar: cupom retido mostra o motivo e libera com motivo pronto", async () => {
    handlers.get_admin_coupon_detail = () => ({ data: detail({ coupon: { ...detail().coupon, state: "held", is_active: false, hold_at: ago(30), hold_reason: "Autocompra do seller" } }), error: null });
    wrap(<CouponsCenter isAdmin />);
    const sheet = await openRow("BLACK20");
    expect(await within(sheet).findByText(/Motivo: Autocompra do seller/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Liberar cupom" }));
    const dlg = await screen.findByRole("dialog", { name: "Liberar cupom?" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Pausa feita por engano" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Liberar cupom" }));
    await waitFor(() => expect(calls("admin_set_coupon_hold")).toEqual([{ _id: "k1", _hold: false, _reason: "Pausa feita por engano" }]));
  });

  it("erro na lista mostra aviso e tenta de novo", async () => {
    let fail = true;
    handlers.get_admin_coupons_page = (a) => (fail && a._page_size === 25 ? { data: null, error: { message: "boom" } } : { data: pageOf([coupon()]), error: null });
    wrap(<CouponsCenter isAdmin />);
    expect(await screen.findByText("Não foi possível carregar os cupons.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });
});
