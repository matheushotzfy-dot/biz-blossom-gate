import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const saleRow: { current: Record<string, unknown> | null } = { current: null };
const from = vi.fn((_table: string) => {
  const b: Record<string, unknown> = {};
  b.select = () => b; b.eq = () => b;
  b.maybeSingle = async () => ({ data: saleRow.current, error: null });
  return b;
});
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = (_e: unknown, _f: unknown, cb: () => void) => { (globalThis as { __dspRealtime?: () => void }).__dspRealtime = cb; return ch; }; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => (from as (...x: unknown[]) => unknown)(...a), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() } } };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/admin-transactions/TransactionSheet", () => ({
  TransactionSheet: ({ tx }: { tx: { id: string } | null }) => (tx ? <div data-testid="ficha-venda">Ficha da venda {tx.id}</div> : null),
}));
vi.mock("@/features/admin-finance/SellerSheet", () => ({
  SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div data-testid="ficha-seller">Ficha do seller {userId}</div> : null),
}));
const askReason = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({
  useReason: () => ({ ask: askReason, dialog: null }),
  useConfirm: () => ({ ask: vi.fn(), dialog: null }),
}));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));

import { toast } from "sonner";
import DisputesCenter from "@/features/admin-disputes/DisputesCenter";
import { AdminShellContext } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import {
  checkDecision, checkOpen, checkRefund, deadlineInfo, decisionPlan, disputeError, eventLabel, feeReturned, fitType, keptFeeOf, lastPage, linkify, methodLabel,
  parseDisputesPage, parseEvents, parseFeePolicy, parseSales, parseSalesPage, refProblem, refundScope, saleNumbersOf, isPendingRefundError, relativeSpan, remainingOf, saleBlockedForDispute, saleBlockedForRefund, statusInfo,
  typeForTab, typeLabel, typeProblem, type SaleHit,
} from "@/features/admin-disputes/disputesModel";

/* ───────── dados ───────── */

const hoursFromNow = (h: number) => new Date(Date.now() + h * 36e5).toISOString();
const dispute = (over: Record<string, unknown> = {}) => ({
  id: "d1", transaction_id: "8f2a1c9e-0000-4000-8000-000000000001", seller_user_id: "s1", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com",
  type: "medpix", status: "open", reason: "Cliente contestou o Pix no banco.", amount: 197, buyer_name: "Ana Souza", buyer_email: "ana@exemplo.com",
  created_at: hoursFromNow(-70), response_deadline: hoursFromNow(-3), seller_response: null, seller_responded_at: null, admin_notes: null, fee_amount: 0,
  resolved_at: null, external_ref: null, evidence: [], held_amount: 183.21, payment_method: "pix", tx_amount: 197, product_name: "Método Lançamento 7D",
  ready: true, tx_fee_amount: 13.79, tx_net_amount: 183.21, tx_refunded_amount: 0, tx_fee_refunded_amount: 0, ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({ all: 3, active: 2, ready: 1, open: 1, in_review: 1, seller: 0, buyer: 1, overdue: 1, soon: 0, held: 273.41, active_amount: 294, lost_amount: 297, fees: 12.5, ...over });
const program = (over: Record<string, unknown> = {}) => ({ active: 2, ready: 1, overdue: 1, held: 273.41, ...over });
const counts = (over: Record<string, unknown> = {}) => ({ all: 2, medpix: 1, pre_med_pix: 0, refund: 0, chargeback: 1, ...over });
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, summary: summary(), type_counts: counts(), program: program(), ...over });

const SALE_PIX = { id: "8f2a1c9e-0000-4000-8000-000000000011", amount: 197, refunded_amount: 0, status: "approved", payment_method: "pix", customer_name: "Ana Souza", customer_email: "ana@exemplo.com", created_at: "2026-11-20T12:00:00Z", is_simulated: false, seller_name: "Marina Duarte", product_name: "Método Lançamento 7D", open_dispute: false, pending_refund: false };
const SALE_CARD = { ...SALE_PIX, id: "3b7d44aa-0000-4000-8000-000000000012", amount: 97, refunded_amount: 40, status: "approved", payment_method: "credit_card", customer_name: null, customer_email: "ana.souza@exemplo.com" };
const SALE_OPEN = { ...SALE_PIX, id: "5c1e0000-0000-4000-8000-000000000013", status: "disputed", open_dispute: true, customer_name: "Ana Paula", customer_email: "anapaula@exemplo.com" };

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1] as Record<string, unknown>);

const shellNavigate = vi.fn();
function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AdminShellContext.Provider value={{ navigate: shellNavigate }}>{ui}</AdminShellContext.Provider></QueryClientProvider>);
}
const tableRows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

beforeEach(() => {
  rpc.mockReset(); from.mockClear(); askReason.mockReset(); confirmSpy.mockClear(); shellNavigate.mockClear();
  saleRow.current = { id: "8f2a1c9e-0000-4000-8000-000000000001", amount: 197, fee_amount: 13.79, refunded_amount: 0, net_amount: 183.21, customer_phone: "44999990000", status: "disputed" };
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_disputes_page = () => ({ data: pageOf([dispute(), dispute({ id: "d2", type: "chargeback", status: "in_review", seller_name: "Loja do Caio", amount: 97, payment_method: "credit_card", response_deadline: hoursFromNow(20) })]), error: null });
  handlers.get_admin_dispute_events = () => ({ data: [{ id: "e1", event: "opened", note: "Cliente contestou o Pix no banco.", created_at: "2026-11-22T10:00:00Z", actor_name: "Admin" }], error: null });
  handlers.get_refund_fee_policy = () => ({ data: { return_fee: true, dispute_return_fee: true }, error: null });
  handlers.admin_search_sales_page = (a) => ({ data: { items: String(a._query).includes("zzz") ? [] : [SALE_PIX, SALE_CARD, SALE_OPEN], has_more: false }, error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: null, error: null }));
});

/* ───────── modelo ───────── */

