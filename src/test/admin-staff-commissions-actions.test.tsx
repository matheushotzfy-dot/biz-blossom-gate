import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Ficha de comissão: pagar pedido (saldo relido no servidor antes de confirmar), registrar pagamento feito por fora
 * (sai já pago, uma senha só), recusar pedido com motivo e exceções por seller só da carteira. Desde a fase 2
 * (2026-12-20) tudo passa por função do servidor com senha recente: nenhuma escrita direta nas tabelas de comissão.
 */
vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/auditLog", () => ({ logAdminAction: vi.fn() }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, run: () => Promise<void> | void) => { confirmSpy(d); void run(); }, dialog: null }),
}));
const askReason = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({ useReason: () => ({ ask: askReason, dialog: null }), useConfirm: () => ({ ask: vi.fn(), dialog: null }) }));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select aria-label="Seller da exceção" value={value} onChange={(e) => onValueChange(e.target.value)}><option value="">Escolher</option>{children}</select>
  ),
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));

import { toast } from "sonner";
import { db } from "./staff-db-mock";
import AdminStaffCommissionsTab from "@/pages/admin/tabs/AdminStaffCommissionsTab";

const STAFF = "11111111-1111-4111-8111-111111111111";
const SELLER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const profiles = [{ user_id: SELLER, full_name: "Loja do Beto", email: "beto@exemplo.com" }, { user_id: OTHER, full_name: "Fora da Carteira", email: "fora@exemplo.com" }] as never;

beforeEach(() => {
  db.reset(); confirmSpy.mockReset(); askReason.mockReset();
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  db.tables = {
    user_roles: [{ user_id: STAFF, role: "manager" }],
    profiles: [{ user_id: STAFF, full_name: "Ana Gerente", email: "ana@exemplo.com" }],
    staff_commission_config: [{ user_id: STAFF, base_pct: 3 }],
    staff_commissions_ledger: [{ id: "l1", staff_user_id: STAFF, type: "accrual", amount: 1000, base_amount: 33333, pct: 3, balance_after: 1000, created_at: "2026-12-15T00:00:00Z" }],
    staff_commission_overrides: [],
    staff_commission_payouts: [],
    manager_seller_assignments: [{ id: "a1", manager_user_id: STAFF, seller_user_id: SELLER, started_at: "2026-11-01T00:00:00Z", ended_at: null }],
    manager_settings: [],
  };
});

async function openSheet() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminStaffCommissionsTab profiles={profiles} /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Abrir a comissão de Ana Gerente" }));
  const sheet = await screen.findByRole("dialog");
  await within(sheet).findByText("Extrato");
  return sheet;
}
const payoutWrites = () => db.writesTo("staff_commission_payouts");
const rpcCalls = (name: string) => db.rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

