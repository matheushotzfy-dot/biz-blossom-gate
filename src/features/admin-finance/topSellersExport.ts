import type { AnalyticsSeller } from "./analyticsModel";
import { accountStatus } from "./sellersModel";

const NUMBER = /^-?\d+(?:[.,]\d+)?$/;

/** Célula de CSV: aspas e, quando o texto parece fórmula ("=", "+", "@", "-"), um apóstrofo na frente. Número negativo não é fórmula. */
export function csvCell(value: string | number): string {
  const text = String(value);
  const safe = /^[\s]*[=+@-]/.test(text) && !NUMBER.test(text.trim()) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Número com vírgula decimal, como o Excel em português lê ("1234,50"). */
export const csvNumber = (value: number, digits = 2): string => (Number.isFinite(value) ? value : 0).toFixed(digits).replace(".", ",");

export function topSellersCSV(rows: AnalyticsSeller[], from: string, to: string, offset = 0): string {
  const header = ["Posição", "Início", "Fim", "Seller ID", "Seller", "E-mail", "Situação", "Vendas", "Tentativas", "Volume aprovado", "Clientes", "Ticket médio", "Conversão %", "Taxas", "Custo adquirente", "Resultado taxas", "Reembolsos", "Valor reembolso", "Chargebacks", "Valor chargeback", "MED PIX", "Valor MED PIX"];
  const values = rows.map((s, index) => [offset + index + 1, from, to, s.user_id, s.name, s.email, s.account_status ? accountStatus(s.account_status).label : "", s.sales, s.attempts, csvNumber(s.volume), s.clients, csvNumber(s.sales ? s.volume / s.sales : 0), csvNumber(s.attempts ? s.sales / s.attempts * 100 : 0), csvNumber(s.fees), csvNumber(s.acquirer), csvNumber(s.fees - s.acquirer), s.refunds, csvNumber(s.refund_amount), s.chargebacks, csvNumber(s.chargeback_amount), s.med, csvNumber(s.med_amount)]);
  return "\uFEFF" + [header, ...values].map(row => row.map(csvCell).join(";")).join("\r\n");
}