describe("disputesModel", () => {
  it("nomes em português", () => {
    expect(typeLabel("medpix")).toBe("MED Pix");
    expect(typeLabel("pre_med_pix")).toBe("Pré-MED");
    expect(typeLabel("x")).toBe("Outro tipo");
    expect(methodLabel("pix")).toBe("Pix");
    expect(methodLabel("credit_card")).toBe("Cartão");
    expect(methodLabel(null)).toBe("—");
    expect(eventLabel("won_by_seller")).toBe("Decidida a favor do seller");
    expect(eventLabel("lost_by_seller")).toBe("Decidida contra o seller");
    expect(eventLabel("zzz")).toBe("Outra atualização");
    expect(eventLabel("refund_payout_queued")).toMatch(/Reembolsos a confirmar/);
    expect(eventLabel("refund_pending_at_open")).toBe("Havia um reembolso aguardando confirmação");
  });

  it("situação: defesa recebida e decisões", () => {
    expect(statusInfo({ status: "open", seller_response: null })).toEqual({ label: "Aguardando defesa", tone: "warning" });
    expect(statusInfo({ status: "open", seller_response: "oi" })).toEqual({ label: "Defesa recebida", tone: "info" });
    expect(statusInfo({ status: "in_review", seller_response: null }).label).toBe("Em análise");
    expect(statusInfo({ status: "resolved_seller", seller_response: null }).tone).toBe("success");
    expect(statusInfo({ status: "resolved_buyer", seller_response: null }).tone).toBe("destructive");
  });

  it("tempo relativo e prazo da defesa", () => {
    expect(relativeSpan(3 * 36e5)).toBe("em 3 h");
    expect(relativeSpan(-5 * 36e5)).toBe("há 5 h");
    expect(relativeSpan(-3 * 864e5)).toBe("há 3 dias");
    expect(relativeSpan(20 * 60_000)).toBe("em 20 min");
    expect(relativeSpan(20_000)).toBe("em instantes");
    expect(relativeSpan(-20_000)).toBe("agora há pouco");
    const now = Date.parse("2026-11-25T12:00:00Z");
    const base = { status: "open", seller_response: null };
    expect(deadlineInfo({ ...base, response_deadline: "2026-11-25T09:00:00Z" }, now)).toEqual({ label: "Prazo venceu há 3 h", tone: "destructive" });
    expect(deadlineInfo({ ...base, response_deadline: "2026-11-26T09:00:00Z" }, now)).toEqual({ label: "Prazo vence em 21 h", tone: "warning" });
    expect(deadlineInfo({ ...base, response_deadline: "2026-11-30T12:00:00Z" }, now)).toEqual({ label: "Prazo vence em 5 dias", tone: "neutral" });
    expect(deadlineInfo({ ...base, response_deadline: null }, now)?.label).toBe("Sem prazo definido");
    expect(deadlineInfo({ status: "open", seller_response: "x", response_deadline: "2026-11-20T00:00:00Z" }, now)?.label).toBe("Defesa enviada");
    expect(deadlineInfo({ status: "resolved_seller", seller_response: null, response_deadline: "2026-11-20T00:00:00Z" }, now)).toBeNull();
  });

  it("MED só vale no Pix e chargeback só no cartão", () => {
    expect(typeProblem("medpix", { payment_method: "credit_card" })).toMatch(/só vale para venda no Pix.*Cartão/);
    expect(typeProblem("pre_med_pix", { payment_method: "boleto" })).toMatch(/Pré-MED só vale/);
    expect(typeProblem("chargeback", { payment_method: "pix" })).toMatch(/Chargeback só vale para venda no cartão/);
    expect(typeProblem("refund", { payment_method: "pix" })).toBeNull();
    expect(typeProblem("medpix", null)).toBeNull();
    expect(fitType("chargeback", { payment_method: "pix" })).toBe("medpix");
    expect(fitType("medpix", { payment_method: "credit_card" })).toBe("chargeback");
    expect(fitType("medpix", { payment_method: "boleto" })).toBe("refund");
    expect(fitType("refund", { payment_method: "pix" })).toBe("refund");
    // o servidor aceita os nomes antigos do cartão e não diferencia maiúsculas
    expect(typeProblem("chargeback", { payment_method: "card" })).toBeNull();
    expect(typeProblem("chargeback", { payment_method: "Cartao" })).toBeNull();
    expect(typeProblem("medpix", { payment_method: "PIX" })).toBeNull();
    expect(fitType("medpix", { payment_method: "card" })).toBe("chargeback");
  });

  it("quais vendas aceitam disputa e reembolso", () => {
    const sale = (o: Partial<SaleHit>): SaleHit => ({ ...(SALE_PIX as SaleHit), ...o });
    expect(saleBlockedForDispute(sale({}))).toBeNull();
    expect(saleBlockedForDispute(sale({ is_simulated: true }))).toMatch(/simulada/);
    expect(saleBlockedForDispute(sale({ open_dispute: true }))).toMatch(/já existe uma disputa/i);
    expect(saleBlockedForDispute(sale({ status: "waiting_payment" }))).toMatch(/não está paga/);
    expect(saleBlockedForDispute(sale({ refunded_amount: 197 }))).toMatch(/toda reembolsada/);
    // o servidor só abre disputa em approved/paid/completed
    expect(saleBlockedForDispute(sale({ status: "partially_refunded", refunded_amount: 40 }))).toMatch(/não está paga/);
    expect(saleBlockedForDispute(sale({ status: "disputed" }))).toMatch(/já existe uma disputa/i);
    expect(saleBlockedForRefund(sale({ status: "partially_refunded", refunded_amount: 40 }))).toBeNull();
    expect(saleBlockedForRefund(sale({}))).toBeNull();
    expect(saleBlockedForRefund(sale({ status: "disputed" }))).toMatch(/decida a disputa/);
    expect(saleBlockedForRefund(sale({ pending_refund: true }))).toMatch(/aguardando confirmação/);
    // o servidor recusa disputa (pelo admin) em venda com reembolso aguardando confirmação
    expect(saleBlockedForDispute(sale({ pending_refund: true }))).toMatch(/Reembolsos a confirmar/);
    expect(isPendingRefundError({ message: "decida antes o reembolso pendente desta venda em Pendentes de aprovação" })).toBe(true);
    expect(isPendingRefundError({ message: "boom" })).toBe(false);
    expect(refProblem("")).toBeNull();
    expect(refProblem("ab")).toMatch(/3 caracteres/);
    expect(refProblem("x".repeat(121))).toMatch(/120/);
    expect(refProblem("MED-2026-001")).toBeNull();
    expect(remainingOf({ amount: 97, refunded_amount: 40 })).toBe(57);
    expect(remainingOf({ amount: 97, refunded_amount: 120 })).toBe(0);
  });

  it("valida abertura, reembolso e decisão antes de enviar", () => {
    const pix = SALE_PIX as SaleHit; const card = SALE_CARD as SaleHit;
    expect(checkOpen(null, "medpix", "motivo ok", 7)).toBe("Escolha a venda.");
    expect(checkOpen(pix, "medpix", "abc", 7)).toMatch(/motivo/);
    expect(checkOpen(pix, "medpix", "motivo ok", 0)).toMatch(/1 a 30/);
    expect(checkOpen(pix, "medpix", "motivo ok", 31)).toMatch(/1 a 30/);
    expect(checkOpen(card, "medpix", "motivo ok", 7)).toMatch(/só vale para venda no Pix/);
    expect(checkOpen(pix, "medpix", "motivo ok", 7)).toBeNull();
    expect(checkRefund(card, 0, "motivo ok")).toMatch(/valor/);
    expect(checkRefund(card, 58, "motivo ok")).toMatch(/passa do que ainda pode/);
    expect(checkRefund(card, 57, "abc")).toMatch(/motivo/);
    expect(checkRefund(card, 57, "motivo ok")).toBeNull();
    expect(checkRefund(SALE_OPEN as SaleHit, 10, "motivo ok")).toMatch(/decida a disputa/);
    expect(checkDecision("seller", "  ", 0, 197)).toMatch(/justificativa/);
    expect(checkDecision("buyer", "sem defesa", 300, 197)).toMatch(/taxa não pode passar/);
    expect(checkDecision("buyer", "sem defesa", 12.5, 197)).toBeNull();
    expect(checkDecision("seller", "tem prova", 0, 197)).toBeNull();
  });

  it("diz o que a decisão faz no saldo, com a taxa da venda conforme a regra e o tipo", () => {
    const fmt = (n: number) => `R$ ${n.toFixed(2).replace(".", ",")}`;
    const med = { held_amount: 183.21, type: "medpix", amount: 197 };
    const won = decisionPlan("seller", med, 0, { returned: true, keptFee: 13.79 }, fmt);
    expect(won.debit).toBe(0);
    expect(won.lines[0]).toBe("R$ 183,21 voltam para o saldo do seller.");
    // regra devolve a taxa: só o congelado + a taxa da disputa
    const lost = decisionPlan("buyer", med, 12.5, { returned: true, keptFee: 13.79 }, fmt);
    expect(lost.debit).toBe(195.71);
    expect(lost.lines.join(" ")).toMatch(/vira chargeback.*Não nasce pedido de repasse/);
    expect(lost.lines.join(" ")).not.toMatch(/taxa da venda/);
    // regra fica com a taxa: soma a parte da taxa (M1)
    const kept = decisionPlan("buyer", med, 0, { returned: false, keptFee: 13.79 }, fmt);
    expect(kept.debit).toBe(197);
    expect(kept.lines.join(" ")).toMatch(/R\$ 13,79 da taxa da venda/);
    // regra não lida: não inventa total
    const unknown = decisionPlan("buyer", med, 0, { returned: null, keptFee: 13.79 }, fmt);
    expect(unknown.debit).toBeNull();
    expect(unknown.summary).toMatch(/pelo menos R\$ 183,21/);
    // reembolso perdido: venda reembolsada e o pedido em Reembolsos a confirmar (B2)
    const refund = decisionPlan("buyer", { ...med, type: "refund" }, 0, { returned: true, keptFee: 0 }, fmt);
    expect(refund.lines.join(" ")).toMatch(/fica como reembolsada.*Reembolsos a confirmar/);
    expect(refund.lines.join(" ")).not.toMatch(/chargeback/);
    expect(refund.lines.at(-1)).toBe("A decisão é definitiva.");
  });

  it("regra da taxa, parte da taxa e outras contas da tela", () => {
    expect(parseFeePolicy({ return_fee: true, dispute_return_fee: false })).toEqual({ refund: true, dispute: false });
    expect(parseFeePolicy(null)).toEqual({ refund: null, dispute: null });
    expect(feeReturned("refund", { refund: false, dispute: true })).toBe(false);
    expect(feeReturned("chargeback", { refund: false, dispute: true })).toBe(true);
    expect(feeReturned("medpix", undefined)).toBeNull();
    expect(keptFeeOf({ amount: 197, fee_amount: 13.79, refunded_amount: 0 })).toBe(13.79);
    expect(keptFeeOf({ amount: 100, fee_amount: 10, refunded_amount: 40 })).toBe(6);
    expect(keptFeeOf(null)).toBeNull();
    // números da venda que a lista manda por item
    expect(saleNumbersOf({ tx_amount: 100, tx_fee_amount: 10, tx_refunded_amount: 40 })).toEqual({ amount: 100, fee_amount: 10, refunded_amount: 40 });
    expect(saleNumbersOf({ tx_amount: 100, tx_fee_amount: null, tx_refunded_amount: null })).toBeNull();
    expect(typeForTab("medpix")).toBe("medpix");
    expect(typeForTab("refunds")).toBe("refund");
    expect(typeForTab("premed")).toBe("pre_med_pix");
    expect(typeForTab("chargeback")).toBe("chargeback");
    expect(typeForTab("disputes")).toBe("all");
    expect(lastPage(26)).toBe(2);
    expect(lastPage(0)).toBe(1);
    const card = { amount: 97, refunded_amount: 40 };
    expect(refundScope(card, 0)).toBeNull();
    expect(refundScope(card, 58)).toBeNull();
    expect(refundScope(card, 20)).toMatch(/parcial/);
    expect(refundScope(card, 57)).toMatch(/total/);
  });

  it("acha os links do texto da defesa e não confunde valor com código de erro", () => {
    expect(linkify("Prova: https://exemplo.com/a.pdf, e mais.")).toEqual([{ text: "Prova: " }, { text: "https://exemplo.com/a.pdf", href: "https://exemplo.com/a.pdf" }, { text: ", e mais." }]);
    expect(linkify("sem link")).toEqual([{ text: "sem link" }]);
    const msg = "o valor passa do que ainda pode ser reembolsado (R$ 1.404,00)";
    expect(friendlyError({ message: msg })).toBe("Registro não encontrado.");
    expect(disputeError({ message: msg }, "x", friendlyError)).toBe(msg);
    expect(disputeError({ message: "permission denied for table disputes" }, "x", friendlyError)).toBe("Você não tem permissão para esta ação.");
  });

  it("lê as respostas do servidor e recusa formato errado", () => {
    expect(() => parseDisputesPage(null)).toThrow();
    expect(() => parseDisputesPage({ items: "x" })).toThrow();
    expect(() => parseEvents({})).toThrow();
    expect(() => parseSales("x")).toThrow();
    expect(parseSales(null)).toEqual([]);
    const p = parseDisputesPage({ items: [{ id: "a", amount: "12.5", evidence: ["https://x.com", 3, ""], seller_email: "s@x.com" }], total: "1" });
    expect(p.items[0]).toMatchObject({ amount: 12.5, seller_name: "s@x.com", evidence: ["https://x.com"] });
    expect(p.total).toBe(1);
    expect(p.summary.active).toBe(0);
    expect(p.typeCounts.all).toBe(0);
    // servidor sem os campos novos: nulos, não zero
    expect(p.program).toBeNull();
    expect(p.summary.ready).toBeNull();
    expect(p.items[0]).toMatchObject({ ready: false, tx_fee_amount: null, tx_net_amount: null });
    const n = parseDisputesPage(pageOf([dispute()]));
    expect(n.program).toEqual({ active: 2, ready: 1, overdue: 1, held: 273.41 });
    expect(n.summary.ready).toBe(1);
    expect(n.items[0]).toMatchObject({ ready: true, tx_fee_amount: 13.79, tx_net_amount: 183.21, tx_refunded_amount: 0, fee_amount: 0 });
    expect(() => parseSalesPage([SALE_PIX])).toThrow();
    expect(parseSalesPage({ items: [{ ...SALE_PIX, net_amount: 183.21, fee_amount: 13.79, payable: true }], has_more: true })).toMatchObject({ hasMore: true, items: [{ net_amount: 183.21, fee_amount: 13.79 }] });
  });
});


