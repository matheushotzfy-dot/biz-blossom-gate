import type { Tables } from "@/integrations/supabase/types";
import type { Tone } from "@/features/admin-ui";
import { adminWriteError } from "@/features/admin-finance/adminWrites";
import { withStaffPreview } from "@/features/public-checkout/staffPreview";

export type LinkRow = Tables<"payment_links"> & {
  seller_name: string | null;
  seller_email: string | null;
  pending_count: number;
  net_revenue: number;
  /** Última cobrança gerada pelo link (qualquer situação). */
  last_payment_at: string | null;
};
export type LinkFilter = "all" | "active" | "paused" | "blocked" | "review" | "archived";
export interface LinksSummary { total: number; active: number; paused: number; blocked: number; review: number; archived: number; net_revenue: number }
export interface LinksPage { items: LinkRow[]; total: number; summary: LinksSummary }
export type ModerationAction = "block" | "unblock" | "review" | "clear";

export const PAGE_SIZE = 50;
export const MIN_BLOCK_REASON = 5;
export const MAX_BLOCK_REASON = 500;
/** Motivo que o banco grava em todos os links quando a conta do seller é bloqueada (e tira quando é desbloqueada). */
export const ACCOUNT_BLOCK_REASON = "Conta bloqueada pela equipe.";

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function parseLinksPage(raw: unknown): LinksPage {
  const r = raw as { items?: unknown; total?: unknown; summary?: Record<string, unknown> } | null;
  if (!r || !Array.isArray(r.items)) throw new Error("Resposta inesperada do servidor.");
  const s = r.summary ?? {};
  return {
    items: (r.items as LinkRow[]).map((l) => ({ ...l, pending_count: num(l.pending_count), net_revenue: num(l.net_revenue), clicks: num(l.clicks), current_uses: num(l.current_uses) })),
    total: num(r.total),
    summary: { total: num(s.total), active: num(s.active), paused: num(s.paused), blocked: num(s.blocked), review: num(s.review), archived: num(s.archived), net_revenue: num(s.net_revenue) },
  };
}

export type SituationKey = "blocked" | "archived" | "paused" | "expired" | "exhausted" | "active";
export interface Situation { key: SituationKey; label: string; tone: Tone }

/** O que o link está fazendo agora. Bloqueio da equipe vence tudo; depois arquivado, pausado, vencido e esgotado. */
export function linkSituation(l: Pick<LinkRow, "admin_status" | "archived_at" | "is_active" | "expires_at" | "max_uses" | "current_uses">, now = Date.now()): Situation {
  if (l.admin_status === "blocked") return { key: "blocked", label: "Bloqueado", tone: "bad" };
  if (l.archived_at) return { key: "archived", label: "Arquivado", tone: "neutral" };
  if (!l.is_active) return { key: "paused", label: "Pausado", tone: "neutral" };
  if (l.expires_at && Date.parse(l.expires_at) <= now) return { key: "expired", label: "Vencido", tone: "neutral" };
  if (l.max_uses != null && l.max_uses > 0 && num(l.current_uses) >= l.max_uses) return { key: "exhausted", label: "Esgotado", tone: "neutral" };
  return { key: "active", label: "Ativo", tone: "good" };
}

/** Bloqueio que veio do bloqueio da conta do seller (o banco desfaz sozinho ao desbloquear a conta). */
export const blockedByAccount = (l: Pick<LinkRow, "admin_status" | "admin_block_reason">) =>
  l.admin_status === "blocked" && (l.admin_block_reason ?? "").trim() === ACCOUNT_BLOCK_REASON;

/**
 * Ações de moderação que fazem sentido para o estado atual do link. Link arquivado (o vendedor tirou do ar) não
 * recebe revisão nem bloqueio novo; se já estava bloqueado, ainda dá para desbloquear.
 */
export function moderationActions(l: Pick<LinkRow, "admin_status" | "archived_at">): ModerationAction[] {
  if (l.admin_status === "blocked") return ["unblock"];
  if (l.archived_at) return [];
  if (l.admin_status === "review") return ["clear", "block"];
  return ["review", "block"];
}

export const ACTION_STATUS: Record<ModerationAction, "blocked" | "clear" | "review"> = { block: "blocked", unblock: "clear", review: "review", clear: "clear" };
export const ACTION_LABEL: Record<ModerationAction, string> = { block: "Bloquear link", unblock: "Desbloquear link", review: "Marcar para revisão", clear: "Liberar da revisão" };
export const ACTION_DONE: Record<ModerationAction, string> = { block: "Link bloqueado.", unblock: "Link desbloqueado.", review: "Link marcado para revisão.", clear: "Link liberado da revisão." };
/** Bloquear e desbloquear mudam quem pode receber: o servidor pede a senha de novo. Revisão não pede. */
export const needsPassword = (a: ModerationAction) => a === "block" || a === "unblock";

export interface LinkEvent { id: string; event_type: string; actor_type: string; created_at: string; metadata: Record<string, unknown> | null }

const EVENT_LABEL: Record<string, string> = {
  created: "Link criado", updated: "Link editado", activated: "Link reativado", paused: "Link pausado", archived: "Link arquivado",
  restored: "Link restaurado", deleted: "Link apagado", admin_status_blocked: "Bloqueado pela equipe", admin_status_review: "Marcado para revisão",
  admin_status_clear: "Liberado pela equipe", admin_status_changed: "Moderação alterada",
};
export const eventLabel = (type: string) => EVENT_LABEL[type] ?? "Evento registrado";
export const actorLabel = (a: string) => (a === "admin" ? "Equipe" : a === "seller" ? "Vendedor" : "Sistema");
export const eventReason = (ev: LinkEvent): string | null => { const r = ev.metadata?.reason; return typeof r === "string" && r.trim() ? r.trim() : null; };

