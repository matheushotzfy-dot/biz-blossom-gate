import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown; count?: number };
type Row = Record<string, unknown>;
const state = {
  pending: [] as Row[],
  decided: [] as Row[],
  withdrawalsError: null as unknown,
  blocks: [] as Row[],
  profiles: [] as Row[],
  auto: { data: [] } as Res,
  adjustments: { data: [] } as Res,
  rejectResults: {} as Record<string, Res>,
  proofUpdate: { data: [{ id: "x" }], error: null } as Res,
};
const updates: { payload: Record<string, unknown>; id?: string }[] = [];
const rpc = vi.fn();
const upload = vi.fn();

function chain(table: string) {
  const f: { eq: [string, unknown][]; in: [string, unknown[]][]; mode: "select" | "update"; payload?: Record<string, unknown> } = { eq: [], in: [], mode: "select" };
  const result = (): Res => {
    if (table === "withdrawals" && f.mode === "update") {
      const id = f.eq.find(([c]) => c === "id")?.[1] as string;
      updates.push({ payload: f.payload!, id });
      if ("payment_proof_url" in (f.payload ?? {})) return state.proofUpdate;
      return state.rejectResults[id] ?? { data: [{ id }], error: null };
    }
    if (table === "withdrawals") {
      if (state.withdrawalsError) return { data: null, error: state.withdrawalsError };
      const pending = f.eq.some(([c, v]) => c === "status" && v === "pending");
      const rows = pending ? state.pending : state.decided;
      return { data: rows, error: null, count: rows.length };
    }
    if (table === "seller_withdrawal_blocks") { const ids = f.in[0]?.[1] ?? []; return { data: state.blocks.filter((b) => ids.includes(b.seller_user_id)), error: null }; }
    if (table === "profiles") { const ids = f.in[0]?.[1] ?? []; return { data: state.profiles.filter((p) => ids.includes(p.user_id)), error: null }; }
    if (table === "seller_auto_withdraw") return state.auto;
    if (table === "balance_adjustments") return state.adjustments;
    return { data: [] };
  };
  const c: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "gte", "lte"]) c[m] = () => c;
  c.eq = (col: string, v: unknown) => { f.eq.push([col, v]); return c; };
  c.in = (col: string, v: unknown[]) => { f.in.push([col, v]); return c; };
  c.update = (p: Record<string, unknown>) => { f.mode = "update"; f.payload = p; return c; };
  c.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return c;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: (table: string) => chain(table),
    storage: { from: () => ({ upload: (...a: unknown[]) => upload(...a), createSignedUrl: vi.fn() }) },
  },
}));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
const askReason = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({ useReason: () => ({ ask: askReason, dialog: null }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "adm1" } }) }));
const logAdminAction = vi.fn();
vi.mock("@/lib/auditLog", () => ({ logAdminAction: (...a: unknown[]) => logAdminAction(...a) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/admin-settings/SellerPicker", () => ({
  SellerPicker: ({ value, onChange }: { value: { name: string } | null; onChange: (v: unknown) => void }) => (
    value ? <p>Seller escolhido: {value.name}</p>
      : <button type="button" onClick={() => onChange({ user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com" })}>Escolher Marina</button>
  ),
}));

import { toast } from "sonner";
import AdminWithdrawalsTab from "@/pages/admin/tabs/AdminWithdrawalsTab";
import type { Tables } from "@/integrations/supabase/types";

const ADDRESS = "TW344ozATzAuPFsjBL31kzummpxpVwvPgY";
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const wd = (id: string, user_id: string, status: string, amount: number, minutesAgo: number, extra: Row = {}) =>
  ({ id, user_id, status, amount, fee_amount: 5, net_amount: amount - 5, created_at: ago(minutesAgo), withdrawal_type: "pix", origin: "manual", pix_key_id: "pk-order", pix_copy_paste_code: null,
    processed_by: null, processed_at: null, payment_proof_url: null, rejection_reason: null, failure_code: null, ...extra });
const prof = (user_id: string, full_name: string, ageDays: number, extra: Row = {}) =>
  ({ user_id, full_name, email: `${full_name.split(" ")[0].toLowerCase()}@exemplo.com`, created_at: ago(ageDays * 1440), seller_type: null, account_status: "approved", frozen: false, balance_frozen: false, ...extra });
const crypto = (over: Row = {}) => wd("w9", "s1", "pending", 1000, 10, { withdrawal_type: "crypto", crypto_currency: "USDT", crypto_network: "TRC20", crypto_address: ADDRESS, crypto_amount: 173.35, crypto_rate: 5.48, crypto_tx_hash: null, pix_key_id: null, ...over });

const onReload = vi.fn();
function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AdminWithdrawalsTab withdrawals={[]} profiles={[] as Tables<"profiles">[]} onReload={onReload} /></QueryClientProvider>);
}
const table = async () => screen.findByRole("table", { name: "Pedidos de saque" });
const bodyRows = async () => within(await table()).getAllByRole("row").slice(1);
const openSheet = async (name: RegExp) => { fireEvent.click(await screen.findByRole("button", { name })); return screen.findByRole("dialog", { name: /Saque de/ }); };

beforeEach(() => {
  updates.length = 0;
  state.pending = [wd("w-new", "s1", "pending", 480, 30), wd("w-old", "s2", "pending", 62000, 60 * 50), wd("w-mid", "s1", "pending", 1200, 60 * 6)];
  state.decided = [wd("w-done", "s1", "approved", 2300, 60 * 72, { processed_by: "adm1", processed_at: ago(60) })];
  state.withdrawalsError = null;
  state.blocks = [];
  state.profiles = [prof("s1", "Marina Duarte", 200), prof("s2", "Rafael Souza", 5), prof("adm1", "Admin Teste", 900)];
  state.auto = { data: [] };
  state.adjustments = { data: [] };
  state.rejectResults = {};
  state.proofUpdate = { data: [{ id: "x" }], error: null };
  rpc.mockReset(); upload.mockReset(); confirmSpy.mockReset(); askReason.mockReset(); logAdminAction.mockReset(); onReload.mockReset();
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear(); vi.mocked(toast.warning).mockClear();
});

describe("fila de saques", () => {
  it("pendentes de qualquer data, do mais antigo para o mais novo, com os alertas de risco", async () => {
    renderTab();
    await waitFor(async () => expect(await bodyRows()).toHaveLength(3));
    const rows = await bodyRows();
    expect(rows[0]).toHaveTextContent("Rafael Souza");
    await waitFor(() => expect(rows[0]).toHaveTextContent("Valor alto e mais 1"));
    expect(rows[1]).toHaveTextContent("Marina Duarte");
    expect(rows[2]).toHaveTextContent("Marina Duarte");
    expect(screen.getByRole("tab", { name: "Pendentes 3" })).toBeInTheDocument();
  });

  it("avisa que aprovar Pix depende da adquirente e não oferece botão de aprovar", async () => {
    renderTab();
    await table();
    expect(screen.getByText(/Saque por Pix só se aprova com uma adquirente/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /aprovar/i })).toBeNull();
  });

  it("decididos aparecem pela data da decisão em Todos; sem pendentes, o vazio leva até eles", async () => {
    state.pending = [];
    renderTab();
    expect(await screen.findByText("Nenhum saque esperando decisão. Os decididos no período estão em Todos.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver todos" }));
    const rows = await bodyRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("Aprovado");
  });

  it("falha ao ler a fila mostra o erro, nunca 'nenhum saque'", async () => {
    state.withdrawalsError = { message: "boom" };
    renderTab();
    expect(await screen.findByText("Não foi possível carregar os saques.")).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum saque/)).toBeNull();
  });
});

