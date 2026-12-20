import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const invoke = vi.fn();
const upserts: Record<string, unknown>[] = [];
const state = { perms: { data: [] } as Res, upsert: { error: null } as { error: unknown } };
function plain(result: () => Res) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "in", "eq"]) b[m] = () => b;
  b.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return b;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    auth: { getUser: async () => ({ data: { user: { id: "adm1" } } }) },
    from: (t: string) => (t === "financial_role_permissions"
      ? { ...plain(() => state.perms), upsert: async (row: Record<string, unknown>) => { upserts.push(row); return state.upsert; } }
      : plain(() => ({ data: [] }))),
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), message: vi.fn() } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
vi.mock("@/features/admin-settings/SellerPicker", () => ({
  SellerPicker: ({ value, onChange, error }: { value: { name: string } | null; onChange: (s: unknown) => void; error?: string | null }) => (
    <div>
      {value ? <p>Escolhido: {value.name}</p> : <button type="button" onClick={() => onChange({ user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com" })}>Escolher Marina</button>}
      {error && <p role="alert">{error}</p>}
    </div>
  ),
}));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog" aria-label="Ficha do seller">seller {userId}</div> : null) }));
vi.mock("@/features/admin-deliveries/SaleSheet", () => ({ SaleSheet: ({ id }: { id: string | null }) => (id ? <div role="dialog" aria-label="Ficha da venda">venda {id}</div> : null) }));

import { toast } from "sonner";
import FinancialAuditTab from "@/features/admin-finance/FinancialAuditTab";
import { validateAnalysis } from "@/features/admin-finance/SellerRiskAnalysis";
import { actionLabel, auditCsv, auditTarget, balanceEffect, parseAuditPage, who, type AuditRow } from "@/features/admin-finance/auditModel";

const row = (i: number, over: Partial<AuditRow> = {}): AuditRow => ({
  id: `r${i}`, created_at: "2026-11-20T15:00:00Z", action: "ajuste_credito", actor_role: "admin", actor_name: "Lucker", actor_email: null, seller_name: "Marina Duarte",
  seller_email: "marina@exemplo.com", reason: `motivo ${i}`, amount: 100 + i, balance_before: 10, balance_after: 110 + i, entity_type: "balance_adjustment", entity_id: `adj${i}`,
  ledger_id: null, seller_user_id: "s1", ...over,
});
const summary = { total: 9, ajuste: 4, reembolso: 2, chargeback: 1, disputa: 2 };
const pageOf = (rows: AuditRow[], total = rows.length) => ({ rows, total, summary });
const lastHist = () => [...rpc.mock.calls].reverse().find((c) => c[0] === "get_financial_action_history")?.[1] as Record<string, unknown>;

describe("auditModel", () => {
  it("rótulos em português e ação desconhecida não vaza texto técnico", () => {
    expect(actionLabel("ajuste_debito")).toBe("Ajuste de saldo: débito");
    expect(actionLabel("coisa_nova")).toBe("Ação registrada");
    expect(who({ actor_name: null, actor_email: "a@b.com", actor_role: "admin" })).toBe("a@b.com");
    expect(who({ actor_name: null, actor_email: null, actor_role: "sistema" })).toBe("Sistema");
  });
  it("csv: BOM, ponto e vírgula, vírgula decimal, fórmula neutralizada e negativo como número", () => {
    const csv = auditCsv([row(1, { reason: "=HYPERLINK(\"x\")", amount: 1234.5, balance_before: -50, balance_after: -10 })], () => "20/11/2026 às 12:00");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("\"'=HYPERLINK");
    expect(csv).toContain("\"1234,50\"");
    expect(csv).toContain("\"-50,00\"");
    expect(csv).not.toContain("'-50");
    expect(csv.split("\r\n")).toHaveLength(2);
  });
  it("efeito no saldo sai da diferença antes e depois, com sinal", () => {
    expect(balanceEffect({ balance_before: 100, balance_after: 60 })).toBe(-40);
    expect(balanceEffect({ balance_before: 100, balance_after: 100 })).toBe(0);
    expect(balanceEffect({ balance_before: null, balance_after: 100 })).toBeNull();
  });
  it("linha leva à venda ou à disputa; ajuste não tem tela própria", () => {
    expect(auditTarget({ entity_type: "transaction", entity_id: "t1" })).toBe("sale");
    expect(auditTarget({ entity_type: "dispute", entity_id: "d1" })).toBe("dispute");
    expect(auditTarget({ entity_type: "balance_adjustment", entity_id: "a1" })).toBeNull();
    expect(auditTarget({ entity_type: "transaction", entity_id: null })).toBeNull();
  });
  it("página inesperada vira erro", () => { expect(() => parseAuditPage({})).toThrow(); });
  it("análise por IA valida seller e período antes de chamar", () => {
    expect(validateAnalysis("", "2026-11-01", "2026-11-20").error).toContain("seller");
    expect(validateAnalysis("s1", "2026-11-20", "2026-11-01").error).toContain("final");
    expect(validateAnalysis("s1", "2025-01-01", "2026-11-20").error).toContain("1 ano");
    expect(validateAnalysis("s1", "2026-11-01", "2026-11-20").error).toBeNull();
  });
});

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><FinancialAuditTab /></QueryClientProvider>);
}
const goto = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

beforeEach(() => {
  rpc.mockReset(); invoke.mockReset(); confirmSpy.mockClear(); upserts.length = 0;
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear(); vi.mocked(toast.warning).mockClear();
  state.perms = { data: [{ role: "manager", permission: "balance_adjust_request", allowed: true }, { role: "employee", permission: "balance_adjust_request", allowed: false }] };
  state.upsert = { error: null };
  rpc.mockResolvedValue({ data: pageOf([row(1), row(2, { action: "reembolso", actor_role: "sistema", actor_name: null, balance_before: 500, balance_after: 403, entity_type: "transaction", entity_id: "tx-9" })], 9), error: null });
});

describe("Histórico", () => {
  it("contagens vêm do banco, período usa o dia de Brasília e o efeito tem sinal", async () => {
    renderTab();
    await screen.findByRole("table");
    expect(screen.getByRole("button", { name: "Ajustes de saldo" })).toHaveTextContent("Ajustes 4");
    expect(screen.queryByText("Só o dono vê esta área")).toBeNull();
    const a = lastHist();
    expect(String(a._from)).toMatch(/T0[2-3]:00:00\.000Z$/); // meia-noite de Brasília = 03:00 UTC
    expect(a._limit).toBe(50);
    expect(a._offset).toBe(0);
    const t = within(screen.getByRole("table"));
    expect(t.getByText(/\+R\$\s101,00/)).toBeTruthy();
    expect(t.getByText(/-R\$\s97,00/)).toBeTruthy();
  });

  it("filtro de tipo vai ao banco e volta para a primeira página", async () => {
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Reembolsos 2" }));
    await waitFor(() => expect(lastHist()._action).toBe("reembolso"));
    expect(lastHist()._offset).toBe(0);
  });

  it("a linha abre a ficha com a justificativa inteira e o atalho para a venda", async () => {
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Abrir reembolso de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog", { name: "Reembolso" });
    expect(within(sheet).getByText("motivo 2")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Abrir a venda" }));
    expect(await screen.findByRole("dialog", { name: "Ficha da venda" })).toHaveTextContent("tx-9");
  });

  it("erro do banco não vira 'nenhuma ação' e permite tentar de novo", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    renderTab();
    expect(await screen.findByText("Não foi possível carregar o histórico.")).toBeTruthy();
    expect(screen.queryByText("Nenhuma ação neste filtro")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    await screen.findByRole("table");
  });

  it("vazio explica e o exportar fica desligado", async () => {
    rpc.mockResolvedValue({ data: pageOf([], 0), error: null });
    renderTab();
    expect(await screen.findByText("Nenhuma ação neste filtro")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Exportar CSV/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("exporta todas as páginas do filtro e conta o que baixou", async () => {
    const createUrl = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    rpc.mockImplementation(async (_n: string, a: { _limit: number; _offset: number }) => ({
      data: pageOf(Array.from({ length: Math.min(a._limit, 450 - a._offset) }, (_, i) => row(a._offset + i)), 450), error: null,
    }));
    renderTab();
    await screen.findByRole("table");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Exportar CSV/ })); });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const offsets = rpc.mock.calls.filter((c) => (c[1] as { _limit: number })._limit === 200).map((c) => (c[1] as { _offset: number })._offset);
    expect(offsets).toEqual([0, 200, 400]);
    expect(String(vi.mocked(toast.success).mock.calls[0][0])).toContain("450");
    click.mockRestore();
  });

  it("exportação que falha no meio não baixa arquivo", async () => {
    const createUrl = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    rpc.mockImplementation(async (_n: string, a: { _limit: number; _offset: number }) => (a._limit === 200 && a._offset === 200 ? { data: null, error: { message: "x" } } : { data: pageOf(Array.from({ length: Math.min(a._limit, 450 - a._offset) }, (_, i) => row(i)), 450), error: null }));
    renderTab();
    await screen.findByRole("table");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Exportar CSV/ })); });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(createUrl).not.toHaveBeenCalled();
    expect(String(vi.mocked(toast.error).mock.calls[0][0])).toContain("Nada foi baixado");
  });

  it("o exportar só aparece na aba do histórico", async () => {
    renderTab();
    await screen.findByRole("table");
    goto("Análise de risco por IA");
    expect(screen.queryByRole("button", { name: /Exportar CSV/ })).toBeNull();
  });
});

