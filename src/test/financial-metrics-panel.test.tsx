import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
// recharts precisa de medidas de layout que o jsdom não tem: o gráfico vira um marcador; a consulta da série é a real
vi.mock("@/features/admin-finance/FinancialCharts", async (orig) => ({ ...(await orig<typeof import("@/features/admin-finance/FinancialCharts")>()), FinancialChart: () => <div>grafico</div> }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({
  SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog" aria-label="Ficha do seller">ficha {userId}</div> : null),
}));

import { todayInSaoPaulo } from "@/components/period/periodMeta";
import { presetRange } from "@/pages/admin/adminNav";
import { FinancialMetricsPanel, MAX_RANGE_DAYS, brDay, rangeToIso, resolveRange } from "@/features/admin-finance/FinancialMetricsPanel";
import { dailyRows, methodRows, metricsCsv, noSales, outflowTotal, result, sellerRows, withdrawalsAllAcquirers, type Metrics } from "@/features/admin-finance/financialMetricsModel";

const metrics: Metrics = {
  totals: { count: 52, all_count: 80, conversion: 65, gross: 18400, platform_fee: 1288, fee_percent: 1012, fee_fixed: 276, acquirer_fee: 410.5, seller_net: 17112, discounts: 320, platform_profit: 953.5 },
  methods: [{ method: "credit_card", count: 12, gross: 4200, fee: 294, fee_percent: 231, fee_fixed: 63, acquirer_fee: 130.5 }, { method: "pix", count: 40, gross: 14200, fee: 994, fee_percent: 781, fee_fixed: 213, acquirer_fee: 280 }],
  daily: [{ day: "2026-11-23", gross: 1200, fee: 84, profit: 60, count: 4 }, { day: "2026-11-24", gross: 2100, fee: 147, profit: 99, count: 7 }],
  outflows: { refunds: 97, chargebacks: 197, dispute_holds: 0, dispute_releases: 0, adjust_credit: 50, adjust_debit: 20, med_lost: 197, med_open: 150, dispute_fees: 30 },
  withdrawals: { paid_count: 4, paid_amount: 4000, fee: 20, pending_count: 1, pending_amount: 1200, rejected_count: 0 },
};
const zeroSales: Metrics = { ...metrics, totals: { ...metrics.totals, count: 0, all_count: 0, conversion: 0, gross: 0, platform_fee: 0, fee_percent: 0, fee_fixed: 0, acquirer_fee: 0, seller_net: 0, discounts: 0, platform_profit: 20 }, methods: [], daily: [] };
const series = { days: [{ day: "2026-11-24", entradas: 2100, saidas: 0, taxas: 147, custo_adquirente: 48 }], sellers: [{ seller: "a1", name: "Marina Duarte", entradas: 8120, taxas: 568, vendas: 42 }, { seller: "a2", name: "Loja do Caio", entradas: 15400, taxas: 1078, vendas: 90 }] };

let reply: () => { data: unknown; error: unknown };
const setup = (metricsReply: () => { data: unknown; error: unknown }) => { reply = metricsReply; };
const renderPanel = (props: { allowSellerFilter?: boolean } = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FinancialMetricsPanel {...props} /></QueryClientProvider>);
};
const metricCalls = () => rpc.mock.calls.filter((c) => c[0] === "get_financial_metrics");

beforeEach(() => {
  rpc.mockReset();
  reply = () => ({ data: metrics, error: null });
  rpc.mockImplementation((name: string) => {
    if (name === "list_acquirers_basic") return Promise.resolve({ data: [{ id: "aq1", name: "Adquirente Alfa", is_active: true }], error: null });
    if (name === "get_financial_series") return Promise.resolve({ data: series, error: null });
    return Promise.resolve(reply());
  });
});
afterEach(() => vi.useRealTimers());

