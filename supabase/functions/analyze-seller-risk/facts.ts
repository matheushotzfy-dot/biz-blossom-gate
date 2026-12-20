/**
 * O que a análise de risco manda para o modelo. Funções puras (sem Deno) para o vitest importar.
 * Regra: só números e situações. Nenhum texto escrito por pessoa (motivo de disputa, motivo de ajuste, resposta do
 * seller) e nenhum dado de comprador vai para a IA.
 */

export const PAID = ["approved", "paid", "completed"] as const;
export const CHARGEBACK = ["chargeback", "chargedback", "charged_back"] as const;
/** Teto da leitura de reserva (quando a soma no banco não está disponível). */
export const SALES_FALLBACK_CAP = 20000;
export const LIST_CAP = 300;

export interface SalesSummary {
  total: number;
  paid_count: number;
  paid_amount: number;
  refunded_count: number;
  refunded_amount: number;
  chargeback_count: number;
  disputed_count: number;
  by_method: { pix: number; credit_card: number; boleto: number };
  /** false quando a soma parou no teto e o período tem mais vendas do que as somadas. */
  complete: boolean;
}

export interface SaleRow { amount: unknown; status: unknown; payment_method: unknown; refunded_amount: unknown }
export interface DisputeRow { type?: unknown; status?: unknown; amount?: unknown; created_at?: unknown; resolved_at?: unknown; seller_response?: unknown; reason?: unknown }
export interface MovementRow { action?: unknown; actor_role?: unknown; amount?: unknown; balance_before?: unknown; balance_after?: unknown; created_at?: unknown; reason?: unknown }

const n = (v: unknown) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0; };
const round2 = (v: number) => Math.round(v * 100) / 100;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? null : String(v));
const has = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v);

/** Soma as vendas lidas (caminho de reserva). `complete` diz se a leitura chegou ao fim. */
export function summarizeSales(rows: SaleRow[], complete: boolean): SalesSummary {
  const paid = rows.filter((x) => has(PAID, x.status));
  return {
    total: rows.length,
    paid_count: paid.length,
    paid_amount: round2(paid.reduce((a, x) => a + n(x.amount), 0)),
    refunded_count: rows.filter((x) => x.status === "refunded" || n(x.refunded_amount) > 0).length,
    refunded_amount: round2(rows.reduce((a, x) => a + n(x.refunded_amount), 0)),
    chargeback_count: rows.filter((x) => has(CHARGEBACK, x.status)).length,
    disputed_count: rows.filter((x) => x.status === "disputed").length,
    by_method: {
      pix: rows.filter((x) => x.payment_method === "pix").length,
      credit_card: rows.filter((x) => x.payment_method === "credit_card").length,
      boleto: rows.filter((x) => x.payment_method === "boleto").length,
    },
    complete,
  };
}

/** Lê a resposta de `seller_risk_sales_summary` (números podem vir como texto). Nulo se o formato não bate. */
export function parseSalesSummary(raw: unknown): SalesSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!("total" in r) || !("paid_count" in r)) return null;
  const m = (r.by_method && typeof r.by_method === "object" ? r.by_method : {}) as Record<string, unknown>;
  return {
    total: n(r.total), paid_count: n(r.paid_count), paid_amount: round2(n(r.paid_amount)),
    refunded_count: n(r.refunded_count), refunded_amount: round2(n(r.refunded_amount)),
    chargeback_count: n(r.chargeback_count), disputed_count: n(r.disputed_count),
    by_method: { pix: n(m.pix), credit_card: n(m.credit_card), boleto: n(m.boleto) },
    complete: r.complete !== false,
  };
}

/** Disputa sem o motivo escrito e sem a resposta do seller (só se ele respondeu). */
export function disputeFact(d: DisputeRow) {
  return {
    type: str(d.type), status: str(d.status), amount: n(d.amount), created_at: str(d.created_at), resolved_at: str(d.resolved_at),
    seller_responded: typeof d.seller_response === "string" ? d.seller_response.trim() !== "" : d.seller_response != null,
  };
}

/** Movimento de saldo sem o motivo escrito. */
export function movementFact(a: MovementRow) {
  return {
    action: str(a.action), actor_role: str(a.actor_role), amount: n(a.amount),
    balance_before: a.balance_before == null ? null : n(a.balance_before), balance_after: a.balance_after == null ? null : n(a.balance_after),
    created_at: str(a.created_at),
  };
}

export interface FactsInput {
  from: string;
  to: string;
  account: { created_at: unknown; status: unknown; frozen: boolean };
  balance: unknown;
  sales: SalesSummary;
  disputes: DisputeRow[];
  disputesTotal: number | null;
  movements: MovementRow[];
  movementsTotal: number | null;
}

/** O pacote que vai para o modelo. */
export function buildRiskFacts(i: FactsInput) {
  const disputes = i.disputes.slice(0, LIST_CAP).map(disputeFact);
  const movements = i.movements.slice(0, LIST_CAP).map(movementFact);
  return {
    period: { from: i.from, to: i.to },
    account: { created_at: str(i.account.created_at), status: str(i.account.status), frozen: !!i.account.frozen },
    current_ledger_balance: n(i.balance),
    sales: i.sales,
    disputes,
    disputes_total: Math.max(i.disputesTotal ?? disputes.length, disputes.length),
    balance_movements: movements,
    balance_movements_total: Math.max(i.movementsTotal ?? movements.length, movements.length),
  };
}

/** Frase para o modelo saber quando a amostra é parcial. */
export function coverageNote(f: ReturnType<typeof buildRiskFacts>): string {
  const parts: string[] = [];
  if (!f.sales.complete) parts.push(`as vendas somadas são só as ${f.sales.total} primeiras do período`);
  if (f.disputes_total > f.disputes.length) parts.push(`a lista traz ${f.disputes.length} de ${f.disputes_total} disputas`);
  if (f.balance_movements_total > f.balance_movements.length) parts.push(`a lista traz ${f.balance_movements.length} de ${f.balance_movements_total} movimentos`);
  return parts.length ? `Atenção: ${parts.join("; ")}.` : "";
}
