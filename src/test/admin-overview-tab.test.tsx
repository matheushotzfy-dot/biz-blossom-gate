import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data: unknown; error: { message: string } | null; count?: number | null };
const results: Record<string, Res> = {};
const rpcResults: Record<string, Res> = {};
const handlers: Record<string, (p: { new: unknown }) => void> = {};

const chain = (table: string) => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "in", "order", "limit", "eq", "is", "update"]) q[m] = () => q;
  q.then = (ok: (r: Res) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(results[table] ?? { data: [], error: null }).then(ok, bad);
  return q;
};

vi.mock("@/integrations/supabase/client", () => {
  const channel = {
    on: (_t: string, cfg: { event: string }, cb: (p: { new: unknown }) => void) => { handlers[cfg.event] = cb; return channel; },
    subscribe: () => channel,
  };
  return {
    supabase: {
      from: (t: string) => chain(t),
      rpc: (name: string) => Promise.resolve(rpcResults[name] ?? { data: null, error: { message: "sem mock" } }),
      channel: () => channel, removeChannel: () => {},
    },
  };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "adm" }, loading: false }) }));
vi.mock("@/components/transactions/TransactionTimeline", () => ({ TransactionTimeline: () => <div>linha do tempo</div> }));
vi.mock("@/features/admin-finance/OverviewCharts", () => ({ VolumeChart: () => <div>grafico</div> }));

import AdminOverviewTab from "@/pages/admin/tabs/AdminOverviewTab";
import { queueRows } from "@/features/admin-ui/adminQueues";

const tx = (over: Record<string, unknown>) => ({
  id: "t1", user_id: "s1", product_id: null, status: "approved", amount: 97, customer_name: "Ana", customer_email: "ana@x.com", payment_method: "pix",
  created_at: "2026-11-25T12:00:00Z", is_simulated: false, ...over,
}) as never;
const wd = (over: Record<string, unknown>) => ({ id: "w1", status: "pending", amount: 1200, user_id: "s1", created_at: "2026-11-25T10:00:00Z", withdrawal_type: "pix", ...over }) as never;

const cc = (over: Record<string, unknown> = {}) => ({
  withdrawals: { count: 2, amount: 2450, oldest: new Date(Date.now() - 30 * 3600000).toISOString() }, kyc: 3, med: 1, chargebacks: 0, refunds: 0, support: 4,
  error_count: 0, errors: [], fraud: [], webhooks: { delivered: 0, failed: 0, pending: 0 }, apps: { delivered: 0, failed: 0, pending: 0 }, risky_sellers: [],
  checked_at: new Date().toISOString(), ...over,
});
const metrics = (profit = 120) => ({
  summary: { gross: 1000, fees: 70, acquirer: 0, profit, sales: 10, attempts: 40 }, daily: [], hourly: [], methods: [{ method: "other", total: 4, sales: 2, gross: 50 }],
  risk: { chargebacks: 0, chargeback_amount: 0, med_count: 0, med_amount: 0, med_open: 0 }, new_users: 0, kyc_pending: 0, from: "2026-11-25", to: "2026-11-25", timezone: "America/Sao_Paulo",
});

const profiles = [{ user_id: "s1", full_name: "Marina Duarte", email: "marina@x.com", created_at: "2020-01-01T00:00:00Z" }] as never;

function renderTab(props: Record<string, unknown> = {}) {
  const onWithdrawalAction = vi.fn();
  const onNavigate = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminOverviewTab transactions={[]} profiles={profiles} products={[]} withdrawals={[]} onWithdrawalAction={onWithdrawalAction} onNavigate={onNavigate}
        dateRange={{ from: new Date("2026-11-25T00:00:00"), to: new Date(Date.now() + 3600000) }} {...props} />
    </QueryClientProvider>,
  );
  return { onWithdrawalAction, onNavigate };
}

beforeEach(() => {
  for (const k of Object.keys(handlers)) delete handlers[k];
  for (const k of Object.keys(results)) delete results[k];
  rpcResults.get_admin_command_center = { data: cc(), error: null };
  rpcResults.get_admin_overview_metrics = { data: metrics(), error: null };
  results.staff_action_requests = { data: null, error: null, count: 2 };
  results.admin_alerts = { data: [], error: null };
});

describe("filas (queueRows)", () => {
  it("monta uma linha por fila, com os pedidos da equipe quando a leitura deu certo", () => {
    const rows = queueRows(cc() as never, 2);
    expect(rows.map((r) => r.tabId)).toEqual(["withdrawals", "kyc", "medpix", "chargeback", "refund-approvals", "support", "staff-requests"]);
    expect(rows[0]).toMatchObject({ count: 2, amount: 2450 });
    expect(queueRows(cc() as never, null).some((r) => r.tabId === "staff-requests")).toBe(false);
  });

  it("chamados: com support_waiting a fila conta só os que esperam a equipe; sem ele, diz 'não encerrados'", () => {
    expect(queueRows(cc({ support_waiting: 1 }) as never, null).find((r) => r.tabId === "support")).toMatchObject({ label: "Chamados esperando a equipe", count: 1 });
    expect(queueRows(cc() as never, null).find((r) => r.tabId === "support")).toMatchObject({ label: "Chamados não encerrados", count: 4 });
  });
});

