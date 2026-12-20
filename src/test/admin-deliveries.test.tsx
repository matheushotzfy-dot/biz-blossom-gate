import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const state = { courses: { data: [] } as Res };
function plain(result: () => Res) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "in", "eq"]) b[m] = () => b;
  b.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return b;
}
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => plain(() => state.courses) } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog" aria-label="Ficha do seller">seller {userId}</div> : null) }));
vi.mock("@/features/admin-deliveries/SaleSheet", () => ({ SaleSheet: ({ id }: { id: string | null }) => (id ? <div role="dialog" aria-label="Ficha da venda">venda {id}</div> : null) }));

import { toast } from "sonner";
import AdminCheckoutDeliveriesTab from "@/pages/admin/tabs/AdminCheckoutDeliveriesTab";
import { canRetry, deliveryState, parseDeliveriesPage, retryError, retryOutcome } from "@/features/admin-deliveries/deliveriesModel";

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const del = (id: string, over: Record<string, unknown> = {}) => ({
  id, transaction_id: `tx-${id}`, product_id: "p1", seller_user_id: "s1", buyer_user_id: null, customer_email: `${id}@exemplo.com`, status: "pending", attempt_count: 1,
  last_error: "Aguardando conta do comprador com e-mail confirmado", delivered_at: null, last_attempt_at: ago(1), created_at: ago(5), product_name: "Método Escala 10x",
  seller_name: "Marina Duarte", seller_email: "marina@exemplo.com", tx_amount: 197, tx_status: "approved", ...over,
});
const summary = { total: 30, pending: 4, failed: 2, delivered: 22, revoked: 2, oldest_open: ago(72) };
const pageOf = (items: unknown[], total = items.length) => ({ items, total, summary });

describe("deliveriesModel", () => {
  it("só reprocessa o que está em aberto e com pagamento confirmado", () => {
    expect(canRetry({ status: "pending", tx_status: "approved" })).toBe(true);
    expect(canRetry({ status: "failed", tx_status: "completed" })).toBe(true);
    expect(canRetry({ status: "delivered", tx_status: "approved" })).toBe(false);
    expect(canRetry({ status: "revoked", tx_status: "approved" })).toBe(false);
    expect(canRetry({ status: "pending", tx_status: "refunded" })).toBe(false);
    expect(canRetry({ status: "pending", tx_status: null })).toBe(false);
  });
  it("entregue com venda desfeita depois não diz mais 'acesso liberado'", () => {
    const s = deliveryState({ status: "delivered", last_error: null, tx_status: "refunded" });
    expect(s.key).toBe("undone");
    expect(s.why).not.toContain("Acesso liberado");
    expect(deliveryState({ status: "delivered", last_error: null, tx_status: "chargeback" }).key).toBe("undone");
    expect(deliveryState({ status: "delivered", last_error: null, tx_status: "approved" }).why).toBe("Acesso liberado ao comprador.");
  });
  it("produto sem curso não é falha da equipe; espera do comprador não manda reprocessar", () => {
    const noCourse = deliveryState({ status: "failed", last_error: "Produto sem curso vinculado", tx_status: "approved" });
    expect(noCourse.key).toBe("no_course"); expect(noCourse.tone).not.toBe("bad"); expect(noCourse.rowRetry).toBe(false);
    const waiting = deliveryState({ status: "pending", last_error: "Aguardando conta do comprador com e-mail confirmado", tx_status: "approved" });
    expect(waiting.why).toContain("sai sozinho"); expect(waiting.why).not.toContain("reprocesse"); expect(waiting.rowRetry).toBe(false);
    const failed = deliveryState({ status: "failed", last_error: "erro qualquer", tx_status: "approved" });
    expect(failed.key).toBe("failed"); expect(failed.rowRetry).toBe(true);
    expect(deliveryState({ status: "pending", last_error: null, tx_status: "refunded" }).key).toBe("unpaid");
  });
  it("resultado do reprocessamento não diz 'sucesso' quando continua pendente ou falho", () => {
    expect(retryOutcome({ status: "delivered" }, "a@b.com")).toEqual({ kind: "success", message: "Acesso liberado para a@b.com." });
    expect(retryOutcome({ status: "pending" }, "a@b.com").kind).toBe("warning");
    expect(retryOutcome({ status: "failed", reason: "course_not_linked" }, "a@b.com").message).toContain("curso");
    expect(retryOutcome(null, "a@b.com").kind).toBe("warning");
  });
  it("erros em inglês da função de entrega viram português", () => {
    expect(retryError({ message: "payment is not confirmed" })).toBe("A venda não está paga, então não há o que entregar.");
    expect(retryError({ message: "transaction product or seller is missing" })).toContain("não tem produto");
    expect(retryError({ message: "customer email is invalid" })).toContain("e-mail do comprador");
  });
  it("página inesperada vira erro", () => { expect(() => parseDeliveriesPage(null)).toThrow(); });
});

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AdminCheckoutDeliveriesTab /></QueryClientProvider>);
}
const lastList = () => [...rpc.mock.calls].reverse().find((c) => c[0] === "get_admin_checkout_deliveries_page")?.[1] as Record<string, unknown>;
const table = () => screen.getByRole("table");

