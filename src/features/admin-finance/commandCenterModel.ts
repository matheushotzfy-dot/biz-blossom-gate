import { z } from "zod";
import { percent } from "@/features/admin-ui/base";
import { waitingLabel } from "./format";
import { dateKey } from "./overviewModel";

const count = z.coerce.number().finite().nonnegative();
const deliveries = z.object({ delivered: count, failed: count, pending: count });
export const commandCenterSchema = z.object({
  withdrawals: z.object({ count, amount: count, oldest: z.string().nullable() }),
  kyc: count, med: count, chargebacks: count, refunds: count, support: count, error_count: count,
  errors: z.array(z.object({ id: z.string(), error_type: z.string(), message: z.string(), created_at: z.string() })),
  fraud: z.array(z.object({ id: z.string(), block_type: z.string(), block_reason: z.string(), matched_value: z.string().nullable(), created_at: z.string() })),
  webhooks: deliveries, apps: deliveries,
  risky_sellers: z.array(z.object({ user_id: z.string(), name: z.string(), approved: count, bad: count, volume: count, rate: count })),
  checked_at: z.string(),
});
export type CommandCenter = z.infer<typeof commandCenterSchema>;
export type CcError = CommandCenter["errors"][number];
export type CcFraud = CommandCenter["fraud"][number];
export type CcRisky = CommandCenter["risky_sellers"][number];

export function validateCommandSearch(raw: string): string {
  const query = raw.trim();
  if (query.length < 3 || query.length > 120) throw new Error("Digite entre 3 e 120 caracteres");
  return query;
}

/** Os 8 primeiros caracteres do código, como as listas mostram: a busca do servidor só aceita o código inteiro. */
export const isShortCode = (raw: string): boolean => /^[0-9a-f]{8}$/i.test(raw.trim());

/**
 * Limites do período em dias de Brasília (o Brasil não tem horário de verão desde 2019: −03:00 fixo).
 * Antes ia a meia-noite do navegador, e fora de UTC−3 "sellers em risco" cobria horas diferentes dos números.
 */
export function saoPauloBounds(range: { from: Date; to: Date }): { from: string; to: string } {
  return { from: `${dateKey(range.from)}T00:00:00-03:00`, to: `${dateKey(range.to)}T23:59:59.999-03:00` };
}

/** Onde o alerta se resolve: outra tela do admin ou uma aba desta. */
export type AlertTarget = { kind: "tab"; tab: string; label: string } | { kind: "view"; view: "deliveries" | "errors"; label: string; deliveries?: "webhook" | "app" };

export interface CcAlert {
  id: "approval" | "chargeback" | "withdrawal" | "webhooks" | "apps" | "errors";
  tone: "warn" | "bad";
  label: string;
  /** O número que disparou o alerta. */
  detail: string;
  /** A regra, escrita para quem lê a ficha. */
  rule: string;
  target: AlertTarget;
}

/** Números do período que entram nos alertas de conversão e chargeback. `null` = não carregaram. */
export interface AlertMetrics { sales: number; attempts: number; chargebacks: number }

export const APPROVAL_MIN_ATTEMPTS = 20;
export const APPROVAL_MIN_PCT = 55;
export const CHARGEBACK_MAX_PCT = 1;
export const WITHDRAWAL_MAX_HOURS = 24;

const n = (v: number, one: string, many: string) => `${v.toLocaleString("pt-BR")} ${v === 1 ? one : many}`;

/**
 * Alertas de anomalia, com os mesmos limites de antes. Mudou a base do chargeback: agora é sobre as vendas
 * PAGAS do período (como a ficha do seller), não sobre todas as tentativas (Pix expirado e recusa diluíam a conta
 * e o alerta disparava tarde).
 */
