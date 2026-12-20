import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const confirmSpy = vi.fn();
const askReason = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
vi.mock("@/components/seller-ui/confirm", () => ({ useReason: () => ({ ask: askReason, dialog: null }) }));
// Radix Select e a busca de sellers não rodam bem no jsdom: aqui viram controles simples com o mesmo contrato.
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select aria-label="Gerente que recebe o seller" value={value} onChange={(e) => onValueChange(e.target.value)}><option value="">Escolher</option>{children}</select>
  ),
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}));
vi.mock("@/features/admin-settings/SellerPicker", () => ({
  SellerPicker: ({ value, onChange, error }: { value: { name: string } | null; onChange: (s: unknown) => void; error?: string | null }) => (
    <div>
      <button type="button" onClick={() => onChange({ user_id: "s1", name: "Ana Ribeiro", email: "ana@exemplo.com" })}>Escolher Ana</button>
      <button type="button" onClick={() => onChange({ user_id: "s9", name: "Caio Lima", email: "caio@exemplo.com" })}>Escolher Caio</button>
      {value && <p>Seller escolhido: {value.name}</p>}{error && <p role="alert">{error}</p>}
    </div>
  ),
}));

import { db } from "./staff-db-mock";
import { AssignSellerDialog, PortfolioView } from "@/features/staff/StaffAssignment";
import type { StaffMember } from "@/features/staff/staffModel";

const member = (user_id: string, name: string): StaffMember => ({
  user_id, name, role: "manager", email: null, missingProfile: false, frozen: false, created_at: null, pct: 0, permissions: [], legacyPermissions: 0,
  limits: { min_transaction_percentage: 2, min_transaction_fixed: 1, min_withdrawal_fee: 3 }, sellers: 0,
});
const managers = [member("m1", "Victor Gerente"), member("m2", "Matheus Gerente")];
const profiles = [{ user_id: "s1", full_name: "Ana Ribeiro", email: "ana@exemplo.com" }] as never;
const calls = (name: string) => db.rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  db.reset(); confirmSpy.mockReset(); askReason.mockReset();
  db.tables = {
    manager_seller_assignments: [
      { id: "a1", manager_user_id: "m1", seller_user_id: "s1", started_at: "2026-12-01T12:00:00Z", ended_at: null },
      { id: "a0", manager_user_id: "m2", seller_user_id: "s1", started_at: "2026-10-01T12:00:00Z", ended_at: "2026-12-01T12:00:00Z" },
    ],
    manager_settings: [{ manager_user_id: "m2", auto_assign_new_sellers: true }],
  };
});

describe("Carteiras dos gerentes no admin", () => {
  it("lista só os vínculos ativos, pelo nome, e diz quem recebe os sellers novos", async () => {
    wrap(<PortfolioView managers={managers} profiles={profiles} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ana Ribeiro")).toBeInTheDocument();
    expect(within(table).getByText("Victor Gerente")).toBeInTheDocument();
    expect(within(table).queryByText("Matheus Gerente")).toBeNull(); // vínculo encerrado não aparece
    expect(screen.getByText(/entram na carteira de Matheus Gerente/)).toBeInTheDocument();
  });

  it("falha ao ler as carteiras vira erro com 'Tentar de novo', nunca 'carteira vazia'", async () => {
    db.fail.set("manager_settings", "boom");
    wrap(<PortfolioView managers={managers} profiles={profiles} />);
    expect(await screen.findByText("Não foi possível carregar as carteiras.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum seller em carteira")).toBeNull();
  });

  it("tirar da carteira pede motivo e senha e chama o servidor", async () => {
    askReason.mockResolvedValue("Seller pediu outro gerente");
    wrap(<PortfolioView managers={managers} profiles={profiles} />);
    fireEvent.click(await screen.findByRole("button", { name: "Tirar da carteira" }));
    await waitFor(() => expect(calls("remove_seller_manager")).toEqual([{ _seller: "s1", _reason: "Seller pediu outro gerente" }]));
    expect(confirmSpy).toHaveBeenCalledWith("Tirar Ana Ribeiro da carteira de Victor Gerente.");
  });

  it("pôr na carteira: valida, avisa com quem o seller está e passa para o outro gerente", async () => {
    const onClose = vi.fn();
    wrap(<AssignSellerDialog open onClose={onClose} managers={managers} assignments={[{ id: "a1", manager_user_id: "m1", seller_user_id: "s1", started_at: "2026-12-01T12:00:00Z" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Pôr na carteira" }));
    expect(await screen.findByText("Escolha o gerente.")).toBeInTheDocument();
    expect(calls("transfer_seller_manager")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Gerente que recebe o seller"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Escolher Ana" }));
    expect(screen.getByText(/Hoje Ana Ribeiro está na carteira de/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "Matheus conhece o nicho" } });
    fireEvent.click(screen.getByRole("button", { name: "Passar para este gerente" }));
    await waitFor(() => expect(calls("transfer_seller_manager")).toEqual([{ _seller: "s1", _new_manager: "m2", _reason: "Matheus conhece o nicho" }]));
    expect(confirmSpy).toHaveBeenCalledWith("Passar Ana Ribeiro da carteira de Victor Gerente para a de Matheus Gerente.");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("recusa pôr o seller na carteira do mesmo gerente", async () => {
    wrap(<AssignSellerDialog open onClose={() => {}} managers={managers} assignments={[{ id: "a1", manager_user_id: "m1", seller_user_id: "s1", started_at: "2026-12-01T12:00:00Z" }]} />);
    fireEvent.change(screen.getByLabelText("Gerente que recebe o seller"), { target: { value: "m1" } });
    fireEvent.click(screen.getByRole("button", { name: "Escolher Ana" }));
    fireEvent.change(screen.getByLabelText(/Motivo/), { target: { value: "Teste de motivo" } });
    fireEvent.click(screen.getByRole("button", { name: "Pôr na carteira" }));
    expect(await screen.findByText("Esse seller já está na carteira desse gerente.")).toBeInTheDocument();
    expect(calls("transfer_seller_manager")).toHaveLength(0);
  });
});
