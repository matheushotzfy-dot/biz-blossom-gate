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

/* ───────────── Fila paginada no servidor (get_admin_withdrawals_page) ───────────── */

/** O que o servidor manda a mais em cada saque da fila: seller, situação da conta e a chave guardada no pedido. */
export interface WdExtra {
  group?: "pending" | "approved" | "rejected" | "other";
  seller_name?: string | null;
  seller_email?: string | null;
  seller_created_at?: string | null;
  account_status?: string | null;
  balance_frozen?: boolean | null;
  withdrawal_blocked?: boolean | null;
  withdrawal_block_reason?: string | null;
  pix_key_type?: string | null;
  pix_key_masked?: string | null;
  /** O pedido guardou a chave cifrada (dá para revelar). */
  pix_key_snapshot?: boolean | null;
}
export type WdItem = Withdrawal & WdExtra;

export interface WdGroupSum { count: number; amount: number; fees: number; net: number }
export type WdGroup = "pending" | "approved" | "rejected" | "other";
export interface WdQueue { count: number; amount: number; oldestAt: string | null; blocked: number }
export interface WdPage { items: WdItem[]; total: number; summary: Record<WdGroup, WdGroupSum>; queue: WdQueue; generatedAt: string | null }

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const EMPTY_SUM: WdGroupSum = { count: 0, amount: 0, fees: 0, net: 0 };

/** Lê a resposta da função sem confiar no formato: número que não veio vira 0 só nos totais, nunca inventa linha. */
export function parseWdPage(raw: unknown): WdPage {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(r.items)) throw new Error("A fila de saques veio num formato inesperado. Tente de novo.");
  const sum = (r.summary ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const group = (g: WdGroup): WdGroupSum => (sum[g] ? { count: num(sum[g]!.count), amount: num(sum[g]!.amount), fees: num(sum[g]!.fees), net: num(sum[g]!.net) } : { ...EMPTY_SUM });
  const q = (r.queue ?? {}) as Record<string, unknown>;
  return {
    items: r.items as WdItem[],
    total: num(r.total),
    summary: { pending: group("pending"), approved: group("approved"), rejected: group("rejected"), other: group("other") },
    queue: { count: num(q.count), amount: num(q.amount), oldestAt: typeof q.oldest_at === "string" ? q.oldest_at : null, blocked: num(q.blocked) },
    generatedAt: typeof r.generated_at === "string" ? r.generated_at : null,
  };
}

/** Situação da conta do seller como o servidor mandou junto com o saque. */
export function stateOfItem(w: WdExtra): SellerState {
  return {
    block: w.withdrawal_blocked ? { reason: w.withdrawal_block_reason || "sem motivo", since: null } : null,
    accountStatus: w.account_status ?? null, frozen: false, balanceFrozen: !!w.balance_frozen, createdAt: w.seller_created_at ?? null,
  };
}

/** Grupo de situação do saque (o mesmo do servidor). */
export function groupOf(status: string): WdGroup {
  if (status === "pending" || status === "processing") return "pending";
  if (["approved", "completed", "paid"].includes(status)) return "approved";
  if (["rejected", "failed", "cancelled", "canceled"].includes(status)) return "rejected";
  return "other";
}

/** Bloqueios que o servidor devolve em `admin_crypto_withdrawal_check` (e na recusa do fechamento, como `hint`). */
export const CRYPTO_BLOCKER_CODES = ["balance_frozen", "withdrawal_block", "account_status", "not_pending", "no_quote"] as const;
export interface CryptoBlocker { code: string; message: string }
export interface CryptoCheck { ok: boolean; blockers: CryptoBlocker[] }
export function parseCryptoCheck(raw: unknown): CryptoCheck {
  const r = (raw ?? {}) as { ok?: unknown; blockers?: unknown };
  const blockers = Array.isArray(r.blockers)
    ? r.blockers.filter((b): b is CryptoBlocker => !!b && typeof (b as CryptoBlocker).message === "string").map((b) => ({ code: String(b.code ?? ""), message: b.message }))
    : [];
  // Sem `ok: true` explícito não libera o envio (falha fechada).
  return { ok: r.ok === true && blockers.length === 0, blockers };
}

/**
 * Mensagem de um erro do servidor. As funções novas respondem em português, frase pronta para quem usa: mostra como
 * veio. Texto técnico (tabela, coluna, função que não existe) vira a frase de reserva.
 */
export function serverMessage(error: unknown, fallback: string): string {
  const raw = String((error as { message?: unknown } | null)?.message ?? "").trim();
  if (!raw) return fallback;
  if (/relation|column|constraint|pg_|postgres|PGRST|schema cache|function .* does not exist|violates|syntax/i.test(raw)) return fallback;
  if (/permission denied|not authorized|access denied|admin only/i.test(raw)) return "Você não tem permissão para esta ação.";
  if (/failed to fetch|network|timeout/i.test(raw)) return "Sem conexão com o servidor. Confira a internet e tente de novo.";
  const text = raw.slice(0, 400);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** O servidor pediu a senha de novo (`assert_recent_auth`). */
export const isRecentAuthError = (error: unknown) => /reautentica|recent auth|recent_auth/i.test(String((error as { message?: unknown } | null)?.message ?? ""));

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

/** Resposta de `admin_reveal_withdrawal_pix_key`: a chave gravada NO PEDIDO, nunca outra do seller. */
export interface RevealedKey { available: boolean; reason: string | null; keyType: string | null; keyValue: string | null; masked: string | null }
export function parseRevealedKey(raw: unknown): RevealedKey {
  const r = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const value = str(r.key_value);
  return { available: r.available === true && !!value, reason: str(r.reason), keyType: str(r.key_type), keyValue: value, masked: str(r.masked) };
}

/** Texto quando o pedido não tem a chave para revelar. */
export function unavailableKeyText(reason: string | null): string {
  if (reason === "not_pix") return "Este pedido não é por chave Pix. O destino é o que aparece acima.";
  return "A chave deste pedido foi removida pelo seller. Não pague em outra chave: recuse e peça um pedido novo.";
}

/** Mensagem do erro de revelar a chave: o limite do servidor tem nome próprio; o resto diz o que houve. */
export function revealErrorMessage(error: unknown, fallback: (e: unknown) => string): string {
  const msg = String((error as { message?: unknown })?.message ?? "").toLowerCase();
  if (msg.includes("muitas chaves") || msg.includes("rate limit")) return "Você revelou muitas chaves em pouco tempo (até 60 a cada 10 minutos). Espere alguns minutos e tente de novo.";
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
