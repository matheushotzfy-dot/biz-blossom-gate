import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({ useSensitiveConfirm: () => ({ confirm: vi.fn(), dialog: null }) }));

import { db } from "./staff-db-mock";
import AdminStaffCommissionsTab from "@/pages/admin/tabs/AdminStaffCommissionsTab";

const STAFF = "11111111-1111-4111-8111-111111111111";
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminStaffCommissionsTab profiles={[]} /></QueryClientProvider>);

beforeEach(() => {
  db.reset();
  // 1500 lançamentos de R$ 1,00 + um pagamento de R$ 100: passa do corte de 1000 linhas do servidor.
  // O `balance_after` está errado de propósito: o saldo é a soma dos lançamentos (mesmo critério do servidor desde 14/12).
  const ledger = Array.from({ length: 1500 }, (_, i) => ({ id: `l${String(i).padStart(5, "0")}`, staff_user_id: STAFF, type: "accrual", amount: 1, balance_after: 1, created_at: new Date(2026, 0, 1, 0, 0, i).toISOString() }));
  ledger.push({ id: "l99999", staff_user_id: STAFF, type: "payout", amount: -100, balance_after: 7, created_at: new Date(2026, 5, 1).toISOString() });
  db.tables = {
    user_roles: [{ user_id: STAFF, role: "manager" }],
    profiles: [{ user_id: STAFF, full_name: "Ana Gerente", email: "ana@exemplo.com" }],
    staff_commission_config: [{ user_id: STAFF, base_pct: 3 }],
    staff_commissions_ledger: ledger,
    staff_commission_payouts: [{ id: "p1", staff_user_id: STAFF, status: "pending", amount: 40, processed_at: null }],
  };
});

describe("Comissões", () => {
  it("soma todo o histórico e o saldo é a soma dos lançamentos", async () => {
    wrap();
    expect((await screen.findAllByText(/1\.500,00/)).length).toBeGreaterThan(0); // gerado
    expect(screen.getAllByText(/1\.400,00/).length).toBeGreaterThan(0); // a pagar
    expect(screen.queryByText(/R\$\s7,00/)).toBeNull();
  });

  it("pedido de pagamento do gerente aparece na lista e tem visão própria", async () => {
    wrap();
    expect((await screen.findAllByText(/Pediu R\$\s40,00/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: "Pediram pagamento 1" }));
    expect(screen.getAllByText("Ana Gerente").length).toBeGreaterThan(0);
  });

  it("falha ao consultar o extrato não mostra R$ 0,00: mostra erro e tenta de novo", async () => {
    db.fail.set("staff_commissions_ledger", "boom");
    wrap();
    expect(await screen.findByText("Não foi possível carregar as comissões.")).toBeInTheDocument();
    expect(screen.queryByText("Ana Gerente")).toBeNull();
    db.fail.clear();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect((await screen.findAllByText("Ana Gerente")).length).toBeGreaterThan(0);
  });
});
