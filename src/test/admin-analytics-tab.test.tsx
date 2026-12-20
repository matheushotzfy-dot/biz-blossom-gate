import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
// gráficos dependem de medidas de layout que o jsdom não tem
vi.mock("@/features/admin-finance/OverviewCharts", () => ({ OverviewCharts: () => <div>graficos</div> }));
vi.mock("@/features/admin-finance/AnalyticsActivity", () => ({ AnalyticsActivity: () => <div>atividade</div> }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog">ficha completa {userId}</div> : null) }));

import AdminAnalyticsTab from "@/pages/admin/tabs/AdminAnalyticsTab";

const seller = (over: Record<string, unknown>) => ({
  user_id: "00000000-0000-4000-8000-0000000000a1", name: "Marina", email: "m@x.com", account_status: "approved", active: true, created_at: "2026-09-01T10:00:00Z",
  attempts: 10, sales: 5, volume: 500, fees: 35, acquirer: 0, clients: 4, failed: 1, refunds: 0, refund_amount: 0, chargebacks: 0, chargeback_amount: 0, med: 0, med_amount: 0, risk_events: 0, ...over,
});
const detail = (over: Record<string, unknown> = {}) => ({
  summary: { registered_sellers: 14, active_sellers: 11, selling_sellers: 2, selling_today: 2, clients: 118, repeat_clients: 9, unidentified_sales: 1, new_registrations: 7,
    refunds: 1, refund_amount: 97, chargebacks: 1, chargeback_amount: 197, med: 1, med_amount: 197, pending_transactions: 3, failed_transactions: 18 },
  operations: { pending_refunds: 0, refunds_reserved: 0, pending_withdrawals: 2, withdrawal_amount: 2450, open_med: 1, kyc_pending: 3, frozen_sellers: 1 },
  daily: [], sellers: [seller({}), seller({ user_id: "00000000-0000-4000-8000-0000000000a2", name: "Loja do Caio", active: false })], seller_count: 30, page: 0, page_size: 25, checked_at: "2026-11-25T10:00:00Z", ...over,
});
const overview = {
  summary: { gross: 1000, fees: 70, acquirer: 0, profit: 70, sales: 5, attempts: 10 }, daily: [], hourly: [],
  methods: [{ method: "boleto", total: 4, sales: 2, gross: 300 }, { method: "pix", total: 6, sales: 3, gross: 700 }, { method: "other", total: 1, sales: 0, gross: 0 }],
  risk: { chargebacks: 0, chargeback_amount: 0, med_count: 0, med_amount: 0, med_open: 0 },
  new_users: 0, kyc_pending: 0, from: "2026-11-25", to: "2026-11-25", timezone: "America/Sao_Paulo",
};
type Res = { data: unknown; error: unknown };
const answer = (v: Res | Promise<Res>) => { const p = Promise.resolve(v); return { abortSignal: () => p, then: (r: (x: Res) => unknown, j?: (e: unknown) => unknown) => p.then(r, j) }; };
const setup = (fail: Partial<Record<string, boolean>> = {}, detailFor: (args: { _page: number }) => unknown = () => detail()) => rpc.mockImplementation((name: string, args: { _page: number }) => {
  if (fail[name]) return answer({ data: null, error: { message: "boom" } });
  return answer({ data: name === "get_admin_analytics_detail" ? detailFor(args) : overview, error: null });
});

const renderTab = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AdminAnalyticsTab dateRange={{ from: new Date("2026-11-20T00:00:00"), to: new Date("2026-11-25T23:59:59") }} /></QueryClientProvider>);
};

beforeEach(() => rpc.mockReset());

describe("AdminAnalyticsTab", () => {
  it("mostra os números de sellers e clientes e a lista com a situação real", async () => {
    setup();
    renderTab();
    expect(await screen.findByText("De 11 ativas e 14 cadastradas")).toBeInTheDocument();
    expect(screen.getByText("Vendendo hoje")).toBeInTheDocument(); // período não é só hoje
    expect(await screen.findByText("Marina")).toBeInTheDocument();
    expect(screen.getAllByText("Saldo congelado").length).toBeGreaterThan(0);
  });

  it("formas de pagamento com percentual em português e 'other' como Outros", async () => {
    setup();
    renderTab();
    await screen.findByText("Marina");
    fireEvent.click(screen.getByRole("tab", { name: "Formas de pagamento" }));
    expect(await screen.findByText("Boleto")).toBeInTheDocument();
    expect(screen.getByText("Pix")).toBeInTheDocument();
    expect(screen.getByText("Outros")).toBeInTheDocument();
    expect(screen.getAllByText("50,0%")).toHaveLength(2);
  });

  it("se as duas consultas falham, não mostra zeros e permite tentar de novo", async () => {
    setup({ get_admin_analytics_detail: true, get_admin_overview_metrics: true });
    renderTab();
    expect(await screen.findByText("Os números de sellers e clientes não carregaram. Dado que falta não é zero.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText("De 11 ativas e 14 cadastradas")).toBeNull();
    setup();
    fireEvent.click(screen.getAllByRole("button", { name: "Tentar de novo" })[0]);
    await waitFor(() => expect(screen.getByText("De 11 ativas e 14 cadastradas")).toBeInTheDocument());
  });

  it("se só os números de venda falham, sellers e clientes continuam na tela", async () => {
    setup({ get_admin_overview_metrics: true });
    renderTab();
    expect(await screen.findByText("Marina")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Formas de pagamento" }));
    expect(await screen.findByText("Não foi possível carregar as formas de pagamento.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText("De 11 ativas e 14 cadastradas")).toBeInTheDocument();
  });

  it("paginar não apaga os números: o dado anterior fica até a página nova chegar", async () => {
    let release: (v: Res) => void = () => {};
    setup({}, () => detail());
    renderTab();
    await screen.findByText("Marina");
    rpc.mockImplementation((name: string, args: { _page: number }) => {
      if (name !== "get_admin_analytics_detail") return answer({ data: overview, error: null });
      if (args._page === 1) return answer(new Promise<Res>((r) => { release = r; }));
      return answer({ data: detail(), error: null });
    });
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    expect(screen.getByText("De 11 ativas e 14 cadastradas")).toBeInTheDocument();
    expect(screen.getByText("Marina")).toBeInTheDocument();
    release({ data: detail({ page: 1, sellers: [seller({ user_id: "00000000-0000-4000-8000-0000000000a9", name: "Bia" })] }), error: null });
    expect(await screen.findByText("Bia")).toBeInTheDocument();
    expect(screen.getByText("De 11 ativas e 14 cadastradas")).toBeInTheDocument();
  });

  it("a linha abre a ficha completa do seller (não mais a ficha reduzida)", async () => {
    setup();
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir ficha de Marina" }));
    expect(await screen.findByText("ficha completa 00000000-0000-4000-8000-0000000000a1")).toBeInTheDocument();
  });

  it("ocorrências: o número do topo leva à aba, com a data usada em cada tipo", async () => {
    setup();
    renderTab();
    await screen.findByText("Marina");
    fireEvent.click(screen.getByRole("button", { name: /^Ocorrências 3/ }));
    expect(await screen.findByText("Reembolsos efetivados")).toBeInTheDocument();
    expect(screen.getByText("Pela data de abertura; é reclamação, não perda confirmada")).toBeInTheDocument();
    expect(screen.getByText("1 conta")).toBeInTheDocument();
  });
});