/* ───────── tela ───────── */

const listCalls = () => calls("get_admin_disputes_page").filter((a) => a._page_size === 25);
const lastList = () => listCalls().at(-1)!;
const overviewCalls = () => calls("get_admin_disputes_page").filter((a) => a._page_size === 1);

describe("DisputesCenter", () => {
  it("abre filtrada pelo tipo do menu, com números, situação e prazo", async () => {
    wrap(<DisputesCenter initialType="medpix" />);
    expect(await screen.findByRole("button", { name: /Abrir MED Pix de Marina Duarte/ })).toBeInTheDocument();
    expect(lastList()).toEqual({ _type: "medpix", _status: "active", _search: null, _page: 1, _page_size: 25 });
    expect(screen.getByRole("heading", { level: 1, name: "Disputas" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filtrar por tipo" })).toHaveTextContent("MED Pix");
    expect(screen.getByText("1 com prazo vencido")).toBeInTheDocument();
    const rows = tableRows();
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getAllByText("Aguardando defesa").length).toBeGreaterThan(0);
    expect(within(rows[0]).getAllByText(/Prazo venceu há 3 h/).length).toBeGreaterThan(0);
    expect(within(rows[0]).getByText(/R\$\s183,21 congelados/)).toBeInTheDocument();
    expect(within(rows[1]).getAllByText("Em análise").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/R\$\s273,41/).length).toBeGreaterThan(0);
    expect(screen.getByRole("tab", { name: "Em aberto 2" })).toHaveAttribute("aria-selected", "true");
    expect(from).not.toHaveBeenCalled();
  });

  it("os números do topo vêm do bloco `program` e não mudam com a busca (B1)", async () => {
    handlers.get_admin_disputes_page = (a) => (a._search
      ? { data: pageOf([], { summary: summary({ active: 0, ready: 0, overdue: 0, held: 0 }), program: program({ active: 9, ready: 4, overdue: 2, held: 880 }) }), error: null }
      : { data: pageOf([dispute()], { program: program({ active: 9, ready: 4, overdue: 2, held: 880 }) }), error: null });
    wrap(<DisputesCenter />);
    await screen.findAllByRole("row");
    const stats = () => screen.getByRole("group", { name: /Números das disputas/ });
    expect(within(stats()).getByText("9")).toBeInTheDocument();
    expect(within(stats()).getByText("4 prontas para decidir")).toBeInTheDocument();
    expect(within(stats()).getByText(/R\$\s880,00/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar disputa"), { target: { value: "ana" } });
    await waitFor(() => expect(lastList()._search).toBe("ana"));
    expect(await screen.findByText("Nenhuma disputa com esses filtros")).toBeInTheDocument();
    expect(within(stats()).getByText("9")).toBeInTheDocument();
    expect(screen.getByText("2 com prazo vencido")).toBeInTheDocument();
    expect(overviewCalls().every((a) => a._search === null)).toBe(true);
  });

  it("'Prontas para decidir' é uma visão própria, com a contagem do servidor", async () => {
    wrap(<DisputesCenter initialType="medpix" />);
    await screen.findAllByRole("row");
    const tab = screen.getByRole("tab", { name: "Prontas para decidir 1" });
    fireEvent.click(tab);
    await waitFor(() => expect(lastList()).toEqual({ _type: "medpix", _status: "ready", _search: null, _page: 1, _page_size: 25 }));
    expect(tab).toHaveAttribute("aria-selected", "true");
  });

  it("o número 'Em aberto' leva às prontas quando há alguma", async () => {
    wrap(<DisputesCenter />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByTitle("Ver as disputas prontas para decidir"));
    await waitFor(() => expect(lastList()._status).toBe("ready"));
  });

  it("situação nas abas, busca e limpar filtros vão para o servidor e voltam à página 1", async () => {
    wrap(<DisputesCenter initialType="chargeback" />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("tab", { name: /^Contra o seller/ }));
    await waitFor(() => expect(lastList()._status).toBe("buyer"));
    fireEvent.change(screen.getByLabelText("Buscar disputa"), { target: { value: "  ana  " } });
    await waitFor(() => expect(lastList()._search).toBe("ana"));
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    await waitFor(() => expect(lastList()).toMatchObject({ _type: null, _status: "buyer", _search: null, _page: 1 }));
  });

  it("página que ficou vazia depois de decidir volta para a última (M3)", async () => {
    handlers.get_admin_disputes_page = (a) => (a._page_size === 1 ? { data: pageOf([dispute()]), error: null }
      : a._page === 2 ? { data: pageOf([], { total: 25 }), error: null } : { data: pageOf(Array.from({ length: 25 }, (_, i) => dispute({ id: `d${i}` })), { total: 26 }), error: null });
    wrap(<DisputesCenter />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(listCalls().some((a) => a._page === 2)).toBe(true));
    await waitFor(() => expect(lastList()._page).toBe(1));
    expect(screen.queryByText("Nenhuma disputa em aberto")).not.toBeInTheDocument();
  });

  it("erro de carga aparece com 'Tentar de novo' e não como lista vazia", async () => {
    let fail = true;
    handlers.get_admin_disputes_page = () => (fail ? { data: null, error: { message: "Sem conexão. Tente novamente." } } : { data: pageOf([dispute()]), error: null });
    wrap(<DisputesCenter />);
    expect(await screen.findByText("Não foi possível carregar as disputas.")).toBeInTheDocument();
    expect(screen.getAllByText("Indisponível").length).toBeGreaterThan(0);
    expect(screen.queryByText("Nenhuma disputa em aberto")).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: /Abrir MED Pix de Marina Duarte/ })).toBeInTheDocument();
  });

  it("vazio sem filtro oferece abrir disputa (sem prometer entrada automática) e com filtro oferece limpar", async () => {
    handlers.get_admin_disputes_page = () => ({ data: pageOf([], { summary: summary({ all: 0, active: 0, ready: 0, open: 0, in_review: 0, buyer: 0, overdue: 0, held: 0, active_amount: 0 }), type_counts: counts({ all: 0, medpix: 0, chargeback: 0 }), program: program({ active: 0, ready: 0, overdue: 0, held: 0 }) }), error: null });
    wrap(<DisputesCenter />);
    expect(await screen.findByText("Nenhuma disputa em aberto")).toBeInTheDocument();
    expect(screen.getByText("Nada em aberto")).toBeInTheDocument();
    expect(screen.queryByText(/Quando um comprador contestar/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar disputa"), { target: { value: "zzz" } });
    expect(await screen.findByText("Nenhuma disputa com esses filtros")).toBeInTheDocument();
  });

  it("abrir a venda e o seller pelo menu da linha usa as fichas de sempre", async () => {
    wrap(<DisputesCenter initialType="medpix" />);
    await screen.findAllByRole("row");
    fireEvent.keyDown(screen.getAllByRole("button", { name: "Mais ações da disputa de Marina Duarte" })[0], { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Abrir a venda" }));
    expect(await screen.findByTestId("ficha-venda")).toHaveTextContent("8f2a1c9e-0000-4000-8000-000000000001");
    expect(from).toHaveBeenCalledWith("transactions");
  });
});

/* ───────── ficha e decisão ───────── */

async function openFirst(type: "medpix" | "refund" = "medpix") {
  wrap(<DisputesCenter initialType={type} />);
  fireEvent.click(await screen.findByRole("button", { name: /Analisar .* de Marina Duarte/ }));
  return await screen.findByRole("dialog", { name: /de R\$/ });
}
const decisionDialog = () => screen.findByRole("dialog", { name: "Registrar decisão" });

describe("ficha da disputa", () => {
  it("mostra venda, defesa com links seguros, telefone e histórico; relê a disputa pelo id", async () => {
    handlers.get_admin_disputes_page = (a) => ({
      data: pageOf([dispute({ seller_response: "Entrega comprovada: https://exemplo.com/prova.pdf e javascript:alert(1)", seller_responded_at: "2026-11-23T10:00:00Z" })]), error: null,
    });
    const sheet = await openFirst();
    expect(within(sheet).getByText(/Entrega comprovada/)).toBeInTheDocument();
    const link = within(sheet).getByRole("link", { name: "https://exemplo.com/prova.pdf" });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(sheet).getAllByRole("link")).toHaveLength(1);
    expect(within(sheet).queryByText(/não anexou links/)).not.toBeInTheDocument();
    expect(await within(sheet).findByText("Disputa aberta")).toBeInTheDocument();
    expect(await within(sheet).findByText("(44) 99999-0000")).toBeInTheDocument();
    expect(calls("get_admin_dispute_events")).toEqual([{ _id: "d1" }]);
    expect(calls("get_admin_disputes_page").some((a) => a._search === "d1" && a._status === "all" && a._type === null)).toBe(true);
    fireEvent.click(within(sheet).getByRole("button", { name: "Abrir a ficha do seller" }));
    expect(await screen.findByTestId("ficha-seller")).toHaveTextContent("s1");
  });

  it("decidida por outra pessoa enquanto estava aberta: a ficha continua, avisa e tira as ações (B3, B11)", async () => {
    let decided = false;
    handlers.get_admin_disputes_page = (a) => (decided
      ? { data: pageOf(a._search === "d1" ? [dispute({ status: "resolved_seller", resolved_at: "2026-11-24T12:00:00Z" })] : []), error: null }
      : { data: pageOf([dispute()]), error: null });
    const sheet = await openFirst();
    expect(within(sheet).getByRole("button", { name: "Registrar decisão" })).toBeInTheDocument();
    const before = calls("get_admin_dispute_events").length;
    decided = true;
    await act(async () => { (globalThis as { __dspRealtime?: () => void }).__dspRealtime?.(); });
    expect(await within(sheet).findByText(/foi decidida enquanto a ficha estava aberta/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: /de R\$/ })).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Registrar decisão" })).not.toBeInTheDocument();
    await waitFor(() => expect(calls("get_admin_dispute_events").length).toBeGreaterThan(before));
  });

  it("decidir contra o seller: justificativa obrigatória, conta com a taxa da venda e senha", async () => {
    handlers.get_refund_fee_policy = () => ({ data: { return_fee: true, dispute_return_fee: false }, error: null });
    const sheet = await openFirst();
    fireEvent.click(within(sheet).getByRole("button", { name: "Registrar decisão" }));
    const dlg = await decisionDialog();
    fireEvent.click(within(dlg).getByRole("button", { name: "Registrar decisão" }));
    expect(await within(dlg).findByText("Escolha quem ganha a disputa.")).toBeInTheDocument();
    // líquido real da venda, pelos números que a lista manda por item (sem ler `transactions` para isso)
    const nums = within(dlg).getByLabelText("Números da venda");
    expect(within(nums).getByText("Taxa da venda").nextSibling).toHaveTextContent(/R\$\s13,79/);
    expect(within(nums).getByText("Líquido do seller na venda").nextSibling).toHaveTextContent(/R\$\s183,21/);
    fireEvent.click(within(dlg).getByRole("radio", { name: /Seller perdeu/ }));
    await waitFor(() => expect(within(dlg).getByText(/Sai do saldo do seller: R\$\s197,00/)).toBeInTheDocument());
    expect(within(dlg).getByText(/R\$\s13,79 da taxa da venda/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText(/Taxa da disputa/), { target: { value: "1250" } });
    expect(within(dlg).getByText(/Sai do saldo do seller: R\$\s209,50/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Decidir contra o seller" }));
    expect(within(dlg).getByText("Escreva a justificativa (mínimo 5 caracteres).")).toBeInTheDocument();
    expect(calls("admin_resolve_dispute")).toHaveLength(0);
    fireEvent.change(within(dlg).getByLabelText("Justificativa"), { target: { value: "Seller não respondeu no prazo." } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Decidir contra o seller" }));
    await waitFor(() => expect(calls("admin_resolve_dispute")).toHaveLength(1));
    expect(calls("admin_resolve_dispute")[0]).toEqual({ _dispute_id: "d1", _outcome: "buyer", _fee: 12.5, _note: "Seller não respondeu no prazo." });
    expect(confirmSpy.mock.calls[0][0]).toMatch(/contra o seller.*R\$\s209,50.*definitiva/);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/contra o seller/)));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("reembolso perdido avisa do pedido em Reembolsos a confirmar e leva até lá", async () => {
    handlers.get_admin_disputes_page = () => ({ data: pageOf([dispute({ type: "refund" })]), error: null });
    const sheet = await openFirst("refund");
    fireEvent.click(within(sheet).getByRole("button", { name: "Registrar decisão" }));
    const dlg = await decisionDialog();
    fireEvent.click(within(dlg).getByRole("radio", { name: /Seller perdeu/ }));
    expect(within(dlg).getByText(/nasce um pedido em Reembolsos a confirmar/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Justificativa"), { target: { value: "Produto não entregue." } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Decidir contra o seller" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [msg, opts] = vi.mocked(toast.success).mock.calls[0] as [string, { description: string; action: { label: string; onClick: () => void } }];
    expect(msg).toBe("Decidido contra o seller.");
    expect(opts.description).toMatch(/Reembolsos a confirmar/);
    expect(opts.action.label).toBe("Abrir Reembolsos a confirmar");
    opts.action.onClick();
    expect(shellNavigate).toHaveBeenCalledWith("refund-approvals");
  });

  it("a favor do seller não manda taxa; falha fica no popup, uma vez só", async () => {
    handlers.admin_resolve_dispute = () => ({ data: null, error: { message: "reautenticação necessária: confirme sua senha" } });
    const sheet = await openFirst();
    fireEvent.click(within(sheet).getByRole("button", { name: "Registrar decisão" }));
    const dlg = await decisionDialog();
    fireEvent.click(within(dlg).getByRole("radio", { name: /Seller ganhou/ }));
    expect(within(dlg).queryByLabelText(/Taxa da disputa/)).not.toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Justificativa"), { target: { value: "Comprovante de entrega ok." } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Decidir a favor do seller" }));
    await waitFor(() => expect(calls("admin_resolve_dispute")).toHaveLength(1));
    expect(calls("admin_resolve_dispute")[0]).toMatchObject({ _outcome: "seller", _fee: 0 });
    expect(await within(dlg).findAllByText("reautenticação necessária: confirme sua senha")).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("mover para análise pede a anotação; cancelado não envia", async () => {
    askReason.mockResolvedValueOnce(null).mockResolvedValueOnce("Pedi o comprovante ao seller");
    const sheet = await openFirst();
    fireEvent.click(within(sheet).getByRole("button", { name: "Mover para análise" }));
    await waitFor(() => expect(askReason).toHaveBeenCalledTimes(1));
    expect(calls("admin_set_dispute_review")).toHaveLength(0);
    fireEvent.click(within(sheet).getByRole("button", { name: "Mover para análise" }));
    await waitFor(() => expect(calls("admin_set_dispute_review")).toHaveLength(1));
    expect(calls("admin_set_dispute_review")[0]).toEqual({ _dispute_id: "d1", _note: "Pedi o comprovante ao seller" });
    expect(askReason).toHaveBeenCalledWith(expect.objectContaining({ minLength: 3 }));
  });

  it("disputa já decidida mostra a decisão e não oferece ação", async () => {
    handlers.get_admin_disputes_page = () => ({
      data: pageOf([dispute({ status: "resolved_buyer", fee_amount: 12.5, admin_notes: "Seller não respondeu no prazo.", resolved_at: "2026-11-24T12:00:00Z" })]), error: null,
    });
    wrap(<DisputesCenter initialType="medpix" />);
    fireEvent.click(await screen.findByRole("button", { name: /Abrir MED Pix de Marina Duarte/ }));
    const sheet = await screen.findByRole("dialog", { name: /de R\$/ });
    expect(within(sheet).getByText("24/11/2026 às 09:00")).toBeInTheDocument();
    expect(within(sheet).getByText(/R\$\s12,50/)).toBeInTheDocument();
    expect(within(sheet).getByText("Seller não respondeu no prazo.")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Registrar decisão" })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Mover para análise" })).not.toBeInTheDocument();
  });
});

/* ───────── abrir disputa ───────── */

describe("abrir disputa", () => {
  it("busca a venda (mínimo 3 letras), escolhe o tipo que combina e envia depois da senha", async () => {
    wrap(<DisputesCenter initialType="chargeback" />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getAllByRole("button", { name: /Abrir disputa/ })[0]);
    const dlg = await screen.findByRole("dialog", { name: "Abrir disputa" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    expect(within(dlg).getByText("Escolha a venda.")).toBeInTheDocument();
    const search = within(dlg).getByLabelText("Venda");
    fireEvent.change(search, { target: { value: "an" } });
    fireEvent.change(search, { target: { value: "ana" } });
    await waitFor(() => expect(calls("admin_search_sales_page")).toEqual([{ _query: "ana", _limit: 15 }]));
    const options = await within(dlg).findAllByRole("button", { name: /Ana|ana/ });
    const blocked = options.find((b) => /anapaula/.test(b.textContent ?? ""))!;
    expect(blocked).toBeDisabled();
    expect(within(blocked).getByText("Já existe uma disputa em aberto nesta venda.")).toBeInTheDocument();
    // sem nome, o e-mail não se repete na linha de baixo nem sobra vírgula (B9)
    const noName = options.find((b) => /ana\.souza/.test(b.textContent ?? ""))!;
    expect(noName.textContent).not.toMatch(/ana\.souza@exemplo\.com.*ana\.souza@exemplo\.com/);
    expect(noName.textContent).not.toMatch(/^,|, ,/);
    fireEvent.click(options.find((b) => /ana@exemplo/.test(b.textContent ?? ""))!);
    expect(within(dlg).getByRole("radio", { name: "MED Pix" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(dlg).getByRole("radio", { name: "Chargeback" }));
    expect(within(dlg).getByText(/Chargeback só vale para venda no cartão. Esta foi paga com Pix./)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Cliente contestou no banco" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    expect(calls("admin_open_dispute")).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole("radio", { name: "MED Pix" }));
    fireEvent.change(within(dlg).getByLabelText("Prazo de defesa do seller"), { target: { value: "5" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    await waitFor(() => expect(calls("admin_open_dispute")).toHaveLength(1));
    expect(calls("admin_open_dispute")[0]).toEqual({ _transaction_id: SALE_PIX.id, _type: "medpix", _reason: "Cliente contestou no banco", _deadline_days: 5, _external_ref: null });
    expect(confirmSpy.mock.calls[0][0]).toMatch(/Abrir MED Pix de R\$\s197,00 na venda 8f2a1c9e.*parte líquida/);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/MED Pix aberto/)));
  });

  it("busca sem resultado, erro e limite de resultados são ditos", async () => {
    handlers.admin_search_sales_page = (a) => (String(a._query).includes("zzz") ? { data: { items: [], has_more: false }, error: null }
      : String(a._query).includes("muitos") ? { data: { items: Array.from({ length: 3 }, (_, i) => ({ ...SALE_PIX, id: `x${i}` })), has_more: true }, error: null }
        : { data: null, error: { message: "Sem conexão. Tente novamente." } });
    wrap(<DisputesCenter />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getAllByRole("button", { name: /Abrir disputa/ })[0]);
    const dlg = await screen.findByRole("dialog", { name: "Abrir disputa" });
    expect(within(dlg).queryByText(/Só vendas pagas de verdade/)).not.toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "zzz" } });
    expect(await within(dlg).findByText(/Nenhuma venda encontrada para “zzz”/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "muitos" } });
    expect(await within(dlg).findByText(/Há mais vendas com essa busca/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "carlos" } });
    expect(await within(dlg).findByText(/Sem conexão/)).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  async function fillOpen() {
    const dlg = await screen.findByRole("dialog", { name: "Abrir disputa" });
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "ana" } });
    const options = await within(dlg).findAllByRole("button", { name: /Ana|ana/ });
    fireEvent.click(options.find((b) => /ana@exemplo/.test(b.textContent ?? ""))!);
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Cliente contestou no banco" } });
    return dlg;
  }

  it("referência do banco vai para o servidor; repetida, mostra a mensagem dele", async () => {
    handlers.admin_open_dispute = () => ({ data: null, error: { message: "essa referência já está em outra disputa" } });
    wrap(<DisputesCenter />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getAllByRole("button", { name: /Abrir disputa/ })[0]);
    const dlg = await fillOpen();
    fireEvent.change(within(dlg).getByLabelText("Referência do banco"), { target: { value: "ab" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    expect(within(dlg).getByText("A referência do banco precisa de pelo menos 3 caracteres.")).toBeInTheDocument();
    expect(calls("admin_open_dispute")).toHaveLength(0);
    fireEvent.change(within(dlg).getByLabelText("Referência do banco"), { target: { value: "  MED-2026-0042  " } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    await waitFor(() => expect(calls("admin_open_dispute")).toEqual([{ _transaction_id: SALE_PIX.id, _type: "medpix", _reason: "Cliente contestou no banco", _deadline_days: 7, _external_ref: "MED-2026-0042" }]));
    expect(await within(dlg).findByText("essa referência já está em outra disputa")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("venda com reembolso pendente: a busca já trava e o erro do servidor leva a Reembolsos a confirmar", async () => {
    const onNavigate = vi.fn();
    handlers.admin_search_sales_page = () => ({ data: { items: [{ ...SALE_PIX, id: "p1", customer_email: "pend@exemplo.com", pending_refund: true }, SALE_PIX], has_more: false }, error: null });
    handlers.admin_open_dispute = () => ({ data: null, error: { message: "decida antes o reembolso pendente desta venda em Pendentes de aprovação" } });
    wrap(<DisputesCenter onNavigate={onNavigate} />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getAllByRole("button", { name: /Abrir disputa/ })[0]);
    const dlg = await screen.findByRole("dialog", { name: "Abrir disputa" });
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "ana" } });
    const options = await within(dlg).findAllByRole("button", { name: /exemplo/ });
    const pend = options.find((b) => /pend@/.test(b.textContent ?? ""))!;
    expect(pend).toBeDisabled();
    expect(within(pend).getByText(/reembolso aguardando confirmação/)).toBeInTheDocument();
    // a outra venda passa na tela, mas o servidor recusa (outra pessoa pediu o reembolso no meio)
    fireEvent.click(options.find((b) => /ana@exemplo/.test(b.textContent ?? ""))!);
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Cliente contestou no banco" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    expect(await within(dlg).findByText(/Decida antes o reembolso pendente desta venda em Reembolsos a confirmar/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir Reembolsos a confirmar" }));
    expect(onNavigate).toHaveBeenCalledWith("refund-approvals");
  });

  it("a confirmação diz quanto fica congelado quando a busca traz o líquido", async () => {
    handlers.admin_search_sales_page = () => ({ data: { items: [{ ...SALE_PIX, net_amount: 183.21, fee_amount: 13.79, payable: true }], has_more: false }, error: null });
    wrap(<DisputesCenter />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getAllByRole("button", { name: /Abrir disputa/ })[0]);
    const dlg = await fillOpen();
    fireEvent.click(within(dlg).getByRole("button", { name: "Abrir e congelar" }));
    await waitFor(() => expect(calls("admin_open_dispute")).toHaveLength(1));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/Ficam congelados R\$\s183,21 do saldo do seller/);
  });
});

/* ───────── reembolso ───────── */

describe("reembolsar venda", () => {
  it("sugere o que resta, só diz total/parcial com valor válido e envia depois da senha", async () => {
    handlers.admin_refund_transaction = () => ({ data: { partial: true, request_id: "rq1" }, error: null });
    wrap(<DisputesCenter initialType="refund" />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("button", { name: /Reembolsar venda/ }));
    const dlg = await screen.findByRole("dialog", { name: "Reembolsar venda" });
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "ana" } });
    const options = await within(dlg).findAllByRole("button", { name: /ana/i });
    const disputed = options.find((b) => /anapaula/.test(b.textContent ?? ""))!;
    expect(disputed).toBeDisabled();
    fireEvent.click(options.find((b) => /ana\.souza/.test(b.textContent ?? ""))!);
    expect(within(dlg).getByLabelText("Valor a reembolsar")).toHaveValue("57,00");
    expect(within(dlg).getByText(/Reembolso total/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Valor a reembolsar"), { target: { value: "" } });
    expect(within(dlg).queryByText(/Reembolso total/)).not.toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Valor a reembolsar"), { target: { value: "6000" } });
    expect(within(dlg).queryByText(/Reembolso total|Reembolso parcial/)).not.toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Produto fora do ar" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Reembolsar" }));
    expect(await within(dlg).findByText("O valor passa do que ainda pode ser reembolsado.", { selector: "p[role=alert]" })).toBeInTheDocument();
    expect(calls("admin_refund_transaction")).toHaveLength(0);
    fireEvent.change(within(dlg).getByLabelText("Valor a reembolsar"), { target: { value: "2000" } });
    expect(within(dlg).getByText(/Reembolso parcial/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Reembolsar" }));
    await waitFor(() => expect(calls("admin_refund_transaction")).toHaveLength(1));
    expect(calls("admin_refund_transaction")[0]).toEqual({ _transaction_id: SALE_CARD.id, _amount: 20, _reason: "Produto fora do ar" });
    expect(confirmSpy.mock.calls[0][0]).toMatch(/Reembolsar R\$\s20,00 da venda 3b7d44aa/);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Reembolso parcial registrado.", expect.objectContaining({ description: expect.stringMatching(/Reembolsos a confirmar/) })));
  });

  it("o toast leva para Reembolsos a confirmar", async () => {
    const onNavigate = vi.fn();
    handlers.admin_refund_transaction = () => ({ data: { partial: false }, error: null });
    wrap(<DisputesCenter initialType="refund" onNavigate={onNavigate} />);
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("button", { name: /Reembolsar venda/ }));
    const dlg = await screen.findByRole("dialog", { name: "Reembolsar venda" });
    fireEvent.change(within(dlg).getByLabelText("Venda"), { target: { value: "ana" } });
    const options = await within(dlg).findAllByRole("button", { name: /Ana/ });
    fireEvent.click(options.find((b) => /ana@exemplo/.test(b.textContent ?? ""))!);
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Pedido do cliente" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Reembolsar" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [msg, opts] = vi.mocked(toast.success).mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(msg).toBe("Reembolso total registrado.");
    opts.action.onClick();
    expect(onNavigate).toHaveBeenCalledWith("refund-approvals");
    expect(calls("admin_refund_transaction")[0]._amount).toBe(197);
  });
});
