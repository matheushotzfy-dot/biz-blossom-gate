import type { Tables } from "@/integrations/supabase/types";

type Withdrawal = Tables<"withdrawals">;

/** Aprovar/pagar saque por Pix ainda não existe: sem adquirente nada é pago (a plataforma falha fechada). */
export const PAYOUTS_AVAILABLE = false;

export const NEW_SELLER_DAYS = 30;
/** A partir daqui o saque é marcado como "valor alto" (filtro e etiqueta de alerta). */
export const HIGH_VALUE = 50_000;
export const MAX_ADJUSTMENT = 1_000_000;
const DAY_MS = 86_400_000;

/* ───────────── Situação e tipo ───────────── */

export type Tone = "neutral" | "good" | "warn" | "bad" | "info";

/** Situação de um saque. No cripto, "aprovado" quer dizer que o USDT foi enviado (o seller lê "Enviado"). */
export function statusOf(w: Pick<Withdrawal, "status" | "withdrawal_type">): { label: string; tone: Tone } {
  if (w.status === "pending") return { label: "Pendente", tone: "warn" };
  if (w.status === "approved") return { label: w.withdrawal_type === "crypto" ? "Enviado" : "Aprovado", tone: "good" };
  if (w.status === "rejected") return { label: "Recusado", tone: "bad" };
  return { label: w.status, tone: "neutral" };
}

export type WdType = "pix" | "pix_copy_paste" | "crypto";
export function typeOf(w: Pick<Withdrawal, "withdrawal_type" | "pix_copy_paste_code">): WdType {
  if (w.withdrawal_type === "crypto") return "crypto";
  if (w.withdrawal_type === "pix_copy_paste" || w.pix_copy_paste_code) return "pix_copy_paste";
  return "pix";
}
export const TYPE_LABEL: Record<WdType, string> = { pix: "Pix por chave", pix_copy_paste: "Pix copia e cola", crypto: "Cripto" };

export const PIX_KEY_LABEL: Record<string, string> = { email: "E-mail", cpf: "CPF", cnpj: "CNPJ", phone: "Telefone", celular: "Telefone", random: "Aleatória", evp: "Aleatória" };

/* ───────────── Alertas da fila ───────────── */

/** O que a tela sabe da conta do seller: bloqueio de saque, congelamento e situação do cadastro. */
export interface SellerState {
  /** Bloqueio de saque ativo (`seller_withdrawal_blocks`). */
  block: { reason: string; since: string | null } | null;
  accountStatus: string | null;
  frozen: boolean;
  balanceFrozen: boolean;
  createdAt: string | null;
}

export type AlertCode = "blocked" | "frozen" | "balance_frozen" | "account_closed" | "account_pending" | "high_value" | "new_seller" | "unknown_profile";
export interface Alert { code: AlertCode; label: string; tone: "bad" | "warn" }

const CLOSED = new Set(["blocked", "banned", "suspended", "frozen", "deleted"]);
const OK = new Set(["approved", "active"]);

/** Conta sem data de criação conhecida não é tratada como antiga: vira o alerta "Perfil não carregado". */
export function isNewSeller(createdAt: string | null | undefined, now = Date.now()): boolean {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return false;
  return (now - t) / DAY_MS < NEW_SELLER_DAYS;
}
export const isHighValue = (amount: number): boolean => Number(amount) >= HIGH_VALUE;

/**
 * Alertas de um saque pendente, do mais grave para o mais leve. `seller` indefinido = a leitura da conta ainda não
 * chegou (ou falhou): só valor e idade entram. `createdAt` vem do nome já carregado, quando a conta não veio.
 */
