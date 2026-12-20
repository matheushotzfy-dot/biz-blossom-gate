import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data: unknown; error: { message: string } | null };
const rpc = vi.fn();
const tables: Record<string, Res> = {};
const fromCalls: { table: string; filters: unknown[][] }[] = [];
const toastError = vi.fn();

const chain = (table: string) => {
  const call = { table, filters: [] as unknown[][] };
  fromCalls.push(call);
  const q: Record<string, unknown> = {};
  for (const m of ["select", "in", "gte", "order", "limit", "eq", "maybeSingle"]) q[m] = (...a: unknown[]) => { call.filters.push([m, ...a]); return q; };
  q.then = (ok: (r: Res) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(ok, bad);
  return q;
};

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (t: string) => chain(t) } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog">ficha do seller {userId}</div> : null) }));
vi.mock("@/features/admin-transactions/TransactionSheet", () => ({ TransactionSheet: ({ tx }: { tx: { id: string } | null }) => (tx ? <div role="dialog">ficha da venda {tx.id}</div> : null) }));

import AdminCommandCenterTab from "@/pages/admin/tabs/AdminCommandCenterTab";

const ops = (over: Record<string, unknown> = {}) => ({
  withdrawals: { count: 2, amount: 2450, oldest: new Date(Date.now() - 30 * 3600000).toISOString() },
  kyc: 3, med: 1, chargebacks: 1, refunds: 0, support: 4, support_waiting: 2, error_count: 1,
  errors: [{ id: "e1", error_type: "checkout_pix", message: "Timeout ao gerar Pix", created_at: "2026-11-25T10:00:00Z" }],
  fraud: [{ id: "f1", block_type: "blacklist", block_reason: "Documento em lista de bloqueio", matched_value: "***.456.789-**", created_at: "2026-11-25T10:00:00Z" }],
  webhooks: { delivered: 10, failed: 1, pending: 0 }, apps: { delivered: 0, failed: 0, pending: 0 },
  risky_sellers: [{ user_id: "s1", name: "Marina", approved: 40, bad: 3, volume: 8000, rate: 7 }], checked_at: "2026-11-25T10:00:00Z", ...over,
});
const metrics = (over: Record<string, unknown> = {}) => ({
  summary: { gross: 1000, fees: 70, acquirer: 0, profit: 70, sales: 5, attempts: 10 }, daily: [], hourly: [], methods: [],
  risk: { chargebacks: 0, chargeback_amount: 0, med_count: 0, med_amount: 0, med_open: 0 },
  new_users: 0, kyc_pending: 0, from: "2026-11-25", to: "2026-11-25", timezone: "America/Sao_Paulo", ...over,
});

// cada rpc devolve algo com abortSignal e then, como o cliente real
const answer = (v: Res) => ({ abortSignal: () => Promise.resolve(v), then: (r: (x: Res) => unknown, j?: (e: unknown) => unknown) => Promise.resolve(v).then(r, j) });
const setup = (route: (name: string) => Res) => rpc.mockImplementation((name: string) => answer(route(name)));
const ok = (o = ops(), m = metrics()) => (n: string): Res => ({ data: n === "get_admin_command_center" ? o : m, error: null });

const renderTab = (onNavigate = vi.fn()) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminCommandCenterTab dateRange={{ from: new Date("2026-11-25T00:00:00"), to: new Date("2026-11-25T23:59:59") }} onNavigate={onNavigate} />
    </QueryClientProvider>,
  );
  return { onNavigate };
};

beforeEach(() => { rpc.mockReset(); toastError.mockReset(); fromCalls.length = 0; for (const k of Object.keys(tables)) delete tables[k]; });

