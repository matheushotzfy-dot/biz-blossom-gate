import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.fn();
let tableResult: (table: string) => { data: unknown; error: unknown } = () => ({ data: null, error: null });
const chain = (table: string) => {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit"]) c[m] = () => c;
  c.maybeSingle = () => Promise.resolve(tableResult(table));
  c.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(tableResult(table)).then(res, rej);
  return c;
};
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (t: string) => chain(t), functions: { invoke: vi.fn() } } }));

// a confirmação por senha é testada à parte: aqui ela só repassa a descrição e executa a ação
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (desc: string, action: () => Promise<void>) => { confirmSpy(desc); void action(); }, dialog: null }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import RefundApprovalsTab from "@/features/admin-finance/RefundApprovalsTab";
import { ManualApprovalSettings } from "@/features/admin-finance/ManualApprovalSettings";
import type { Tables } from "@/integrations/supabase/types";

const refundRow = {
  id: "rf1", created_at: "2026-11-24T16:20:00Z", status: "pending_confirmation", amount: 197, debited_amount: 180.5, reason: "Cliente pediu estorno", requested_role: "seller",
  decision_note: null, proof_ref: null, decided_at: null, transaction_id: "8f2a1c9e-0000-4000-8000-000000000001", tx_amount: 197, payment_method: "pix",
  customer_name: "Ana Souza", customer_email: "ana@exemplo.com", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com",
};
const wrap = (ui: React.ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
};

beforeEach(() => { rpc.mockReset(); confirmSpy.mockReset(); tableResult = () => ({ data: null, error: null }); });