describe("período das métricas financeiras", () => {
  it("brDay usa a data de São Paulo: 23h30 em Brasília ainda é o mesmo dia (em UTC já seria o dia seguinte)", () => {
    expect(brDay(new Date("2026-11-26T02:30:00Z"))).toBe("2026-11-25");
    expect(brDay(new Date("2026-11-25T03:00:00Z"))).toBe("2026-11-25");
    expect(brDay(new Date("2026-11-25T02:59:00Z"))).toBe("2026-11-24");
  });

  it("resolveRange fecha o dia final (exclusivo no dia seguinte) no fuso -03:00", () => {
    expect(resolveRange("2026-11-25", "2026-11-25")).toEqual({ error: null, s: "2026-11-25T03:00:00.000Z", e: "2026-11-26T03:00:00.000Z" });
  });

  it("recusa período invertido, vazio e maior que o limite do banco", () => {
    expect(resolveRange("2026-11-25", "2026-11-24").error).toMatch(/igual ou depois/);
    expect(resolveRange("", "2026-11-24").error).toMatch(/Escolha/);
    expect(resolveRange("2025-01-01", "2026-11-25").error).toBe(`O período máximo é de ${MAX_RANGE_DAYS} dias.`);
    expect(resolveRange("2025-10-22", "2026-11-25").error).toBeNull();
    expect(resolveRange("2025-10-21", "2026-11-25").error).toBe(`O período máximo é de ${MAX_RANGE_DAYS} dias.`);
  });

  it("às 23h30 de Brasília, 'Hoje' pergunta pelo dia de hoje e não pelo de amanhã", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T02:30:00Z"));
    expect(rangeToIso(presetRange("today", todayInSaoPaulo()))).toMatchObject({ s: "2026-11-25T03:00:00.000Z", e: "2026-11-26T03:00:00.000Z" });
  });

  it("o atalho é recalculado a cada leitura: aberta de um dia para o outro, a tela pergunta pelo dia novo", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T15:00:00Z"));
    renderPanel();
    await waitFor(() => expect(metricCalls().length).toBeGreaterThan(0));
    // 30 dias = hoje e os 29 antes, dias de São Paulo
    expect(metricCalls()[0][1]).toMatchObject({ _from: "2026-10-27T03:00:00.000Z", _to: "2026-11-26T03:00:00.000Z" });
  });
});

describe("regras dos números", () => {
  it("sem filtro de adquirente o resultado é o lucro do servidor; com filtro é a margem de taxas daquela adquirente", () => {
    expect(result(metrics, false)).toMatchObject({ label: "Lucro da plataforma", value: 953.5 });
    expect(result(metrics, true)).toMatchObject({ label: "Margem de taxas", value: 877.5 });
    // servidor com `scope`: com adquirente, o lucro dele já vem sem taxa de saque
    const scoped: Metrics = { ...metrics, totals: { ...metrics.totals, platform_profit: 900 }, scope: { acquirer: "aq1", withdrawals: "all_acquirers", profit_includes_withdrawal_fees: false } };
    expect(result(scoped, true)).toEqual({ label: "Lucro da plataforma", value: 900, hint: "Taxas − custo e disputas, sem taxa de saque" });
    expect(withdrawalsAllAcquirers(scoped, true)).toBe(true);
    expect(withdrawalsAllAcquirers({ ...metrics, scope: { acquirer: null, withdrawals: "filtered", profit_includes_withdrawal_fees: true } }, false)).toBe(false);
    expect(withdrawalsAllAcquirers(metrics, true)).toBe(true);
  });

  it("saídas somam reembolsos, chargebacks e MED perdido; 'sem venda' só olha venda", () => {
    expect(outflowTotal(metrics)).toBe(491);
    expect(outflowTotal({ ...metrics, outflows: { ...metrics.outflows, refunds: -97 } })).toBe(491);
    expect(noSales(metrics)).toBe(false);
    expect(noSales(zeroSales)).toBe(true);
  });

  it("tabelas: dias do mais novo para o mais antigo, formas pela maior, sellers pela maior entrada", () => {
    expect(dailyRows(metrics).map((r) => r.label)).toEqual(["24/11/2026", "23/11/2026"]);
    expect(dailyRows(metrics)[0]).toMatchObject({ fees: 147, cost: 48, margin: 99 });
    expect(methodRows(metrics).map((r) => r.label)).toEqual(["Pix", "Cartão"]);
    expect(methodRows(metrics)[0]).toMatchObject({ margin: 714 });
    expect(sellerRows(series).map((r) => r.label)).toEqual(["Loja do Caio", "Marina Duarte"]);
    expect(sellerRows(series)[0]).toMatchObject({ cost: null, sellerId: "a2" });
  });

  it("CSV com ponto e vírgula e vírgula decimal; sem custo por seller não há coluna de custo", () => {
    const csv = metricsCsv("Dia", dailyRows(metrics));
    expect(csv.split("\n")[0]).toBe("\uFEFFDia;Vendas;Volume;Taxas;Custo da adquirente;Margem de taxas");
    expect(csv.split("\n")[1]).toBe("24/11/2026;7;2100,00;147,00;48,00;99,00");
    expect(metricsCsv("Seller", sellerRows(series)).split("\n")[0]).toBe("\uFEFFSeller;Vendas;Volume;Taxas");
  });
});