describe("Ficha de comissão", () => {
  it("'Marcar pago' relê o saldo e não deixa pagar o que o saldo não cobre mais", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 900, method: "Pix", notes: null, status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    const sheet = await openSheet();
    // depois que a tela carregou, um estorno derrubou o saldo para R$ 50
    db.tables.staff_commissions_ledger.push({ id: "l2", staff_user_id: STAFF, type: "clawback_refund", amount: -950, created_at: "2026-12-17T00:00:00Z" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Marcar pago" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/não cobre este pedido/)));
    expect(payoutWrites()).toHaveLength(0);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("'Marcar pago' decide pelo servidor e clique duplo chama uma vez", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 300, method: "Pix", notes: null, status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    let finish: () => void = () => {};
    db.rpc.mockImplementation(async (name: string) => {
      if (name === "admin_decide_commission_payout") await new Promise<void>((r) => { finish = r; });
      return { data: null, error: null };
    });
    const sheet = await openSheet();
    const mark = within(sheet).getByRole("button", { name: "Marcar pago" });
    fireEvent.click(mark); fireEvent.click(mark);
    await waitFor(() => expect(rpcCalls("admin_decide_commission_payout")).toHaveLength(1));
    expect(rpcCalls("admin_decide_commission_payout")[0]).toEqual({ _id: "p1", _outcome: "paid", _note: null });
    expect(payoutWrites()).toHaveLength(0);
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/cai de R\$\s1\.000,00 para R\$\s700,00/));
    finish();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Pagamento marcado como pago."));
  });

  it("'Marcar pago': recusa do servidor (saldo) aparece em português", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 300, method: "Pix", notes: null, status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    db.rpc.mockImplementation(async (name: string) => (name === "admin_decide_commission_payout" ? { data: null, error: { message: "insufficient_commission_balance" } } : { data: null, error: null }));
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("button", { name: "Marcar pago" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O valor passa do saldo da comissão."));
  });

  it("registrar pagamento: valor em reais, confere o saldo livre e sai já pago com uma senha só", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 900, method: "Pix", notes: null, status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("button", { name: "Registrar pagamento" }));
    const dialog = (await screen.findAllByRole("dialog")).find((d) => within(d).queryByLabelText("Valor (R$)"))!;
    const amount = within(dialog).getByLabelText("Valor (R$)");
    const submit = () => fireEvent.click(within(dialog).getByRole("button", { name: "Registrar pagamento" }));

    for (const bad of ["", "0", "10,999", "1.500", "abc"]) {
      fireEvent.change(amount, { target: { value: bad } }); submit();
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(/valor em reais/);
    }
    fireEvent.change(amount, { target: { value: "150" } }); submit();
    expect(await within(dialog).findByText(/Só R\$\s100,00 estão livres/)).toBeInTheDocument();
    expect(payoutWrites()).toHaveLength(0);

    db.rpc.mockImplementation(async (name: string) => (name === "admin_create_commission_payout" ? { data: { id: "p-new", status: "pending" }, error: null } : { data: null, error: null }));
    fireEvent.change(amount, { target: { value: "80,50" } }); submit();
    await waitFor(() => expect(rpcCalls("admin_decide_commission_payout")).toHaveLength(1));
    expect(rpcCalls("admin_create_commission_payout")).toEqual([{ _staff: STAFF, _amount: 80.5, _method: "Pix", _notes: null }]);
    expect(rpcCalls("admin_decide_commission_payout")[0]).toEqual({ _id: "p-new", _outcome: "paid", _note: null });
    expect(payoutWrites()).toHaveLength(0);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  });

  it("recusar pedido pede motivo e senha e manda o motivo ao servidor (que junta à observação do gerente)", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 50, method: "Pix", notes: "Chave de sempre", status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    askReason.mockResolvedValue("Valor já pago em dinheiro");
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar" }));
    await waitFor(() => expect(rpcCalls("admin_decide_commission_payout")).toEqual([{ _id: "p1", _outcome: "rejected", _note: "Valor já pago em dinheiro" }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("Recusar o pedido de R$"));
    expect(payoutWrites()).toHaveLength(0);
  });

  it("pedido já decidido por outra pessoa avisa e relê", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 50, method: "Pix", notes: null, status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    askReason.mockResolvedValue("Valor já pago em dinheiro");
    db.rpc.mockImplementation(async (name: string) => (name === "admin_decide_commission_payout" ? { data: null, error: { message: "este pagamento já foi decidido" } } : { data: null, error: null }));
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Esse pedido já foi decidido. A lista foi atualizada."));
  });

  it("exceção por seller: só sellers da carteira, até 50%, e tirar pede confirmação", async () => {
    const sheet = await openSheet();
    const select = await within(sheet).findByLabelText("Seller da exceção");
    expect(within(select).queryByRole("option", { name: "Fora da Carteira" })).toBeNull();
    fireEvent.change(select, { target: { value: SELLER } });
    const pct = within(sheet).getByLabelText("Comissão");
    fireEvent.change(pct, { target: { value: "60" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Adicionar" }));
    expect(await within(sheet).findByText(/de 0 a 50%/)).toBeInTheDocument();
    expect(db.writesTo("staff_commission_overrides")).toHaveLength(0);

    askReason.mockResolvedValueOnce("Seller grande da carteira");
    fireEvent.change(pct, { target: { value: "7,5" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Adicionar" }));
    await waitFor(() => expect(rpcCalls("admin_set_commission_override")).toEqual([{ _staff: STAFF, _seller: SELLER, _pct: 7.5, _reason: "Seller grande da carteira" }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("7,5% de comissão a Ana Gerente nas vendas de Loja do Beto"));
    expect(db.writesTo("staff_commission_overrides")).toHaveLength(0);
  });

  it("tirar exceção: sem motivo nada acontece; com motivo e senha chama o servidor", async () => {
    db.tables.staff_commission_overrides = [{ id: "ov1", staff_user_id: STAFF, seller_user_id: SELLER, pct: 6 }];
    const sheet = await openSheet();
    askReason.mockResolvedValueOnce(null);
    fireEvent.click(await within(sheet).findByRole("button", { name: "Tirar a exceção de Loja do Beto" }));
    await waitFor(() => expect(askReason).toHaveBeenCalledTimes(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(rpcCalls("admin_remove_commission_override")).toHaveLength(0);
    askReason.mockResolvedValueOnce("Seller saiu do acordo");
    fireEvent.click(within(sheet).getByRole("button", { name: "Tirar a exceção de Loja do Beto" }));
    await waitFor(() => expect(rpcCalls("admin_remove_commission_override")).toEqual([{ _id: "ov1", _reason: "Seller saiu do acordo" }]));
    expect(db.writesTo("staff_commission_overrides")).toHaveLength(0);
  });
});