describe("Análise de risco por IA", () => {
  it("sem seller mostra o aviso e não chama a IA", async () => {
    renderTab(); goto("Análise de risco por IA");
    fireEvent.click(screen.getByRole("button", { name: "Analisar com IA" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Escolha um seller para analisar.");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("diz o que vai para a IA sem prometer só números", async () => {
    renderTab(); goto("Análise de risco por IA");
    expect(screen.getByText(/motivos escritos em disputas e ajustes/)).toBeTruthy();
    expect(screen.queryByText(/Só números somados/)).toBeNull();
  });

  it("envia o período de Brasília e mostra a análise com o nome do seller", async () => {
    invoke.mockResolvedValue({ data: { success: true, analysis: { risk_level: "high", summary: "Resumo da IA.", risks: [{ title: "Chargeback alto", detail: "2,4%", severity: "high" }], next_actions: [{ priority: 1, action: "Pedir defesa", reason: "Prazo curto" }] } }, error: null });
    renderTab(); goto("Análise de risco por IA");
    fireEvent.click(screen.getByRole("button", { name: "Escolher Marina" }));
    fireEvent.click(screen.getByRole("button", { name: "Analisar com IA" }));
    expect(await screen.findByText("Análise de Marina Duarte")).toBeTruthy();
    expect(screen.getByText("Risco alto")).toBeTruthy();
    expect(screen.getByText("Pedir defesa")).toBeTruthy();
    const body = invoke.mock.calls[0][1].body as { sellerId: string; from: string; to: string };
    expect(body.sellerId).toBe("s1");
    expect(body.from).toMatch(/T0[2-3]:00:00\.000Z$/);
  });

  it("falha da IA mostra o motivo no lugar e não deixa análise antiga", async () => {
    invoke.mockResolvedValue({ data: { success: false, error: "Créditos de IA esgotados." }, error: { message: "x" } });
    renderTab(); goto("Análise de risco por IA");
    fireEvent.click(screen.getByRole("button", { name: "Escolher Marina" }));
    fireEvent.click(screen.getByRole("button", { name: "Analisar com IA" }));
    expect(await screen.findByText("Créditos de IA esgotados.")).toBeTruthy();
    expect(screen.queryByText("Análise de Marina Duarte")).toBeNull();
  });
});

describe("Permissões por cargo", () => {
  const giveReason = async (title: RegExp, text: string) => {
    const dialog = await screen.findByRole("dialog", { name: title });
    fireEvent.change(within(dialog).getByLabelText("Motivo (fica na auditoria)"), { target: { value: text } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
  };

  it("liberar e retirar pedem motivo e senha e passam pela função do servidor (sem escrita direta)", async () => {
    state.perms = { data: [{ role: "manager", permission: "balance_adjust_request", allowed: true }] };
    rpc.mockResolvedValue({ data: {}, error: null });
    renderTab(); goto("Permissões por cargo");
    fireEvent.click(await screen.findByRole("switch", { name: "Pedir ajuste de saldo, Funcionário" }));
    await giveReason(/^Liberar "Pedir ajuste de saldo" para funcionários/, "Equipe nova de suporte");
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_financial_permission", { _role: "employee", _permission: "balance_adjust_request", _allowed: true, _reason: "Equipe nova de suporte" }));
    expect(confirmSpy.mock.calls[0][0]).toContain("Liberar");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Permissão liberada."));
    confirmSpy.mockClear();
    fireEvent.click(screen.getByRole("switch", { name: "Pedir ajuste de saldo, Gerente" }));
    await giveReason(/^Retirar "Pedir ajuste de saldo" de gerentes/, "Gerente saiu da empresa");
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_financial_permission", { _role: "manager", _permission: "balance_adjust_request", _allowed: false, _reason: "Gerente saiu da empresa" }));
    expect(confirmSpy.mock.calls[0][0]).toContain("Retirar");
    expect(upserts).toHaveLength(0);
  });

  it("cancelar o motivo não pede senha nem chama o servidor", async () => {
    renderTab(); goto("Permissões por cargo");
    fireEvent.click(await screen.findByRole("switch", { name: "Pedir ajuste de saldo, Funcionário" }));
    const dialog = await screen.findByRole("dialog", { name: /^Liberar/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Liberar/ })).toBeNull());
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith("admin_set_financial_permission", expect.anything());
  });

  it("falha ao salvar diz que nada mudou, com a frase do servidor", async () => {
    rpc.mockImplementation(async (name: string) => (name === "admin_set_financial_permission" ? { data: null, error: { message: "nada a mudar: a permissão já está assim" } } : { data: null, error: null }));
    renderTab(); goto("Permissões por cargo");
    fireEvent.click(await screen.findByRole("switch", { name: "Pedir ajuste de saldo, Funcionário" }));
    await giveReason(/^Liberar/, "Equipe nova de suporte");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não foi possível salvar a permissão. Nada mudou.", { description: "Nada a mudar: a permissão já está assim." }));
  });

  it("erro ao carregar não mostra tudo desligado como se fosse o estado real", async () => {
    state.perms = { error: { message: "boom" } };
    renderTab(); goto("Permissões por cargo");
    expect(await screen.findByText("Não foi possível carregar as permissões.")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
