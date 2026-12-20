import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/auditLog", () => ({ logAdminAction: vi.fn() }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, run: () => Promise<void> | void) => { confirmSpy(d); void run(); }, dialog: null }),
}));

import { toast } from "sonner";
import { db } from "./staff-db-mock";
import StaffManagementTab from "@/pages/admin/tabs/StaffManagementTab";

const ANA = "11111111-1111-4111-8111-111111111111";
const BETO = "22222222-2222-4222-8222-222222222222";
const SOCIO = "33333333-3333-4333-8333-333333333333";

const wrap = (role: "employee" | "manager") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><StaffManagementTab profiles={[]} role={role} /></QueryClientProvider>);
};
const openMenu = async (label: string) => {
  for (let i = 0; i < 4 && !screen.queryByRole("menu"); i += 1) {
    await act(async () => { fireEvent.keyDown(screen.getAllByRole("button", { name: label })[0], { key: "Enter" }); });
    if (!screen.queryByRole("menu")) await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  }
};

beforeEach(() => {
  db.reset(); confirmSpy.mockReset(); vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  db.tables = {
    user_roles: [{ user_id: ANA, role: "manager" }, { user_id: BETO, role: "employee" }, { user_id: SOCIO, role: "partner" }],
    // a lista de perfis da casca vem vazia: nome, e-mail e "congelada" saem da própria consulta
    profiles: [
      { user_id: ANA, full_name: "Ana Gerente", email: "ana@exemplo.com", frozen: false, created_at: "2026-10-01T10:00:00Z" },
      { user_id: BETO, full_name: "Beto Staff", email: "beto@exemplo.com", frozen: false, created_at: "2026-10-01T10:00:00Z" },
      { user_id: SOCIO, full_name: "Sara Sócia", email: "sara@exemplo.com", frozen: false, created_at: "2026-11-01T10:00:00Z" },
    ],
    staff_commission_config: [{ user_id: ANA, base_pct: 4 }],
    // permissão antiga sem efeito não conta no "N de 11"
    staff_permissions: [{ user_id: ANA, permission_key: "view_sellers" }, { user_id: ANA, permission_key: "view_financial" }],
    // a linha do banco traz texto junto dos três pisos: antes isso travava o "Salvar permissões"
    staff_fee_limits: [{ user_id: ANA, min_transaction_percentage: 2.5, min_transaction_fixed: 1, min_withdrawal_fee: 3, updated_by: "adm", created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-02T10:00:00Z" }],
    manager_seller_assignments: [{ id: "a1", manager_user_id: ANA, seller_user_id: "s1", started_at: "2026-11-01T10:00:00Z", ended_at: null }],
    manager_settings: [],
    staff_audit_log: [],
  };
});

describe("Funcionários e Gerentes", () => {
  it("lista com nome lido na própria carga e conta só as permissões que existem", async () => {
    wrap("manager");
    expect(await screen.findByText("Ana Gerente")).toBeInTheDocument();
    expect(screen.getByText("1 de 11")).toBeInTheDocument();
    expect(screen.getAllByText("4%").length).toBeGreaterThan(0);
    expect(screen.queryByText("Beto Staff")).toBeNull();
  });

  it("falha ao consultar a equipe mostra erro (nunca 'nenhuma conta') e tenta de novo", async () => {
    db.fail.set("user_roles", "boom");
    wrap("employee");
    expect(await screen.findByText("Não foi possível carregar a equipe.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma conta ainda")).toBeNull();
    db.fail.clear();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Beto Staff")).toBeInTheDocument();
  });

  it("conta com pisos gravados salva permissões (bug do 'Revise os limites'), com senha e o resumo do que muda", async () => {
    wrap("manager");
    fireEvent.click(await screen.findByRole("button", { name: "Abrir a conta de Ana Gerente" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/1 permissão antiga sem efeito/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("switch", { name: "Ver as vendas da carteira" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith("admin_configure_staff", {
      _user_id: ANA, _permissions: ["view_sellers", "view_transactions"], _percentage: 2.5, _fixed: 1, _withdrawal: 3, _commission: 4,
    }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("1 permissão ligada"));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("comissão: acima de 50% avisa no campo e não chama o banco; o resumo diz de quanto para quanto", async () => {
    wrap("manager");
    fireEvent.click(await screen.findByRole("button", { name: "Abrir a conta de Ana Gerente" }));
    const sheet = await screen.findByRole("dialog");
    const field = within(sheet).getByLabelText("Comissão (% da taxa de cada venda)");
    fireEvent.change(field, { target: { value: "60" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Salvar alterações" }));
    expect(await within(sheet).findByText(/A comissão vai de 0 a 50%/)).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith("admin_configure_staff", expect.anything());

    fireEvent.change(field, { target: { value: "5,5" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Salvar alterações" }));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith("admin_configure_staff", expect.objectContaining({ _commission: 5.5 })));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("Comissão de 4% para 5,5%"));
  });

  it("congelar pede a senha, chama a função e a linha passa a dizer 'Congelada'", async () => {
    db.invoke.mockImplementation(async (_n: string, opts?: unknown) => {
      const body = (opts as { body: { action: string; target_user_id: string } }).body;
      const p = db.tables.profiles.find((x) => x.user_id === body.target_user_id);
      if (p) p.frozen = body.action === "freeze";
      return { data: { success: true }, error: null };
    });
    wrap("employee");
    await screen.findByText("Beto Staff");
    await openMenu("Mais ações de Beto Staff");
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Congelar acesso" })); });
    await waitFor(() => expect(db.invoke).toHaveBeenCalledWith("admin-manage-staff", { body: { action: "freeze", target_user_id: BETO } }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("Congelar o acesso de Beto Staff"));
    expect(await screen.findAllByText("Congelada")).not.toHaveLength(0);
  });

  it("sócios aparecem na visão própria da tela Funcionários", async () => {
    wrap("employee");
    fireEvent.click(await screen.findByRole("tab", { name: /Sócios/ }));
    expect(await screen.findByText("Sara Sócia")).toBeInTheDocument();
  });

  it("histórico com erro tem 'Tentar de novo' em vez de 'nenhuma ação'", async () => {
    db.fail.set("staff_audit_log", "boom");
    wrap("employee");
    fireEvent.click(await screen.findByRole("button", { name: "Abrir a conta de Beto Staff" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("Não foi possível carregar o histórico desta conta.")).toBeInTheDocument();
    expect(within(sheet).queryByText("Nenhuma ação registrada")).toBeNull();
    db.fail.clear();
    fireEvent.click(within(sheet).getByRole("button", { name: "Tentar de novo" }));
    expect(await within(sheet).findByText("Nenhuma ação registrada")).toBeInTheDocument();
  });
});