/** A troca de moderação grava dois eventos no mesmo instante (o da regra do banco e o da ação). Fica só o específico. */
export function dedupeEvents(events: LinkEvent[]): LinkEvent[] {
  const specific = new Set(events.filter((e) => e.event_type.startsWith("admin_status_") && e.event_type !== "admin_status_changed").map((e) => e.created_at));
  return events.filter((e) => !(e.event_type === "admin_status_changed" && specific.has(e.created_at)));
}

export const publicLinkUrl = (slug: string, origin = typeof window !== "undefined" ? window.location.origin : "") => `${origin}/pl/${slug}`;

/** Chave que a página pública usa para contar uma visita por sessão (`PaymentLinkPage`, `useCountClickOnce`). */
export const clickKey = (slug: string) => `vp-pl-click:${slug}`;

/** Endereço que o admin abre: o público com a marca de visita da equipe (`?equipe=1`), que a página não conta. */
export const staffLinkUrl = (slug: string, origin?: string) => withStaffPreview(publicLinkUrl(slug, origin));

/**
 * Abre a página do link sem somar visita para o vendedor. O endereço leva a marca da equipe (`withStaffPreview`):
 * a página não conta a visita e tira a marca da barra de endereço. De reserva, a visita também fica marcada como já
 * contada nesta sessão e a aba abre sem `noopener`, para o navegador copiar o `sessionStorage` (a página é do próprio
 * site); logo depois o `opener` é cortado. "Copiar endereço" continua copiando o endereço limpo.
 */
export function openLinkWithoutCounting(slug: string): boolean {
  try { window.sessionStorage.setItem(clickKey(slug), "1"); } catch { /* sem armazenamento: vale a marca do endereço */ }
  const w = window.open(staffLinkUrl(slug), "_blank");
  if (!w) return false;
  try { w.opener = null; } catch { /* outra origem */ }
  return true;
}

/* ───────────── O que o link vende ───────────── */

const INTERVAL: Record<string, [string, string]> = {
  weekly: ["semana", "semanas"], monthly: ["mês", "meses"], quarterly: ["trimestre", "trimestres"], semiannual: ["semestre", "semestres"], yearly: ["ano", "anos"],
};
const money = (v: unknown) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(num(v));

/** Como o preço é decidido: fixo, escolhido por quem paga (com limites) ou uma das opções do vendedor. */
export function pricingLabel(l: Pick<LinkRow, "pricing_type" | "amount" | "min_amount" | "max_amount" | "suggested_amount">): string {
  if (l.pricing_type === "customer_choice") {
    const parts = [l.min_amount != null ? `mínimo de ${money(l.min_amount)}` : null, l.max_amount != null ? `máximo de ${money(l.max_amount)}` : null, l.suggested_amount != null ? `sugerido ${money(l.suggested_amount)}` : null].filter(Boolean);
    return parts.length ? `Quem paga escolhe (${parts.join(", ")})` : "Quem paga escolhe";
  }
  if (l.pricing_type === "fixed_options") return "Quem paga escolhe uma das opções";
  return money(l.amount);
}

/** "Pix, cartão e boleto". */
export function methodsLabel(l: Pick<LinkRow, "accept_pix" | "accept_card" | "accept_boleto">): string {
  const list = [l.accept_pix && "Pix", l.accept_card && "cartão", l.accept_boleto && "boleto"].filter(Boolean) as string[];
  if (list.length === 0) return "Nenhuma";
  const text = list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Pagamento único" ou "Recorrente no cartão, a cada mês, 12 cobranças, 7 dias grátis". */
export function billingLabel(l: Pick<LinkRow, "billing_type" | "recurrence_interval" | "recurrence_interval_count" | "recurrence_cycles" | "trial_days">): string {
  if (!l.billing_type || l.billing_type === "single" || l.billing_type === "one_time") return "Pagamento único";
  const how = l.billing_type === "recurring_pix" ? "Recorrente no Pix" : "Recorrente no cartão";
  const n = Math.max(1, num(l.recurrence_interval_count) || 1);
  const unit = INTERVAL[l.recurrence_interval ?? ""];
  const every = unit ? (n === 1 ? `a cada ${unit[0]}` : `a cada ${n} ${unit[1]}`) : null;
  const cycles = num(l.recurrence_cycles) > 0 ? `${num(l.recurrence_cycles)} cobranças` : "até cancelar";
  const trial = num(l.trial_days) > 0 ? `${num(l.trial_days)} ${num(l.trial_days) === 1 ? "dia grátis" : "dias grátis"}` : null;
  return [how, every, cycles, trial].filter(Boolean).join(", ");
}

/** "6 de 20" ou "6". */
export const usesLabel = (l: Pick<LinkRow, "current_uses" | "max_uses">) => (l.max_uses ? `${num(l.current_uses)} de ${l.max_uses}` : `${num(l.current_uses)}`);

/** Mensagem da moderação para a pessoa (o servidor antigo respondia em inglês). */
export function linkError(e: unknown): string {
  const raw = String((e as { message?: unknown } | null)?.message ?? "");
  if (/forbidden|access denied/i.test(raw)) return "Você não tem permissão para moderar links.";
  if (/invalid status/i.test(raw)) return "Escolha uma situação válida.";
  if (/reason required/i.test(raw)) return "Explique o motivo do bloqueio (mínimo 5 caracteres).";
  if (/not found/i.test(raw)) return "Este link não existe mais. Atualize a lista.";
  return adminWriteError(e, "Não foi possível atualizar o link. Nada mudou.");
}