export function withdrawalAlerts(amount: number, seller: SellerState | undefined, createdAt: string | null | undefined, now = Date.now()): Alert[] {
  const out: Alert[] = [];
  if (seller?.block) out.push({ code: "blocked", label: "Saque bloqueado", tone: "bad" });
  if (seller?.frozen) out.push({ code: "frozen", label: "Conta congelada", tone: "bad" });
  if (seller?.balanceFrozen) out.push({ code: "balance_frozen", label: "Saldo congelado", tone: "bad" });
  const status = seller?.accountStatus ?? null;
  if (status && CLOSED.has(status)) out.push({ code: "account_closed", label: "Conta bloqueada", tone: "bad" });
  else if (status && !OK.has(status)) out.push({ code: "account_pending", label: "Cadastro não aprovado", tone: "warn" });
  if (isHighValue(amount)) out.push({ code: "high_value", label: "Valor alto", tone: "warn" });
  const born = seller?.createdAt ?? createdAt ?? null;
  if (!born) out.push({ code: "unknown_profile", label: "Perfil não carregado", tone: "warn" });
  else if (isNewSeller(born, now)) out.push({ code: "new_seller", label: "Seller novo", tone: "warn" });
  return out;
}

/**
 * Por que este saque não pode ser fechado agora (ou `null`). Bloqueio de saque o servidor recusa depois do envio;
 * conta e saldo congelados o servidor não confere, então a tela não deixa enviar: descongele primeiro em Sellers.
 */
export function payBlockReason(alerts: Alert[], seller: SellerState | undefined): string | null {
  if (alerts.some((a) => a.code === "blocked")) return `Os saques deste seller estão bloqueados para análise${seller?.block?.reason ? ` (${seller.block.reason})` : ""}. O servidor recusa o envio: não mande o USDT.`;
  if (alerts.some((a) => a.code === "frozen" || a.code === "balance_frozen")) return "A conta ou o saldo deste seller está congelado. Descongele em Sellers antes de enviar.";
  if (alerts.some((a) => a.code === "account_closed")) return "A conta deste seller está bloqueada. Não envie o USDT.";
  return null;
}

/* ───────────── Números da tela ───────────── */

export interface WithdrawalTotals {
  pendingCount: number; pendingAmount: number; oldestPending: string | null; flagged: number;
  paidCount: number; paidAmount: number; rejectedCount: number; fees: number;
}

/** Totais. "Taxas" = só saques aprovados (a taxa de um saque recusado volta ao seller). */
export function summarizeWithdrawals(rows: Pick<Withdrawal, "status" | "amount" | "fee_amount" | "created_at">[], flaggedOf: (row: number) => boolean = () => false): WithdrawalTotals {
  const t: WithdrawalTotals = { pendingCount: 0, pendingAmount: 0, oldestPending: null, flagged: 0, paidCount: 0, paidAmount: 0, rejectedCount: 0, fees: 0 };
  rows.forEach((w, i) => {
    const amount = Number(w.amount) || 0;
    if (w.status === "pending") {
      t.pendingCount += 1; t.pendingAmount += amount;
      if (!t.oldestPending || w.created_at < t.oldestPending) t.oldestPending = w.created_at;
      if (flaggedOf(i)) t.flagged += 1;
    } else if (w.status === "approved") {
      t.paidCount += 1; t.paidAmount += amount; t.fees += Number(w.fee_amount) || 0;
    } else if (w.status === "rejected") {
      t.rejectedCount += 1;
    }
  });
  return t;
}

/** Pendentes de qualquer data + decididos do período, sem repetir o mesmo saque. */
export function mergeById<T extends { id: string }>(...lists: T[][]): T[] {
  const seen = new Map<string, T>();
  for (const list of lists) for (const row of list) seen.set(row.id, row);
  return [...seen.values()];
}

/** Fila: pendentes do mais antigo para o mais novo (quem espera há mais tempo sai primeiro); o resto, do mais novo. */
export function sortQueue<T extends { created_at: string; status?: string; processed_at?: string | null }>(rows: T[], oldestFirst: boolean): T[] {
  const dir = oldestFirst ? 1 : -1;
  const at = (r: T) => (oldestFirst || r.status === "pending" ? r.created_at : r.processed_at || r.created_at);
  return [...rows].sort((a, b) => dir * (new Date(at(a)).getTime() - new Date(at(b)).getTime()));
}

export interface Adjustment { id: string; user_id: string; amount: number; type: string; reason: string; admin_user_id: string; created_at: string }