export function buildAlerts(ops: CommandCenter, metrics: AlertMetrics | null, now = Date.now()): CcAlert[] {
  const list: CcAlert[] = [];
  if (metrics && metrics.attempts >= APPROVAL_MIN_ATTEMPTS) {
    const rate = (metrics.sales / metrics.attempts) * 100;
    if (rate < APPROVAL_MIN_PCT) list.push({
      id: "approval", tone: "bad", label: `Conversão abaixo de ${APPROVAL_MIN_PCT}%`,
      detail: `${percent(rate)} das tentativas do período viraram venda paga (${n(metrics.sales, "paga", "pagas")} de ${metrics.attempts.toLocaleString("pt-BR")})`,
      rule: `Dispara com ${APPROVAL_MIN_ATTEMPTS} ou mais tentativas no período e menos de ${APPROVAL_MIN_PCT}% pagas.`,
      target: { kind: "tab", tab: "transactions", label: "Abrir Transações" },
    });
  }
  if (metrics && metrics.chargebacks > 0) {
    const rate = metrics.sales > 0 ? (metrics.chargebacks / metrics.sales) * 100 : Infinity;
    if (rate > CHARGEBACK_MAX_PCT) list.push({
      id: "chargeback", tone: "bad", label: `Chargeback acima de ${CHARGEBACK_MAX_PCT}%`,
      detail: metrics.sales > 0
        ? `${percent(rate, 2)} das vendas pagas do período (${n(metrics.chargebacks, "chargeback", "chargebacks")})`
        : `${n(metrics.chargebacks, "chargeback", "chargebacks")} no período, sem venda paga no mesmo período`,
      rule: `Chargebacks abertos no período divididos pelas vendas pagas do período, acima de ${CHARGEBACK_MAX_PCT}%.`,
      target: { kind: "tab", tab: "chargeback", label: "Abrir chargebacks" },
    });
  }
  const oldest = ops.withdrawals.oldest ? Date.parse(ops.withdrawals.oldest) : NaN;
  if (ops.withdrawals.count > 0 && Number.isFinite(oldest) && now - oldest > WITHDRAWAL_MAX_HOURS * 3_600_000) list.push({
    id: "withdrawal", tone: "warn", label: `Saque parado há mais de ${WITHDRAWAL_MAX_HOURS} h`,
    detail: `O pedido mais antigo foi feito ${waitingLabel(ops.withdrawals.oldest as string, now)}`,
    rule: `Dispara quando um pedido de saque espera mais de ${WITHDRAWAL_MAX_HOURS} horas na fila.`,
    target: { kind: "tab", tab: "withdrawals", label: "Abrir Saques" },
  });
  if (ops.webhooks.failed > 0) list.push({
    id: "webhooks", tone: "warn", label: "Webhooks com falha",
    detail: `${n(ops.webhooks.failed, "entrega esgotou", "entregas esgotaram")} as tentativas nas últimas 24 h`,
    rule: "Dispara com qualquer entrega de webhook para um seller que falhou de vez nas últimas 24 horas.",
    target: { kind: "view", view: "deliveries", deliveries: "webhook", label: "Ver entregas" },
  });
  if (ops.apps.failed > 0) list.push({
    id: "apps", tone: "warn", label: "Integrações com falha",
    detail: `${n(ops.apps.failed, "evento não foi entregue", "eventos não foram entregues")} nas últimas 24 h`,
    rule: "Dispara com qualquer evento de integração (UTMify, Z-API e outras) que falhou de vez nas últimas 24 horas.",
    target: { kind: "view", view: "deliveries", deliveries: "app", label: "Ver entregas" },
  });
  if (ops.error_count > 0) list.push({
    id: "errors", tone: "warn", label: "Erros sem resolver",
    detail: `${n(ops.error_count, "registro aberto", "registros abertos")} no log de erros`,
    rule: "Dispara com qualquer erro ainda não marcado como resolvido.",
    target: { kind: "view", view: "errors", label: "Ver erros" },
  });
  return list;
}

/* ───────────── Entregas com falha (webhooks e integrações) ───────────── */

export type DeliveryKind = "webhook" | "app";
export interface FailedDelivery {
  id: string;
  kind: DeliveryKind;
  event: string;
  status: string;
  attempt: number;
  response_status: number | null;
  response_body: string | null;
  error: string | null;
  created_at: string;
  next_retry_at: string | null;
  user_id: string;
  transaction_id: string | null;
  /** Webhook: endereço configurado. Integração: nome do app. */
  target: string | null;
  seller: string | null;
}

const APP_NAME: Record<string, string> = { utmify: "UTMify", zapi: "Z-API", notazz: "Notazz", spedy: "Spedy" };
export const appName = (raw: string | null | undefined): string | null => (raw ? APP_NAME[raw.toLowerCase()] ?? raw : null);
export const deliveryStatus = (s: string): string => (s === "exhausted" ? "Tentativas esgotadas" : s === "failed" ? "Falhou" : s);
/** "HTTP 404" quando o destino respondeu; senão o erro de rede (curto). */
export function deliveryAnswer(d: Pick<FailedDelivery, "response_status" | "error">): string {
  if (d.response_status) return `Respondeu HTTP ${d.response_status}`;
  if (d.error) return d.error.length > 60 ? `${d.error.slice(0, 57)}...` : d.error;
  return "Sem resposta";
}