describe("FinancialMetricsPanel", () => {
  it("quatro números, o extrato com o recorte de cada linha e a tabela por dia", async () => {
    renderPanel();
    expect(await screen.findByText("52 aprovadas de 80 tentativas")).toBeInTheDocument();
    expect(screen.getByText("Lucro da plataforma")).toBeInTheDocument();
    const stats = screen.getByRole("group", { name: "Números do período" });
    expect(within(stats).getByText(/^R\$\s953,50$/)).toBeInTheDocument();
    expect(within(stats).getByText(/^R\$\s491,00$/)).toBeInTheDocument();
    expect(within(stats).getByText("52 aprovadas de 80 tentativas")).toBeInTheDocument();
    expect(screen.getByText(/^R\$\s4\.000,00 em 4 saques$/)).toBeInTheDocument();
    expect(screen.getByText(/^R\$\s1\.200,00 em 1 saque$/)).toBeInTheDocument();
    expect(screen.getByText("MED em aberto hoje")).toBeInTheDocument();
    expect(screen.getByText("24/11/2026")).toBeInTheDocument();
  });

  it("período sem venda: a tabela diz isso, mas saques, reembolsos e ajustes continuam na tela", async () => {
    setup(() => ({ data: zeroSales, error: null }));
    rpc.mockImplementation((name: string) => Promise.resolve(name === "get_financial_series" ? { data: { days: [], sellers: [] }, error: null } : name === "list_acquirers_basic" ? { data: [], error: null } : reply()));
    renderPanel();
    expect(await screen.findByText("Nenhuma venda neste período")).toBeInTheDocument();
    expect(screen.getByText("Nenhuma venda no período")).toBeInTheDocument();
    expect(screen.getByText(/^R\$\s4\.000,00 em 4 saques$/)).toBeInTheDocument();
    expect(screen.getByText("Reembolsos")).toBeInTheDocument();
  });

  it("as três visões da tabela; por seller a linha abre a ficha", async () => {
    renderPanel();
    await screen.findByText("24/11/2026");
    fireEvent.click(screen.getByRole("tab", { name: "Por forma de pagamento" }));
    expect(screen.getByText("Pix")).toBeInTheDocument();
    expect(screen.getByText("Cartão")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Por seller" }));
    expect(screen.queryByRole("columnheader", { name: "Custo da adquirente" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir ficha de Loja do Caio" }));
    expect(screen.getByRole("dialog", { name: "Ficha do seller" })).toHaveTextContent("ficha a2");
  });

  it("filtro de seller busca no servidor; no painel do sócio ele não aparece", async () => {
    renderPanel({ allowSellerFilter: false });
    await screen.findByText("Lucro da plataforma");
    expect(screen.queryByRole("button", { name: "Filtrar por seller" })).toBeNull();
  });

  it("se o banco falha, mostra o erro com 'Tentar de novo' e se recupera", async () => {
    setup(() => ({ data: null, error: { message: "not authorized" } }));
    renderPanel();
    expect(await screen.findByText("Não foi possível carregar as métricas.")).toBeInTheDocument();
    expect(screen.queryByText("Lucro da plataforma")).toBeInTheDocument(); // o rótulo fica, o valor não
    expect(screen.getAllByText("Indisponível").length).toBeGreaterThan(0);
    setup(() => ({ data: metrics, error: null }));
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("24/11/2026")).toBeInTheDocument();
  });

  it("com adquirente escolhida: aviso do escopo, saques de todas as adquirentes e lucro do servidor sem taxa de saque", async () => {
    const scoped = (acq: unknown): Metrics => (acq
      ? { ...metrics, totals: { ...metrics.totals, platform_profit: 900 }, scope: { acquirer: String(acq), withdrawals: "all_acquirers", profit_includes_withdrawal_fees: false } }
      : { ...metrics, scope: { acquirer: null, withdrawals: "filtered", profit_includes_withdrawal_fees: true } });
    rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
      if (name === "list_acquirers_basic") return Promise.resolve({ data: [{ id: "aq1", name: "Adquirente Alfa", is_active: true }], error: null });
      if (name === "get_financial_series") return Promise.resolve({ data: { ...series, withdrawals_included: !args._acquirer }, error: null });
      return Promise.resolve({ data: scoped(args._acquirer), error: null });
    });
    renderPanel();
    await screen.findByText("24/11/2026");
    expect(screen.getByText("Taxas de saque")).toBeInTheDocument();
    expect(screen.queryByText(/os saques são de todas as adquirentes/)).toBeNull();
    const proto = Element.prototype as unknown as { hasPointerCapture?: () => boolean; releasePointerCapture?: () => void; scrollIntoView?: () => void };
    proto.hasPointerCapture ??= () => false; proto.releasePointerCapture ??= () => undefined; proto.scrollIntoView ??= () => undefined;
    await act(async () => { fireEvent.keyDown(screen.getByRole("combobox", { name: "Filtrar por adquirente" }), { key: "Enter" }); });
    await act(async () => { fireEvent.keyDown(await screen.findByRole("option", { name: "Adquirente Alfa" }), { key: "Enter" }); });
    await waitFor(() => expect(metricCalls().at(-1)?.[1]).toMatchObject({ _acquirer: "aq1" }));
    expect(await screen.findByText("Com adquirente escolhida, os saques são de todas as adquirentes e o lucro não soma a taxa de saque.")).toBeInTheDocument();
    const stats = screen.getByRole("group", { name: "Números do período" });
    await waitFor(() => expect(within(stats).getByText(/^R\$\s900,00$/)).toBeInTheDocument());
    expect(within(stats).getByText("Lucro da plataforma")).toBeInTheDocument();
    expect(screen.getByText("Taxas de saque (todas as adquirentes)")).toBeInTheDocument();
    expect(screen.getByText("Saques pagos (todas as adquirentes)")).toBeInTheDocument();
    // a taxa de disputa agora segue a adquirente
    expect(screen.getByText("Taxas de disputa")).toBeInTheDocument();
    expect(screen.getByText(/já vêm sem o que foi devolvido/)).toBeInTheDocument();
  });

  it("gráfico: 'Saídas' diz se os saques entraram (`withdrawals_included`)", async () => {
    const { FinancialChart: RealChart } = await vi.importActual<typeof import("@/features/admin-finance/FinancialCharts")>("@/features/admin-finance/FinancialCharts");
    const q = (withdrawals?: boolean) => ({ data: { ...series, ...(withdrawals === undefined ? {} : { withdrawals_included: withdrawals }) }, isError: false, isPending: false, isFetching: false, refetch: vi.fn() }) as never;
    const client = new QueryClient();
    const { rerender } = render(<QueryClientProvider client={client}><RealChart q={q(false)} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Saídas" }));
    expect(screen.getByText(/Os saques ficam de fora: não têm adquirente\./)).toBeInTheDocument();
    rerender(<QueryClientProvider client={client}><RealChart q={q(true)} /></QueryClientProvider>);
    expect(screen.getByText(/Reembolsos, chargebacks, MED perdido e saques pagos\./)).toBeInTheDocument();
    // servidor antigo: sem "Saídas" (a soma antiga estava errada)
    rerender(<QueryClientProvider client={client}><RealChart q={q(undefined)} /></QueryClientProvider>);
    expect(screen.queryByRole("button", { name: "Saídas" })).toBeNull();
    expect(screen.getByText("Entradas por dia")).toBeInTheDocument();
  });

  it("um botão de atualizar a menos: o painel não tem o seu (o cabeçalho já relê as consultas)", async () => {
    renderPanel();
    await screen.findByText("Lucro da plataforma");
    expect(screen.queryByRole("button", { name: /Atualizar/ })).toBeNull();
  });
});