describe("bloqueio de saque e cripto", () => {
  it("seller bloqueado aparece na linha e o Informar envio fica desligado", async () => {
    state.pending = [crypto()];
    state.blocks = [{ seller_user_id: "s1", reason: "Suspeita de fraude", active: true, updated_at: ago(100) }];
    renderTab();
    const [row] = await bodyRows();
    await waitFor(() => expect(row).toHaveTextContent("Saque bloqueado"));
    expect(within(row).getByRole("button", { name: "Informar envio" })).toBeDisabled();
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    expect(sheet).toHaveTextContent("Os saques deste seller estão bloqueados para análise (Suspeita de fraude)");
    expect(within(sheet).getByRole("button", { name: "Informar envio" })).toBeDisabled();
  });

  it("confere o bloqueio de novo ao abrir: se apareceu depois, o popup avisa e não deixa marcar como enviado", async () => {
    state.pending = [crypto()];
    renderTab();
    const [row] = await bodyRows();
    const send = within(row).getByRole("button", { name: "Informar envio" });
    await waitFor(() => expect(send).toBeEnabled());
    state.blocks = [{ seller_user_id: "s1", reason: "Análise do gerente", active: true, updated_at: ago(1) }];
    fireEvent.click(send);
    const dialog = await screen.findByRole("dialog", { name: "Informar o envio em USDT" });
    expect(dialog).toHaveTextContent("bloqueados para análise (Análise do gerente)");
    expect(within(dialog).getByLabelText("Hash da transação")).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar como enviado" }));
    expect(rpc).not.toHaveBeenCalledWith("admin_complete_crypto_withdrawal", expect.anything());
  });

  it("sem bloqueio, o popup mostra o USDT e o endereço exatos", async () => {
    state.pending = [crypto()];
    renderTab();
    const [row] = await bodyRows();
    fireEvent.click(within(row).getByRole("button", { name: "Informar envio" }));
    const dialog = await screen.findByRole("dialog", { name: "Informar o envio em USDT" });
    expect(dialog).toHaveTextContent("Saque de Marina Duarte");
    expect(dialog).toHaveTextContent(ADDRESS);
    expect(dialog).toHaveTextContent("173,35 USDT");
  });
});