describe("AdminOverviewTab", () => {
  it("'Esperando você' usa as contagens do servidor e cada linha leva à tela da fila", async () => {
    const { onNavigate } = renderTab();
    expect(await screen.findByRole("tab", { name: "Esperando você 12" })).toHaveAttribute("aria-selected", "true");
    const table = screen.getByRole("table");
    expect(within(table).getByText("Verificações para analisar")).toBeTruthy();
    expect(within(table).getByText(/2\.450,00/)).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Abrir Verificações para analisar" }));
    expect(onNavigate).toHaveBeenCalledWith("kyc");
    // Ação principal da tela: revisar saques quando há fila.
    fireEvent.click(screen.getByRole("button", { name: "Revisar saques" }));
    expect(onNavigate).toHaveBeenCalledWith("withdrawals");
  });

  it("filas que não carregaram aparecem como erro com 'Tentar de novo', nunca como 'nada esperando'", async () => {
    rpcResults.get_admin_command_center = { data: null, error: { message: "boom" } };
    renderTab();
    expect(await screen.findByText("Não foi possível conferir as filas.", undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText("Nada esperando decisão")).toBeNull();
    rpcResults.get_admin_command_center = { data: cc(), error: null };
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Verificações para analisar")).toBeTruthy();
  });

  it("fila de saques: mais antigo primeiro; Pix oferece Recusar e cripto leva a 'Informar envio'", async () => {
    const { onWithdrawalAction, onNavigate } = renderTab({
      withdrawals: [
        wd({ id: "novo", amount: 300, created_at: "2026-11-25T11:00:00Z" }),
        wd({ id: "velho", amount: 6000, created_at: "2026-11-24T08:00:00Z" }),
        wd({ id: "usdt", amount: 900, created_at: "2026-11-25T09:00:00Z", withdrawal_type: "crypto", crypto_currency: "USDT", crypto_network: "TRC20" }),
        wd({ id: "feito", status: "approved" }),
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Ver fila" }));
    const sheet = await screen.findByRole("dialog");
    const items = within(sheet).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain("6.000,00");
    expect(within(items[0]).getByText("Valor alto")).toBeTruthy();
    expect(within(sheet).getByText(/USDT na rede TRC20/)).toBeTruthy();
    expect(within(sheet).queryByText("Aprovação indisponível")).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: /Recusar saque de R\$\s6\.000,00/ }));
    expect(onWithdrawalAction).toHaveBeenCalledWith("velho", "rejected");
    fireEvent.click(await screen.findByRole("button", { name: "Ver fila" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Informar envio em Saques" }));
    expect(onNavigate).toHaveBeenCalledWith("withdrawals");
  });

  it("últimas vendas: situação em português, venda simulada ao vivo é ignorada e o clique abre a ficha", async () => {
    renderTab({ transactions: [tx({ id: "a", status: "waiting_payment", customer_name: "Bia", created_at: new Date().toISOString() })] });
    fireEvent.click(await screen.findByRole("tab", { name: "Últimas vendas" }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("Bia")).toBeTruthy();
    expect(within(table).getAllByText("Pendente").length).toBeGreaterThan(0);

    act(() => handlers.INSERT({ new: tx({ id: "sim", customer_name: "Teste Simulado", is_simulated: true }) }));
    expect(screen.queryByText("Teste Simulado")).toBeNull();
    act(() => handlers.INSERT({ new: tx({ id: "real", customer_name: "Carlos" }) }));
    await waitFor(() => expect(screen.getByText("Carlos")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Abrir venda de Carlos" }));
    expect(within(await screen.findByRole("dialog")).getByText("Valor da venda")).toBeTruthy();
  });

  it("carga da casca falhou: as vendas mostram erro, não 'nenhuma venda'", async () => {
    renderTab({ loadFailed: true });
    fireEvent.click(await screen.findByRole("tab", { name: "Últimas vendas" }));
    expect(screen.getByText("Não foi possível carregar as vendas.")).toBeTruthy();
    expect(screen.queryByText("Nenhuma venda neste período")).toBeNull();
  });

  it("números: total em tinta, resultado negativo em vermelho, forma sem nome vira 'Outros'", async () => {
    rpcResults.get_admin_overview_metrics = { data: metrics(-15), error: null };
    renderTab();
    await screen.findByText("25,0%"); // 10 pagas de 40, com vírgula
    expect(screen.getByText("Volume pago").closest(".au-stat")?.getAttribute("data-tone")).toBe("neutral");
    expect(screen.getByText("Resultado de taxas").closest(".au-stat")?.getAttribute("data-tone")).toBe("bad");
    expect(await screen.findByText("Outros")).toBeTruthy();
  });

  it("alertas do banco viram um aviso de uma linha que abre a lista na ficha", async () => {
    results.admin_alerts = { data: [{ id: "al1", kind: "staff_request", severity: "warning", message: "Pedido novo da equipe", created_at: "2026-11-25T10:00:00Z" }], error: null };
    renderTab();
    expect(await screen.findByText("1 alerta aberto.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ver alertas" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Pedido da equipe")).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Marcar como resolvido" })).toBeTruthy();
  });
});