beforeEach(() => {
  rpc.mockReset(); confirmSpy.mockClear(); state.courses = { data: [] };
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear(); vi.mocked(toast.warning).mockClear();
  rpc.mockImplementation(async (name: string) => (name === "get_admin_checkout_deliveries_page"
    ? { data: pageOf([
      del("a", { status: "failed", last_error: "Produto sem curso vinculado" }), del("e", { status: "failed", last_error: "falha interna" }), del("b"),
      del("c", { status: "delivered", last_error: null, delivered_at: ago(2), tx_status: "refunded" }), del("d", { tx_status: "refunded" }),
    ], 30), error: null }
    : { data: { status: "delivered" }, error: null }));
});

describe("AdminCheckoutDeliveriesTab", () => {
  it("título do menu, contagens do banco e etiqueta sem alarme vermelho", async () => {
    renderTab();
    await screen.findByRole("table");
    expect(screen.getByRole("heading", { level: 1, name: "Entregas" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Falhas 2" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Entregues 22" })).toBeTruthy();
    expect(screen.getByText("2 falhas")).toBeTruthy();
    expect(within(table()).getAllByText("Sem curso").length).toBeGreaterThan(0);
    expect(within(table()).getAllByText("Venda desfeita").length).toBeGreaterThan(0);
    expect(within(table()).getAllByText("Sem pagamento").length).toBeGreaterThan(0);
  });

  it("busca e aba vão para o banco", async () => {
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("tab", { name: "Falhas 2" }));
    await waitFor(() => expect(lastList()._status).toBe("failed"));
    fireEvent.change(screen.getByLabelText("Buscar entrega"), { target: { value: "  cliente@x.com " } });
    await waitFor(() => expect(lastList()._search).toBe("cliente@x.com"));
    expect(lastList()._page).toBe(1);
  });

  it("'Reprocessar' escrito só na linha que falhou de verdade", async () => {
    renderTab();
    await screen.findByRole("table");
    expect(within(table()).getByRole("button", { name: "Reprocessar entrega para e@exemplo.com" })).toBeTruthy();
    for (const id of ["a", "b", "c", "d"]) expect(within(table()).queryByRole("button", { name: `Reprocessar entrega para ${id}@exemplo.com` })).toBeNull();
  });

  it("reprocessar pede a senha, chama o banco e avisa que liberou", async () => {
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(within(table()).getByRole("button", { name: "Reprocessar entrega para e@exemplo.com" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_retry_checkout_delivery", { _delivery_id: "e" }));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Acesso liberado para e@exemplo.com."));
  });

  it("ficha da espera do comprador oferece reprocessar no pé e abre a venda", async () => {
    state.courses = { data: [{ id: "k1", title: "Curso Escala", is_published: true }] };
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Abrir entrega de Método Escala 10x para b@exemplo.com" }));
    const sheet = await screen.findByRole("dialog", { name: "Método Escala 10x" });
    expect(within(sheet).getByText(/O acesso sai sozinho/)).toBeTruthy();
    expect(await within(sheet).findByText("Curso Escala")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Reprocessar entrega" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_retry_checkout_delivery", { _delivery_id: "b" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Abrir a venda" }));
    expect(await screen.findByRole("dialog", { name: "Ficha da venda" })).toBeTruthy();
  });

  it("continua aguardando: avisa com alerta, sem fingir sucesso", async () => {
    rpc.mockImplementation(async (name: string) => (name === "get_admin_checkout_deliveries_page" ? { data: pageOf([del("e", { status: "failed", last_error: "x" })]), error: null } : { data: { status: "pending" }, error: null }));
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(within(table()).getByRole("button", { name: "Reprocessar entrega para e@exemplo.com" }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("falha do banco no reprocessamento vira erro em português", async () => {
    rpc.mockImplementation(async (name: string) => (name === "get_admin_checkout_deliveries_page" ? { data: pageOf([del("e", { status: "failed", last_error: "x" })]), error: null } : { data: null, error: { message: "payment is not confirmed" } }));
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(within(table()).getByRole("button", { name: "Reprocessar entrega para e@exemplo.com" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(vi.mocked(toast.error).mock.calls[0][1]).toEqual({ description: "A venda não está paga, então não há o que entregar." });
  });

  it("erro ao listar não vira 'nenhuma entrega': mostra o erro e tenta de novo", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    renderTab();
    expect(await screen.findByText("Não foi possível carregar as entregas.")).toBeTruthy();
    expect(screen.queryByText("Nenhuma entrega aqui")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByRole("table");
  });

  it("vazio com filtro oferece limpar; vazio sem filtro explica", async () => {
    rpc.mockResolvedValue({ data: pageOf([], 0), error: null });
    renderTab();
    expect(await screen.findByText(/Quando uma compra de produto com curso for paga/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Revogadas/ }));
    expect(await screen.findByText("Nenhuma entrega bate com esses filtros.")).toBeTruthy();
  });
});