describe("chave Pix do pedido", () => {
  it("mostra a chave do PEDIDO, não a mais antiga do seller", async () => {
    rpc.mockResolvedValue({ data: [{ id: "pk-old", key_type: "cpf", key_value: "12345678909" }, { id: "pk-order", key_type: "email", key_value: "marina.pix@exemplo.com" }], error: null });
    renderTab();
    const sheet = await openSheet(/Abrir saque de Marina Duarte, R\$\s480,00/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave Pix" }));
    expect(await within(sheet).findByText("marina.pix@exemplo.com")).toBeInTheDocument();
    expect(within(sheet).queryByText(/123\.456\.789-09|12345678909/)).toBeNull();
  });

  it("se a chave do pedido foi apagada, avisa e não oferece outra", async () => {
    rpc.mockResolvedValue({ data: [{ id: "pk-old", key_type: "cpf", key_value: "12345678909" }], error: null });
    renderTab();
    const sheet = await openSheet(/Abrir saque de Marina Duarte, R\$\s480,00/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave Pix" }));
    expect(await within(sheet).findByText(/A chave Pix deste pedido foi removida pelo seller/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/12345678909/)).toBeNull();
  });

  it("o limite de revelações aparece com o nome dele, não como 'sem permissão'", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "rate limit exceeded" } });
    renderTab();
    const sheet = await openSheet(/Abrir saque de Marina Duarte, R\$\s480,00/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Ver chave Pix" }));
    expect(await within(sheet).findByText(/até 30 a cada 10 minutos/)).toBeInTheDocument();
  });
});