/* ───────────── Comprovante ───────────── */

/** Os mesmos formatos que o bucket `withdrawal-proofs` aceita. */
export const PROOF_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const MAX_PROOF_BYTES = 5 * 1024 * 1024;
export function proofProblem(file: Pick<File, "type" | "size">): string | null {
  if (!(PROOF_TYPES as readonly string[]).includes(file.type)) return "Envie o comprovante em PDF, JPG, PNG ou WebP.";
  if (file.size > MAX_PROOF_BYTES) return "O arquivo passa de 5 MB.";
  return null;
}

/* ───────────── Chave Pix do pedido ───────────── */

export interface PixKeyRow { id: string; key_type: string; key_value: string }

/** Só a chave do pedido. Sem ela (o seller apagou a chave depois de pedir) não oferece outra no lugar. */
export function keyOfWithdrawal(rows: PixKeyRow[], pixKeyId: string | null | undefined): PixKeyRow | null {
  if (!pixKeyId) return null;
  return rows.find((r) => r.id === pixKeyId) ?? null;
}

/** Mensagem do erro de revelar a chave: o limite do servidor tem nome próprio; o resto diz o que houve. */
export function revealErrorMessage(error: unknown, fallback: (e: unknown) => string): string {
  const msg = String((error as { message?: unknown })?.message ?? "").toLowerCase();
  if (msg.includes("rate limit")) return "Você revelou muitas chaves em pouco tempo (até 30 a cada 10 minutos). Espere alguns minutos e tente de novo.";
  if (msg.includes("admin only")) return "Só o administrador revela a chave Pix.";
  return fallback(error);
}

/* ───────────── Valores digitados ───────────── */

/** Valor digitado como "1.234,56" ou "1234.56" → número; null se não der para entender. */
export function parseAmount(input: string): number | null {
  const s = input.trim().replace(/\s/g, "").replace(/^R\$/i, "");
  if (!s) return null;
  const normalized = /,/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Percentual digitado ("12,5", "12.5", "10") entre 0 e 100, até 2 casas; null se não der para entender. */
export function parsePercent(input: string): number | null {
  const n = parseAmount(input.trim().replace(/%$/, ""));
  return n !== null && n <= 100 ? n : null;
}

export function validateAdjustment(input: { userId: string; amount: string; reason: string }): string | null {
  if (!input.userId) return "Escolha o seller.";
  const amount = parseAmount(input.amount);
  if (amount === null) return /^\d{1,3}(\.\d{3})+$/.test(input.amount.trim()) ? "Use vírgula nos centavos: 1.500,00." : "Informe o valor em reais, por exemplo 150,00.";
  if (amount <= 0) return "O valor precisa ser maior que zero.";
  if (amount > MAX_ADJUSTMENT) return "O valor máximo por ajuste é R$ 1.000.000,00.";
  if (input.reason.trim().length < 5) return "Explique o motivo em pelo menos 5 caracteres.";
  return null;
}

export { fmtDateTime, waitingLabel } from "@/features/admin-finance/format";

export interface RejectOutcome { done: string[]; skipped: string[]; failed: { id: string; message: string }[] }

/** Frase do resultado de uma recusa (uma ou várias), contando o que deu certo, o que já tinha sido decidido e o que falhou. */
export function rejectSummary(out: RejectOutcome): { text: string; kind: "success" | "warning" | "error" } {
  const parts: string[] = [];
  if (out.done.length) parts.push(out.done.length === 1 ? "1 saque recusado" : `${out.done.length} saques recusados`);
  if (out.skipped.length) parts.push(out.skipped.length === 1 ? "1 já tinha sido decidido" : `${out.skipped.length} já tinham sido decididos`);
  if (out.failed.length) parts.push(`${out.failed.length} com erro (${out.failed[0].message})`);
  const text = parts.join(", ");
  if (out.failed.length === 0 && out.skipped.length === 0) return { text: `${text}. O valor voltou para o saldo do seller.`, kind: "success" };
  return { text, kind: out.done.length === 0 ? "error" : "warning" };
}
