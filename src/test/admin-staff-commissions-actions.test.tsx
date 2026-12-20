import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Ficha de comissão: pagar pedido (saldo relido no servidor antes de confirmar), registrar pagamento feito por fora
 * (sai já pago, uma senha só), recusar pedido com motivo e exceções por seller só da carteira.
 */
vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/auditLog", () => ({ logAdminAction: vi.fn() }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, run: () => Promise<void> | void) => { confirmSpy(d); void run(); }, dialog: null }),
}));
const askReason = vi.fn();
const askConfirm = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({ useReason: () => ({ ask: askReason, dialog: null }), useConfirm: () => ({ ask: askConfirm, dialog: null }) }));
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
  db.reset(); confirmSpy.mockReset(); askReason.mockReset(); askConfirm.mockReset();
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

  it("'Marcar pago' só troca pedido ainda pendente e clique duplo grava uma vez", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 300, method: "Pix", notes: null, status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    const sheet = await openSheet();
    db.hold = true;
    const mark = within(sheet).getByRole("button", { name: "Marcar pago" });
    fireEvent.click(mark); fireEvent.click(mark);
    await waitFor(() => expect(payoutWrites()).toHaveLength(1));
    expect(payoutWrites()[0]).toMatchObject({ op: "update", payload: { status: "paid" }, filters: ["id=p1", "status=pending"] });
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/cai de R\$\s1\.000,00 para R\$\s700,00/));
    db.release();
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

    fireEvent.change(amount, { target: { value: "80,50" } }); submit();
    await waitFor(() => expect(payoutWrites()).toHaveLength(2));
    expect(payoutWrites()[0]).toMatchObject({ op: "insert", payload: { staff_user_id: STAFF, amount: 80.5, method: "Pix", status: "pending" } });
    expect(payoutWrites()[1]).toMatchObject({ op: "update", payload: { status: "paid" } });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  });

  it("recusar pedido pede motivo e guarda junto da observação do gerente", async () => {
    db.tables.staff_commission_payouts = [{ id: "p1", staff_user_id: STAFF, amount: 50, method: "Pix", notes: "Chave de sempre", status: "pending", created_at: "2026-12-16T00:00:00Z", processed_at: null }];
    askReason.mockResolvedValue("Valor já pago em dinheiro");
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar" }));
    await waitFor(() => expect(payoutWrites()).toHaveLength(1));
    expect(payoutWrites()[0]).toMatchObject({ op: "update", payload: { status: "rejected", notes: "Chave de sempre\nRecusado: Valor já pago em dinheiro" }, filters: ["id=p1", "status=pending"] });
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

    fireEvent.change(pct, { target: { value: "7,5" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Adicionar" }));
    await waitFor(() => expect(db.writesTo("staff_commission_overrides")[0]).toMatchObject({ op: "insert", payload: { staff_user_id: STAFF, seller_user_id: SELLER, pct: 7.5 } }));

    askConfirm.mockResolvedValue(false);
    fireEvent.click(await within(sheet).findByRole("button", { name: "Tirar a exceção de Loja do Beto" }));
    await waitFor(() => expect(askConfirm).toHaveBeenCalled());
    expect(db.writesTo("staff_commission_overrides").filter((w) => w.op === "delete")).toHaveLength(0);
  });
});