describe("recusar", () => {
  it("um saque: diz que o seller lê o motivo, grava com quem recusou, audita e atualiza", async () => {
    askReason.mockResolvedValue("Chave Pix em nome de terceiros");
    renderTab();
    const sheet = await openSheet(/Abrir saque de Rafael Souza/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar saque" }));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
    expect(askReason.mock.calls[0][0].description).toMatch(/ele vê este motivo/);
    expect(updates).toEqual([{ id: "w-old", payload: { status: "rejected", rejection_reason: "Chave Pix em nome de terceiros", processed_by: "adm1" } }]);
    expect(logAdminAction).toHaveBeenCalledWith("reject_withdrawal", "withdrawal", "w-old", { reason: "Chave Pix em nome de terceiros", method: "single" });
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1 saque recusado"));
  });

  it("no cripto, o pedido de motivo avisa para só recusar se nada foi enviado", async () => {
    state.pending = [crypto()];
    askReason.mockResolvedValue(null);
    renderTab();
    const sheet = await openSheet(/Abrir saque de Marina Duarte/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Recusar saque" }));
    await waitFor(() => expect(askReason).toHaveBeenCalled());
    expect(askReason.mock.calls[0][0].description).toMatch(/só recuse se você ainda não enviou o USDT/);
  });

  it("cancelar o motivo não mexe em nada; clique duplo pede o motivo uma vez só", async () => {
    let answer: (v: string | null) => void = () => {};
    askReason.mockReturnValue(new Promise((r) => { answer = r; }));
    renderTab();
    const sheet = await openSheet(/Abrir saque de Rafael Souza/);
    const button = within(sheet).getByRole("button", { name: "Recusar saque" });
    fireEvent.click(button); fireEvent.click(button);
    expect(askReason).toHaveBeenCalledTimes(1);
    await act(async () => { answer(null); });
    expect(updates).toHaveLength(0);
    expect(onReload).not.toHaveBeenCalled();
  });

  it("em lote: conta recusados, já decididos e com erro; o que falhou continua marcado", async () => {
    askReason.mockResolvedValue("Em análise de risco");
    state.rejectResults = { "w-mid": { data: [], error: null }, "w-new": { data: null, error: { message: "boom" } } };
    renderTab();
    await table();
    fireEvent.click(await screen.findByRole("button", { name: "Selecionar" }));
    for (const row of await bodyRows()) fireEvent.click(within(row).getByRole("checkbox"));
    expect(screen.getByText(/3 selecionados, R\$\s63\.680,00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Recusar 3" }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    const text = vi.mocked(toast.warning).mock.calls[0][0] as string;
    expect(text).toContain("1 saque recusado");
    expect(text).toContain("1 já tinha sido decidido");
    expect(text).toContain("1 com erro");
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/1 selecionado, R\$\s480,00/)).toBeInTheDocument();
  });
});

describe("comprovante", () => {
  it("recusa formato que o bucket não aceita antes de enviar", async () => {
    renderTab();
    await table();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe("image/jpeg,image/png,image/webp,application/pdf");
  });
});

describe("ajuste de saldo", () => {
  const open = async () => { renderTab(); await table(); fireEvent.click(screen.getByRole("button", { name: "Ajuste de saldo" })); return screen.findByRole("dialog", { name: "Ajuste de saldo" }); };

  it("valida seller, valor e motivo antes de pedir a senha", async () => {
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Escolha o seller.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Escolher Marina" }));
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "1.500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Use vírgula nos centavos");
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "150,00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("pelo menos 5 caracteres");
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("confirma com nome E e-mail do seller, aplica e fecha", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Escolher Marina" }));
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "1.234,50" } });
    fireEvent.change(within(dialog).getByLabelText("Motivo"), { target: { value: "Compensação de chargeback indevido" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_request_balance_adjustment", { _user_id: "s1", _type: "credit", _amount: 1234.5, _reason: "Compensação de chargeback indevido" }));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Creditar R\$\s1\.234,50 no saldo de Marina Duarte \(marina@exemplo\.com\)/);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ajuste de saldo" })).toBeNull());
    expect(onReload).toHaveBeenCalled();
  });

  it("erro do banco aparece no popup e ele continua aberto", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Saldo insuficiente para este débito" } });
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Débito/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Escolher Marina" }));
    fireEvent.change(within(dialog).getByLabelText("Valor (R$)"), { target: { value: "90" } });
    fireEvent.change(within(dialog).getByLabelText("Motivo"), { target: { value: "Correção de lançamento" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(await within(dialog).findByText("Saldo insuficiente para este débito")).toBeInTheDocument();
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Debitar .* do saldo de Marina/);
    expect(onReload).not.toHaveBeenCalled();
  });
});

describe("ajustes de saldo (lista)", () => {
  it("falha ao carregar não vira lista vazia: mostra o erro e deixa tentar de novo", async () => {
    state.adjustments = { error: { message: "boom" } };
    renderTab();
    await table();
    fireEvent.click(screen.getByRole("tab", { name: /Ajustes de saldo/ }));
    expect(await screen.findByText("Não foi possível carregar os ajustes.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhum ajuste ainda")).toBeNull();
    state.adjustments = { data: [{ id: "a1", user_id: "s1", amount: 50, type: "credit", reason: "Compensação", admin_user_id: "adm1", created_at: ago(60) }] };
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    const t = await screen.findByRole("table", { name: "Ajustes de saldo" });
    expect(t).toHaveTextContent("Marina Duarte");
    expect(t).toHaveTextContent("Admin Teste");
    expect(t).toHaveTextContent(/\+R\$\s50,00/);
  });
});
