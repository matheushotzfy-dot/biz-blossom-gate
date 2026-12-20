import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Ficha do seller (Sellers, Ranking e Inativos abrem a mesma): popups por cima da ficha, ações perigosas com motivo e
 * senha, a escolha de gerente na aprovação, taxas com os tetos da plataforma e o destino do saque sem a chave inteira.
 */

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const invoke = vi.fn();
const writes: { table: string; op: string; payload: unknown }[] = [];
let profile: Record<string, unknown>;
const tables: Record<string, unknown> = {};

function builder(table: string) {
  const st = { op: "", managers: false };
  const result = (): Res => {
    if (st.op) return { data: [{}], error: null };
    if (table === "profiles") return { data: st.managers ? [{ user_id: "m1", full_name: "Gabi Gerente", email: "gabi@x.com" }] : profile };
    if (table === "user_roles") return { data: [{ user_id: "m1" }] };
    if (table === "manager_settings") return { data: [{ manager_user_id: "m1", auto_assign_new_sellers: true }] };
    return { data: tables[table] ?? (["custom_user_fees", "retention_settings", "seller_admin_notes", "seller_withdrawal_blocks", "seller_signup_info"].includes(table) ? null : []) };
  };
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit", "range", "abortSignal", "maybeSingle"]) b[m] = () => b;
  b.in = () => { st.managers = true; return b; };
  for (const op of ["update", "upsert", "delete"]) b[op] = (payload: unknown) => { st.op = op; writes.push({ table, op, payload: payload ?? null }); return b; };
  b.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return b;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => { const r = rpc(...a); return Object.assign(Promise.resolve(r), { abortSignal: () => Promise.resolve(r) }); },
    from: (table: string) => builder(table),
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    auth: { getUser: async () => ({ data: { user: { email: "adm@x.com" } } }) },
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "adm" } }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/features/kyc/SellerKycDocs", () => ({ SellerKycDocs: () => <p>documentos</p> }));
vi.mock("@/features/admin-tools/SellerNotesSection", () => ({ SellerNotesSection: () => <p>notas</p> }));
vi.mock("@/lib/auditLog", () => ({ logAdminAction: vi.fn(async () => undefined) }));
const sensitiveSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, run: () => Promise<void> | void) => { sensitiveSpy(d); void run(); }, dialog: null }),
}));

import { SellerSheet } from "@/features/admin-finance/SellerSheet";

const S360 = { sales: { approved_count: 42, approved_amount: 8120, net_amount: 7551.6, fees_amount: 568.4, refunded_count: 1, refunded_amount: 97, chargeback_count: 1, total_count: 60, last_30d_amount: 3200, last_sale_at: "2026-11-24T18:00:00Z" }, withdrawals: { paid: 4000, pending: 1200, rejected_count: 1, count: 6 }, disputes: { open: 1, won: 0, lost: 1, total: 2 }, balance: { available: 2350.4, negative: 0, ledger: 3550.4, held_disputes: 197, retained: 0, pending_withdrawals: 1200 }, account_age_days: 85, chargeback_rate: 0.5, refund_rate: 2.4, risk_score: 62, risk_level: "medium" };

const open = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SellerSheet userId="s1" onClose={() => {}} /></QueryClientProvider>);
};
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

beforeEach(() => {
  rpc.mockReset(); invoke.mockReset(); sensitiveSpy.mockReset(); writes.length = 0;
  for (const k of Object.keys(tables)) delete tables[k];
  profile = { user_id: "s1", full_name: "Marina Duarte", email: "marina@x.com", account_status: "approved", balance_frozen: false, created_at: "2026-09-01T10:00:00Z", document_number_masked: "•••.•••.789-01", pix_enabled: true, boleto_enabled: true, credit_card_enabled: true, seller_type: null };
  rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null } : { data: null, error: null }));
  invoke.mockResolvedValue({ data: { success: true, verified: true }, error: null });
});