describe("Reembolsos a confirmar", () => {
  const listReply = (rows: unknown[], total = rows.length) => rpc.mockImplementation((name: string) => {
    if (name === "admin_list_refund_requests") return Promise.resolve({ data: { total, rows }, error: null });
    return Promise.resolve({ data: null, error: null });
  });
  const openRow = async () => fireEvent.click(await screen.findByRole("button", { name: /Abrir reembolso de R\$\s197,00 para Ana Souza/ }));
  const listCalls = () => rpc.mock.calls.filter((c) => c[0] === "admin_list_refund_requests" && (c[1] as { _limit: number })._limit > 1);

  it("mostra seller, comprador, valores e quantos esperam o dono; a ficha abre com o que saiu do seller", async () => {
    listReply([refundRow]);
    wrap(<RefundApprovalsTab />);
    expect(await screen.findByText("Marina Duarte")).toBeInTheDocument();
    expect(screen.getByText("marina@exemplo.com")).toBeInTheDocument();
    expect(screen.getByText("Ana Souza")).toBeInTheDocument();
    expect(await screen.findByText("1 aguardando você")).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "Pendentes 1" })).toBeInTheDocument();
    await openRow();
    const sheet = await screen.findByRole("dialog", { name: /Reembolso de R\$\s197,00/ });
    expect(within(sheet).getByText("Descontado do seller").nextSibling).toHaveTextContent(/R\$\s*180,50/);
    expect(within(sheet).getByText("Cliente pediu estorno")).toBeInTheDocument();
  });

  it("se a lista não carrega, avisa e deixa tentar de novo (nunca finge que a fila está vazia)", async () => {
    rpc.mockImplementation(() => Promise.resolve({ data: null, error: { message: "not authorized" } }));
    wrap(<RefundApprovalsTab />);
    expect(await screen.findByText("Não foi possível carregar os reembolsos.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum reembolso esperando você")).toBeNull();
    listReply([refundRow]);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Marina Duarte")).toBeInTheDocument();
  });

  it("'Não efetivada' exige motivo; com motivo devolve o saldo e recarrega a fila", async () => {
    listReply([refundRow]);
    wrap(<RefundApprovalsTab />);
    await openRow();
    fireEvent.click(within(await screen.findByRole("dialog", { name: /Reembolso de R\$\s197,00/ })).getByRole("button", { name: "Não efetivada" }));
    const dialog = await screen.findByRole("dialog", { name: "Marcar como não efetivada" });
    fireEvent.change(within(dialog).getByLabelText("Motivo"), { target: { value: "abc" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Devolver o saldo ao seller" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("pelo menos 5 caracteres");
    expect(rpc.mock.calls.some((c) => c[0] === "admin_decide_refund")).toBe(false);

    const before = listCalls().length;
    fireEvent.change(within(dialog).getByLabelText("Motivo"), { target: { value: "Estorno não saiu do banco" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Devolver o saldo ao seller" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_decide_refund", { _request_id: "rf1", _outcome: "reverted", _note: "Estorno não saiu do banco", _proof: undefined }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("volta ao saldo do seller Marina Duarte"));
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(before));
  });

  it("'Confirmar devolução' na linha leva o comprovante e não exige motivo", async () => {
    listReply([refundRow]);
    wrap(<RefundApprovalsTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar devolução" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirmar devolução ao comprador" });
    fireEvent.change(within(dialog).getByLabelText(/Comprovante/), { target: { value: "E2026112012345" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar devolução" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_decide_refund", { _request_id: "rf1", _outcome: "confirmed", _note: undefined, _proof: "E2026112012345" }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("foi devolvido ao comprador Ana Souza"));
  });

  it("clique duplo no envio decide uma vez só", async () => {
    let release: (v: unknown) => void = () => {};
    rpc.mockImplementation((name: string) => {
      if (name === "admin_list_refund_requests") return Promise.resolve({ data: { total: 1, rows: [refundRow] }, error: null });
      if (name === "admin_decide_refund") return new Promise((r) => { release = r; });
      return Promise.resolve({ data: null, error: null });
    });
    wrap(<RefundApprovalsTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar devolução" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirmar devolução ao comprador" });
    const send = within(dialog).getByRole("button", { name: "Confirmar devolução" });
    fireEvent.click(send); fireEvent.click(send);
    expect(rpc.mock.calls.filter((c) => c[0] === "admin_decide_refund")).toHaveLength(1);
    release({ data: null, error: null });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirmar devolução ao comprador" })).toBeNull());
  });

  it("erro do servidor aparece dentro do popup e ele continua aberto", async () => {
    rpc.mockImplementation((name: string) => {
      if (name === "admin_list_refund_requests") return Promise.resolve({ data: { total: 1, rows: [refundRow] }, error: null });
      if (name === "admin_decide_refund") return Promise.resolve({ data: null, error: { message: "Saldo da plataforma indisponível" } });
      return Promise.resolve({ data: null, error: null });
    });
    wrap(<RefundApprovalsTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar devolução" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirmar devolução ao comprador" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar devolução" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Saldo da plataforma indisponível");
    expect(screen.getByRole("dialog", { name: "Confirmar devolução ao comprador" })).toBeInTheDocument();
  });

  it("se outra pessoa já decidiu, fecha o popup e atualiza a fila", async () => {
    rpc.mockImplementation((name: string) => {
      if (name === "admin_list_refund_requests") return Promise.resolve({ data: { total: 1, rows: [refundRow] }, error: null });
      if (name === "admin_decide_refund") return Promise.resolve({ data: null, error: { message: "pedido já decidido" } });
      return Promise.resolve({ data: null, error: null });
    });
    wrap(<RefundApprovalsTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar devolução" }));
    const before = listCalls().length;
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Confirmar devolução ao comprador" })).getByRole("button", { name: "Confirmar devolução" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirmar devolução ao comprador" })).toBeNull());
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(before));
  });

  it("pagina no servidor: a próxima página pede o deslocamento certo (também no histórico)", async () => {
    listReply([refundRow], 140);
    wrap(<RefundApprovalsTab />);
    expect(await screen.findByText(/1 a 50 de 140/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_list_refund_requests", { _status: "pending_confirmation", _limit: 50, _offset: 50 }));
    fireEvent.click(screen.getByRole("tab", { name: /Efetivados/ }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_list_refund_requests", { _status: "confirmed", _limit: 50, _offset: 0 }));
  });
});

describe("Aprovação manual (regra do MED automático)", () => {
  it("se não consegue ler a regra, não mostra o interruptor no escuro", async () => {
    tableResult = () => ({ data: null, error: { message: "boom" } });
    wrap(<ManualApprovalSettings />);
    expect(await screen.findByText(/Não foi possível ler a regra atual/)).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
    tableResult = () => ({ data: null, error: null });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect((await screen.findAllByRole("switch")).length).toBe(1);
  });

  it("só a regra que o servidor lê aparece; ao gravar relê o valor atual para não desfazer outra sessão", async () => {
    tableResult = () => ({ data: { value: { refunds: true, med: true, withdrawals: true, acquirer_auto_intake: false } }, error: null });
    rpc.mockResolvedValue({ data: { refunds: false, med: true, withdrawals: true, acquirer_auto_intake: true }, error: null });
    wrap(<ManualApprovalSettings />);
    const sw = await screen.findByRole("switch", { name: "Abrir MED automático pela adquirente" });
    expect(screen.queryByRole("switch", { name: "Reembolsos manuais" })).toBeNull();
    tableResult = () => ({ data: { value: { refunds: false, med: true, withdrawals: true, acquirer_auto_intake: false } }, error: null });
    fireEvent.click(sw);
    expect(confirmSpy).toHaveBeenCalledWith('Ligar "Abrir MED automático pela adquirente". O MED passa a ser aberto sozinho quando a adquirente avisar.');
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_manual_approval", { _value: { refunds: false, med: true, withdrawals: true, acquirer_auto_intake: true } }));
  });

  it("erro ao gravar aparece no grupo, não some num aviso", async () => {
    tableResult = () => ({ data: null, error: null });
    rpc.mockResolvedValue({ data: null, error: { message: "Confirme sua senha de novo" } });
    wrap(<ManualApprovalSettings />);
    fireEvent.click(await screen.findByRole("switch", { name: "Abrir MED automático pela adquirente" }));
    expect(await screen.findByText("Confirme sua senha de novo")).toBeInTheDocument();
  });
});

// Pedidos da equipe: testes em `admin-staff-requests.test.tsx` (tela refeita no kit do admin).
