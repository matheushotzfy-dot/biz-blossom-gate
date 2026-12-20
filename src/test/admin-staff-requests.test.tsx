import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, run: () => Promise<void>) => { confirmSpy(d); void run(); }, dialog: null }),
}));

import { db } from "./staff-db-mock";
import StaffRequestsTab from "@/features/admin-finance/StaffRequestsTab";

const profiles = [{ user_id: "u1", full_name: "Rafa Gerente", email: "rafa@exemplo.com" }] as never;
const req = (over: Record<string, unknown>) => ({ id: "sr1", kind: "acquirer_change", target_seller_id: null, target_acquirer_id: "aq1", payload: { seller_email: "marina@exemplo.com" }, reason: "Testar outra adquirente",
  requested_by: "u1", requested_role: "manager", status: "pending", decision_note: null, decided_by: null, decided_at: null, created_at: "2026-11-24T14:10:00Z", updated_at: "2026-11-24T14:10:00Z", ...over });
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StaffRequestsTab profiles={profiles} /></QueryClientProvider>);
const decideCalls = () => db.rpc.mock.calls.filter((c) => c[0] === "admin_decide_staff_action").map((c) => c[1]);

beforeEach(() => {
  db.reset(); confirmSpy.mockReset();
  db.rpc.mockImplementation(async (name: string) => ({ data: name === "list_acquirers_basic" ? [{ id: "aq1", name: "Alfa" }] : { status: "approved" }, error: null }));
  db.tables = { staff_action_requests: [], profiles: [] };
});

describe("Pedidos da equipe", () => {
  it("se a lista falha, mostra o erro em vez de 'nenhum pedido'", async () => {
    db.fail.set("staff_action_requests", "boom");
    wrap();
    expect(await screen.findByText("Não foi possível carregar os pedidos.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum pedido esperando você")).toBeNull();
  });

  it("conta no servidor por situação e escreve a direção do ligar/desligar", async () => {
    db.tables.staff_action_requests = [
      req({ id: "a", kind: "acquirer_toggle", payload: { seller_email: null, active: false } }),
      req({ id: "b", status: "approved", decided_at: "2026-11-25T10:00:00Z" }),
    ];
    wrap();
    expect(await screen.findByText("Desligar adquirente")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Pendentes 1" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Aprovados 1" })).toBeInTheDocument();
  });

  it("ligar/desligar sem direção não deixa aprovar (antes desligava a adquirente)", async () => {
    db.tables.staff_action_requests = [req({ kind: "acquirer_toggle", payload: { seller_email: null } })];
    wrap();
    fireEvent.click(await screen.findByRole("button", { name: /Abrir pedido de Rafa Gerente/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/não diz se é para ligar ou desligar/)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Aprovar" })).toBeDisabled();
  });

  it("aprovar diz o que acontece e executa; troca de adquirente é feita na hora", async () => {
    db.tables.staff_action_requests = [req({ kind: "acquirer_toggle", payload: { seller_email: null, active: true } })];
    wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Analisar" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/Liga Alfa para todos os sellers/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Aprovar" }));
    await waitFor(() => expect(decideCalls()).toEqual([{ _id: "sr1", _approve: true, _note: undefined }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('Aprovar "Ligar adquirente". Liga Alfa'));
  });

  it("mudança de taxa só registra; recusar exige motivo", async () => {
    db.tables.staff_action_requests = [req({ kind: "fee_change", target_acquirer_id: null })];
    wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Analisar" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/só registramos a sua decisão/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar" }));
    expect(await within(sheet).findByText(/pelo menos 5 caracteres/)).toBeInTheDocument();
    expect(decideCalls()).toHaveLength(0);
    fireEvent.change(within(sheet).getByLabelText(/Observação/), { target: { value: "Sem justificativa" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar" }));
    await waitFor(() => expect(decideCalls()).toEqual([{ _id: "sr1", _approve: false, _note: "Sem justificativa" }]));
  });
});