describe("ficha do seller", () => {
  it("abre com nome, situação, números e os quatro assuntos", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Marina Duarte" })).toBeInTheDocument();
    expect(screen.getByText("Aprovada")).toBeInTheDocument();
    expect(await screen.findByText("R$ 2.350,40")).toBeInTheDocument();
    for (const t of ["Conta", "Dinheiro", "Risco", "Histórico"]) expect(screen.getByRole("tab", { name: new RegExp(`^${t}`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Entrar como o seller" })).toBeInTheDocument();
    // documento mascarado, com o "Ver documento" ao lado (antes mostrava sempre "—")
    expect(screen.getByText("•••.•••.789-01")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver documento" })).toBeInTheDocument();
  });

  it("o popup de motivo abre POR CIMA da ficha e diz que o seller lê o texto do congelamento", async () => {
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("button", { name: "Congelar saldo" }));
    const reason = (await screen.findAllByRole("dialog")).find((d) => !d.classList.contains("au-sheet"))!;
    const sheet = document.querySelector(".au-sheet")!;
    expect(reason).toBeTruthy();
    // mesma camada, aberto depois: fica por cima. Nenhum z-index acima dos popups na ficha.
    expect(sheet.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[class*="z-[100]"]')).toBeNull();
    expect(within(reason).getByLabelText(/o seller lê este texto/)).toBeInTheDocument();
    fireEvent.change(within(reason).getByLabelText(/o seller lê este texto/), { target: { value: "Análise de vendas de outubro" } });
    fireEvent.click(within(reason).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(calls("admin_freeze_account")).toEqual([{ _user_id: "s1", _freeze: true, _reason: "Análise de vendas de outubro" }]));
    expect(sensitiveSpy).toHaveBeenCalled();
  });

  it("bloquear uma forma de pagamento pede motivo e senha, chama o servidor e mostra quantos produtos e links desligou", async () => {
    rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null }
      : name === "admin_set_seller_payment_method" ? { data: { method: "pix", enabled: false, products_off: 3, links_off: 1 }, error: null } : { data: null, error: null }));
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("button", { name: "Bloquear Pix" }));
    const dialog = (await screen.findAllByRole("dialog")).find((d) => !d.classList.contains("au-sheet"))!;
    expect(within(dialog).getByText(/sai na hora de todos os produtos, links de pagamento e checkouts/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Pix com MED em excesso" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar e bloquear" }));
    await waitFor(() => expect(calls("admin_set_seller_payment_method")).toEqual([{ _user_id: "s1", _method: "pix", _enabled: false, _reason: "Pix com MED em excesso" }]));
    expect(sensitiveSpy).toHaveBeenCalledWith("Bloquear Pix para este seller.");
    expect(writes.filter((w) => w.table === "profiles")).toEqual([]);
    expect(await screen.findByText("Pix bloqueado e desligado em 3 produtos e 1 link de pagamento.")).toBeInTheDocument();
  });

  it("liberar diz que produtos e links continuam desligados; boleto vazio conta como bloqueado (como no servidor)", async () => {
    profile = { ...profile, boleto_enabled: null };
    rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null }
      : name === "admin_set_seller_payment_method" ? { data: { method: "boleto", enabled: true, products_off: 0, links_off: 0 }, error: null } : { data: null, error: null }));
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("button", { name: "Liberar boleto" }));
    const dialog = (await screen.findAllByRole("dialog")).find((d) => !d.classList.contains("au-sheet"))!;
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Conta antiga, sem disputas" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(calls("admin_set_seller_payment_method")).toEqual([{ _user_id: "s1", _method: "boleto", _enabled: true, _reason: "Conta antiga, sem disputas" }]));
    expect(await screen.findByText(/Boleto liberado\. Os produtos e links desligados antes continuam desligados/)).toBeInTheDocument();
  });

  it("erro do servidor na forma de pagamento aparece e nada muda", async () => {
    rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null }
      : name === "admin_set_seller_payment_method" ? { data: null, error: { message: "nada a mudar: a forma de pagamento já está assim" } } : { data: null, error: null }));
    const { toast } = await import("sonner");
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("button", { name: "Bloquear Pix" }));
    const dialog = (await screen.findAllByRole("dialog")).find((d) => !d.classList.contains("au-sheet"))!;
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Pix com MED em excesso" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar e bloquear" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Nada a mudar: a forma de pagamento já está assim"));
  });

  it("conta bloqueada: o rodapé oferece Desbloquear conta (não mais Aprovar de novo) e mostra o que voltou", async () => {
    profile = { ...profile, account_status: "blocked", balance_frozen: true };
    rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null }
      : name === "admin_unban_seller" ? { data: { account_status: "approved", balance_frozen: true, products_active: 2, products_review: 1, products_inactive: 0, payment_links: 4 }, error: null } : { data: null, error: null }));
    open();
    expect(await screen.findByText(/Conta bloqueada\. O login está barrado/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aprovar de novo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Aprovar cadastro" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Desbloquear conta" }));
    const dialog = await screen.findByRole("dialog", { name: "Desbloquear a conta?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Desbloquear conta" }));
    expect(await within(dialog).findByText("Explique o motivo em pelo menos 5 caracteres.")).toBeInTheDocument();
    expect(calls("admin_unban_seller")).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Análise concluída, vendas conferidas" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: /Manter o saldo congelado/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Desbloquear conta" }));
    await waitFor(() => expect(calls("admin_unban_seller")).toEqual([{ _target: "s1", _reason: "Análise concluída, vendas conferidas", _keep_frozen: true }]));
    expect(sensitiveSpy).toHaveBeenCalledWith("Desbloquear a conta de Marina Duarte, com o saldo ainda congelado.");
    const done = await screen.findByRole("dialog", { name: "Conta desbloqueada" });
    expect(done).toHaveTextContent("Produtos de volta no ar2");
    expect(done).toHaveTextContent("Produtos de volta para análise1");
    expect(done).toHaveTextContent("Links de pagamento liberados4");
    expect(done).toHaveTextContent("Continua congelado");
  });

  it("desbloquear com erro do servidor mostra a mensagem dentro do popup", async () => {
    profile = { ...profile, account_status: "blocked" };
    rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null }
      : name === "admin_unban_seller" ? { data: null, error: { message: "esta conta não está bloqueada" } } : { data: null, error: null }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Desbloquear conta" }));
    const dialog = await screen.findByRole("dialog", { name: "Desbloquear a conta?" });
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: "Análise concluída" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Desbloquear conta" }));
    expect(await within(dialog).findByText("Esta conta não está bloqueada")).toBeInTheDocument();
  });

  it("aprovar mostra quem é o gerente padrão e manda a escolha", async () => {
    profile = { ...profile, account_status: "pending_review" };
    open();
    expect(await screen.findByText(/Cadastro esperando decisão/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recusar cadastro" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Aprovar cadastro" }));
    const dialog = (await screen.findAllByRole("dialog")).find((d) => !d.classList.contains("au-sheet"))!;
    expect(await within(dialog).findByText(/A conta entra na carteira de Gabi Gerente/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Aprovar cadastro" }));
    await waitFor(() => expect(calls("admin_approve_seller_with_manager")).toEqual([{ _seller: "s1", _manager: null }]));
    expect(sensitiveSpy.mock.calls.at(-1)?.[0]).toBe("Aprovar o cadastro de Marina Duarte, na carteira do gerente padrão, Gabi Gerente.");
  });

  it("taxas acima do teto da plataforma não são gravadas", async () => {
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("tab", { name: "Dinheiro" }));
    const field = await screen.findByLabelText("Pix, percentual (%)");
    fireEvent.change(field, { target: { value: "80" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    expect(await screen.findByText("No máximo 50%.")).toBeInTheDocument();
    expect(writes.filter((w) => w.table === "custom_user_fees")).toEqual([]);
  });

  it("salvar taxas manda só os campos mudados para o servidor, com motivo e senha (sem escrita direta)", async () => {
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("tab", { name: "Dinheiro" }));
    fireEvent.change(await screen.findByLabelText("Pix, percentual (%)"), { target: { value: "4,5" } });
    fireEvent.change(screen.getByLabelText("Taxa por saque (R$)"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    const dialog = await screen.findByRole("dialog", { name: "Salvar as taxas deste seller?" });
    fireEvent.change(within(dialog).getByLabelText("Motivo (fica na auditoria)"), { target: { value: "Acordo comercial de dezembro" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(calls("admin_set_custom_fees")).toEqual([{ _user_id: "s1", _fees: { pix_percentage: 4.5, withdrawal_fee: 3 }, _reason: "Acordo comercial de dezembro" }]));
    expect(sensitiveSpy).toHaveBeenCalledWith("Salvar as taxas próprias deste seller.");
    expect(writes.filter((w) => w.table === "custom_user_fees")).toEqual([]);
  });

  it("salvar taxas: o teto que o servidor recusa aparece na seção", async () => {
    rpc.mockImplementation((name: string) => (name === "get_seller_360" ? { data: S360, error: null }
      : name === "admin_set_custom_fees" ? { data: null, error: { message: "Taxa de saque deve ser entre R$ 0 e R$ 500" } } : { data: null, error: null }));
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("tab", { name: "Dinheiro" }));
    fireEvent.change(await screen.findByLabelText("Taxa por saque (R$)"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    const dialog = await screen.findByRole("dialog", { name: "Salvar as taxas deste seller?" });
    fireEvent.change(within(dialog).getByLabelText("Motivo (fica na auditoria)"), { target: { value: "Acordo comercial" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("Taxa de saque deve ser entre R$ 0 e R$ 500.")).toBeInTheDocument();
  });

  it("recusar saque na ficha: motivo, senha e a função do servidor (sem escrita direta)", async () => {
    tables.withdrawals = [{ id: "w1", amount: 500, fee_amount: 5, net_amount: 495, status: "pending", created_at: "2026-11-24T10:00:00Z", processed_at: null, rejection_reason: null, withdrawal_type: "pix", pix_keys: { key_type: "cpf", key_value_masked: "***.456.789-**" } }];
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("tab", { name: "Dinheiro" }));
    fireEvent.click(await screen.findByRole("button", { name: "Recusar" }));
    const dialog = await screen.findByRole("dialog", { name: /Recusar o saque de R\$/ });
    fireEvent.change(within(dialog).getByLabelText(/Motivo da recusa/), { target: { value: "Chave em nome de terceiros" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(calls("admin_reject_withdrawal")).toEqual([{ _id: "w1", _reason: "Chave em nome de terceiros" }]));
    expect(writes.filter((w) => w.table === "withdrawals")).toEqual([]);
  });

  it("o saque mostra a chave mascarada (a chave inteira é cifrada e vem nula)", async () => {
    tables.withdrawals = [{ id: "w1", amount: 500, fee_amount: 5, net_amount: 495, status: "pending", created_at: "2026-11-24T10:00:00Z", processed_at: null, rejection_reason: null, withdrawal_type: "pix", pix_keys: { key_type: "cpf", key_value_masked: "***.456.789-**" } }];
    open();
    await screen.findByRole("heading", { name: "Marina Duarte" });
    fireEvent.click(screen.getByRole("tab", { name: "Dinheiro" }));
    expect(await screen.findByText("***.456.789-**")).toBeInTheDocument();
    expect(screen.getByText("Pix, CPF")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recusar" })).toBeInTheDocument();
  });

  it("e-mail que não pôde ser conferido mostra o erro com nova tentativa (não 'Conferindo' para sempre)", async () => {
    invoke.mockResolvedValue({ data: null, error: { message: "boom" } });
    open();
    expect(await screen.findByText("Não foi possível conferir", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Tentar de novo" }).length).toBeGreaterThan(0);
  });
});
