/* Métricas financeiras: formato das RPCs e regras puras da tela (testadas em src/test/financial-metrics-panel.test.tsx). */

export interface MethodRow { method: string; count: number; gross: number; fee: number; fee_percent: number; fee_fixed: number; acquirer_fee: number }
export interface Metrics {
  totals: { count: number; all_count: number; conversion: number; gross: number; platform_fee: number; fee_percent: number; fee_fixed: number; acquirer_fee: number; seller_net: number; discounts: number; platform_profit: number };
  methods: MethodRow[];
  daily: { day: string; gross: number; fee: number; profit: number; count: number }[];
  outflows: { refunds: number; chargebacks: number; dispute_holds: number; dispute_releases: number; adjust_credit: number; adjust_debit: number; med_lost: number; med_open: number; dispute_fees: number };
  withdrawals: { paid_count: number; paid_amount: number; fee: number; pending_count: number; pending_amount: number; rejected_count: number };
  /**
   * O que cada número cobre (servidor novo). Com adquirente escolhida: `withdrawals = "all_acquirers"` (saque não tem
   * adquirente) e o lucro não soma taxa de saque (`profit_includes_withdrawal_fees = false`). Ausente = servidor antigo.
   */
  scope?: { acquirer: string | null; withdrawals: "filtered" | "all_acquirers"; profit_includes_withdrawal_fees: boolean };
}
export interface Series {
  days: { day: string; entradas: number; saidas: number; taxas: number; custo_adquirente: number }[];
  sellers: { seller: string; name: string; entradas: number; taxas: number; vendas: number }[];
  /** `false` com adquirente escolhida: as saídas do gráfico ficam sem os saques. Ausente = servidor antigo. */
  withdrawals_included?: boolean;
}

export const METHOD_LABEL: Record<string, string> = { pix: "Pix", card: "Cartão", credit_card: "Cartão", boleto: "Boleto", outro: "Outro" };
export const methodLabel = (m: string) => METHOD_LABEL[m] ?? m;

/** "2026-11-24" a partir da data local do calendário (os atalhos do período montam a data de São Paulo como data local). */
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** "24/11/2026" */
export const dayLabel = (day: string) => day.split("-").reverse().join("/");

/** Sem venda nenhuma no período: vale só para o que depende de venda (entradas, gráfico, tabelas). Saques, reembolsos e ajustes continuam. */
export const noSales = (m: Metrics) => m.totals.all_count === 0 && m.methods.length === 0;

/** Total das saídas: reembolsos + chargebacks + MED perdido (o sinal do lançamento não importa aqui). */
export const outflowTotal = (m: Metrics) => Math.abs(m.outflows.refunds) + Math.abs(m.outflows.chargebacks) + Math.abs(m.outflows.med_lost);

/** Com adquirente escolhida, o servidor diz que os saques são de todas as adquirentes. */
export const withdrawalsAllAcquirers = (m: Metrics, byAcquirer: boolean) => (m.scope ? m.scope.withdrawals === "all_acquirers" : byAcquirer);

/**
 * O que a tela chama de resultado. Sem filtro de adquirente é o "Lucro da plataforma" do servidor (taxas − custo da
 * adquirente + taxas de saque + taxas de disputa). Com adquirente escolhida e o servidor novo (`scope`), o lucro dele
 * já vem sem a taxa de saque e com as disputas daquela adquirente. Servidor antigo com adquirente: saques e disputas
 * não seguiam o filtro, então a tela mostra só a margem de taxas.
 */
export function result(m: Metrics, byAcquirer: boolean): { label: string; value: number; hint: string } {
  if (byAcquirer && m.scope && !m.scope.profit_includes_withdrawal_fees) return { label: "Lucro da plataforma", value: m.totals.platform_profit, hint: "Taxas − custo e disputas, sem taxa de saque" };
  if (byAcquirer) return { label: "Margem de taxas", value: m.totals.platform_fee - m.totals.acquirer_fee, hint: "Taxas menos o custo desta adquirente" };
  return { label: "Lucro da plataforma", value: m.totals.platform_profit, hint: "Taxas − custo, mais saques e disputas" };
}

export interface TableRow { key: string; label: string; sub?: string; sales: number; gross: number; fees: number; cost: number | null; margin: number | null; sellerId?: string }

/** Por dia, do mais novo para o mais antigo. */
export const dailyRows = (m: Metrics): TableRow[] => [...m.daily].sort((a, b) => b.day.localeCompare(a.day)).map((d) => ({
  key: d.day, label: dayLabel(d.day), sales: d.count, gross: d.gross, fees: d.fee, cost: d.fee - d.profit, margin: d.profit,
}));
export const methodRows = (m: Metrics): TableRow[] => [...m.methods].sort((a, b) => b.gross - a.gross).map((r) => ({
  key: r.method, label: methodLabel(r.method), sales: r.count, gross: r.gross, fees: r.fee, cost: r.acquirer_fee, margin: r.fee - r.acquirer_fee,
}));
/** Os 10 maiores do período (a função devolve só esses, sem custo por seller). */
export const sellerRows = (s: Series): TableRow[] => [...s.sellers].sort((a, b) => b.entradas - a.entradas).map((r) => ({
  key: r.seller, sellerId: r.seller, label: r.name, sales: r.vendas, gross: r.entradas, fees: r.taxas, cost: null, margin: null,
}));

const num = (v: number) => v.toFixed(2).replace(".", ",");
const cell = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** CSV da visão aberta, com ponto e vírgula e vírgula decimal (abre direto no Excel em português). */
export function metricsCsv(first: string, rows: TableRow[]): string {
  const withCost = rows.some((r) => r.cost !== null);
  const head = [first, "Vendas", "Volume", "Taxas", ...(withCost ? ["Custo da adquirente", "Margem de taxas"] : [])];
  const lines = rows.map((r) => [cell(r.label), String(r.sales), num(r.gross), num(r.fees), ...(withCost ? [num(r.cost ?? 0), num(r.margin ?? 0)] : [])].join(";"));
  return `\uFEFF${[head.join(";"), ...lines].join("\n")}`;
}