describe("AdminCommandCenterTab", () => {
  it("sem dados e com erro: não afirma nada e oferece tentar de novo", async () => {
    setup(() => ({ data: null, error: { message: "boom" } }));
    renderTab();
    expect(await screen.findByText("Não foi possível conferir a operação. Nada nesta tela foi confirmado.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma anomalia nos dados consultados")).toBeNull();
    expect(screen.queryByText("Sem alertas nos dados consultados")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Tentar de novo" }).length).toBeGreaterThan(0);
  });

  it("pede o período em dias de Brasília, não na meia-noite do navegador", async () => {
    setup(ok());
    renderTab();
    await screen.findByText("Saque parado há mais de 24 h");
    const call = rpc.mock.calls.find((c) => c[0] === "get_admin_command_center");
    expect(call?.[1]).toEqual({ _from: "2026-11-25T00:00:00-03:00", _to: "2026-11-25T23:59:59.999-03:00" });
  });

  it("mostra os alertas; o botão da linha leva à tela onde se resolve e a linha abre a regra", async () => {
    setup(ok());
    const { onNavigate } = renderTab();
    expect(await screen.findByText("Saque parado há mais de 24 h")).toBeInTheDocument();
    expect(screen.getByText("1 entrega esgotou as tentativas nas últimas 24 h")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir Saques" }));
    expect(onNavigate).toHaveBeenCalledWith("withdrawals");
    fireEvent.click(screen.getByRole("button", { name: "Abrir alerta Erros sem resolver" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Dispara com qualquer erro ainda não marcado como resolvido.")).toBeInTheDocument();
  });

  it("se os números do período falham, as filas continuam e o aviso diz o que não foi conferido", async () => {
    setup((n) => (n === "get_admin_command_center" ? { data: ops(), error: null } : { data: null, error: { message: "boom" } }));
    renderTab();
    expect(await screen.findByText("Saque parado há mais de 24 h")).toBeInTheDocument();
    expect(await screen.findByText(/conversão e chargeback não foram conferidos/)).toBeInTheDocument();
  });

  it("chargeback é medido sobre as vendas pagas, não sobre as tentativas", async () => {
    // 1 chargeback, 50 vendas pagas e 200 tentativas: 2% das pagas (dispara); 0,5% das tentativas não dispararia
    setup(ok(ops(), metrics({ summary: { gross: 5000, fees: 0, acquirer: 0, profit: 0, sales: 50, attempts: 200 }, risk: { chargebacks: 1, chargeback_amount: 97, med_count: 0, med_amount: 0, med_open: 0 } })));
    renderTab();
    expect(await screen.findByText("Chargeback acima de 1%")).toBeInTheDocument();
    expect(screen.getByText(/2,00% das vendas pagas do período/)).toBeInTheDocument();
  });

  it("entregas: lista as falhas de 24 h com seller e resposta, e a linha abre a entrega", async () => {
    setup(ok());
    tables.webhook_deliveries = { data: [{ id: "d1", user_id: "s9", transaction_id: null, event: "payment.approved", attempt: 5, status: "exhausted", response_status: 404, response_body: "Not found", error: null, next_retry_at: null, created_at: new Date().toISOString(), webhook_config_id: "w1" }], error: null };
    tables.profiles = { data: [{ user_id: "s9", full_name: "Loja do Caio", email: "caio@x.com" }], error: null };
    tables.webhook_configs = { data: [{ id: "w1", url: "https://loja.com/hook" }], error: null };
    renderTab();
    await screen.findByText("Saque parado há mais de 24 h");
    fireEvent.click(screen.getByRole("tab", { name: "Entregas 1" }));
    expect(await screen.findByText("https://loja.com/hook")).toBeInTheDocument();
    expect(screen.getAllByText("Respondeu HTTP 404").length).toBeGreaterThan(0);
    const wh = fromCalls.find((c) => c.table === "webhook_deliveries");
    expect(wh?.filters).toContainEqual(["in", "status", ["exhausted", "failed"]]);
    fireEvent.click(screen.getByRole("button", { name: "Abrir entrega payment.approved de Loja do Caio" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Not found")).toBeInTheDocument();
  });

  it("sellers em risco: a linha abre a ficha completa do seller", async () => {
    setup(ok());
    renderTab();
    await screen.findByText("Saque parado há mais de 24 h");
    fireEvent.click(screen.getByRole("tab", { name: "Sellers em risco 1" }));
    fireEvent.click(await screen.findByRole("button", { name: "Abrir ficha de Marina" }));
    expect(await screen.findByText("ficha do seller s1")).toBeInTheDocument();
  });

  it("bloqueios levam ao Antifraude na trilha", async () => {
    setup(ok());
    const { onNavigate } = renderTab();
    await screen.findByText("Saque parado há mais de 24 h");
    fireEvent.click(screen.getByRole("tab", { name: "Bloqueios" }));
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Antifraude" }));
    expect(onNavigate).toHaveBeenCalledWith("risk-compliance", { visao: "trilha" });
  });

  it("busca: menos de 3 caracteres avisa sem chamar o servidor; erro do servidor vira mensagem clara", async () => {
    setup((n) => (n === "admin_search_transactions" ? { data: null, error: { message: "function public.admin_search_transactions does not exist" } } : ok()(n)));
    renderTab();
    await screen.findByText("Saque parado há mais de 24 h");
    fireEvent.click(screen.getByRole("tab", { name: "Buscar venda" }));
    const input = screen.getByLabelText("Buscar transação");
    fireEvent.change(input, { target: { value: "ab" } });
    fireEvent.click(screen.getByRole("button", { name: "Buscar venda" }));
    expect(toastError).toHaveBeenCalledWith("Digite entre 3 e 120 caracteres");
    expect(rpc.mock.calls.some((c) => c[0] === "admin_search_transactions")).toBe(false);

    fireEvent.change(input, { target: { value: "ana@exemplo.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Buscar venda" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Não foi possível buscar agora. Tente de novo em instantes."));
    expect(await screen.findByText("Não foi possível buscar agora.")).toBeInTheDocument();
  });

  it("busca: começo do código (com # e maiúsculas) vai ao servidor sem aviso de código inteiro; o resultado mostra a situação do kit e abre a ficha da venda", async () => {
    setup((n) => (n === "admin_search_transactions"
      ? { data: [{ id: "8f2a1c9e-0000-4000-8000-000000000001", amount: 97, status: "approved", customer_email: "a@b.com", customer_name: "Ana", created_at: "2026-11-25T10:00:00Z" }], error: null }
      : ok()(n)));
    tables.transactions = { data: { id: "8f2a1c9e-0000-4000-8000-000000000001", user_id: "s1", product_id: null, status: "approved", amount: 97 }, error: null };
    tables.profiles = { data: { full_name: "Marina", email: "m@x.com" }, error: null };
    renderTab();
    await screen.findByText("Saque parado há mais de 24 h");
    fireEvent.click(screen.getByRole("tab", { name: "Buscar venda" }));
    expect(screen.getByLabelText("Buscar transação")).toHaveAttribute("placeholder", "Código, e-mail, nome ou CPF/CNPJ");
    fireEvent.change(screen.getByLabelText("Buscar transação"), { target: { value: "#8F2A1C" } });
    expect(screen.queryByText(/código inteiro/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Buscar venda" }));
    await waitFor(() => expect(rpc.mock.calls.filter((c) => c[0] === "admin_search_transactions").map((c) => c[1])).toEqual([{ _query: "#8F2A1C" }]));
    expect((await screen.findAllByText("Aprovada")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Abrir venda de Ana" }));
    expect(await screen.findByText("ficha da venda 8f2a1c9e-0000-4000-8000-000000000001")).toBeInTheDocument();
  });
});
