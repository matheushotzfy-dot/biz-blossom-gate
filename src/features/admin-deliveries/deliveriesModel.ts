import type { Tone } from "@/features/admin-ui";
import { adminWriteError } from "@/features/admin-finance/adminWrites";

export type DeliveryStatus = "pending" | "failed" | "delivered" | "revoked";
export type DeliveryFilter = "all" | DeliveryStatus;

export interface Delivery {
  id: string;
  transaction_id: string;
  product_id: string | null;
  seller_user_id: string;
  buyer_user_id: string | null;
  customer_email: string;
  status: DeliveryStatus;
  attempt_count: number;
  last_error: string | null;
  delivered_at: string | null;
  last_attempt_at: string | null;
  created_at: string;
  product_name: string | null;
  seller_name: string | null;
  seller_email: string | null;
  tx_amount: number | null;
  tx_status: string | null;
}
export interface DeliverySummary { total: number; pending: number; failed: number; delivered: number; revoked: number; oldest_open: string | null }
export interface DeliveriesPage { items: Delivery[]; total: number; summary: DeliverySummary }

export const PAGE_SIZE = 50;
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const PAID = new Set(["approved", "paid", "completed"]);
/** Venda desfeita depois de paga: reembolso total ou disputa perdida (o banco tira o acesso nesses casos). */
const UNDONE = new Set(["refunded", "chargeback", "chargedback", "charged_back"]);

export function parseDeliveriesPage(raw: unknown): DeliveriesPage {
  const r = raw as { items?: unknown; total?: unknown; summary?: Record<string, unknown> } | null;
  if (!r || !Array.isArray(r.items)) throw new Error("Resposta inesperada do servidor.");
  const s = r.summary ?? {};
  return {
    items: (r.items as Delivery[]).map((d) => ({ ...d, attempt_count: num(d.attempt_count), tx_amount: d.tx_amount == null ? null : num(d.tx_amount) })),
    total: num(r.total),
    summary: { total: num(s.total), pending: num(s.pending), failed: num(s.failed), delivered: num(s.delivered), revoked: num(s.revoked), oldest_open: typeof s.oldest_open === "string" ? s.oldest_open : null },
  };
}

export const isPaid = (txStatus: string | null) => !!txStatus && PAID.has(txStatus);

/** Só dá para reprocessar o que está em aberto e cujo pagamento continua confirmado (o servidor confere de novo). */
export function canRetry(d: Pick<Delivery, "status" | "tx_status">): boolean {
  return (d.status === "pending" || d.status === "failed") && isPaid(d.tx_status);
}

const TX_LABEL: Record<string, string> = {
  approved: "Paga", paid: "Paga", completed: "Paga", pending: "Aguardando pagamento", waiting_payment: "Aguardando pagamento", refunded: "Reembolsada",
  partially_refunded: "Reembolso parcial", chargeback: "Chargeback", chargedback: "Chargeback", charged_back: "Chargeback", disputed: "Em disputa",
  failed: "Recusada", expired: "Expirada", cancelled: "Cancelada", canceled: "Cancelada",
};
export const txStatusLabel = (s: string | null) => (s ? TX_LABEL[s] ?? "Outra situação" : "Venda não encontrada");

export type StateKey = "delivered" | "undone" | "revoked" | "no_course" | "failed" | "waiting_buyer" | "waiting" | "unpaid";
export interface DeliveryState {
  key: StateKey;
  label: string;
  tone: Tone;
  /** O que aconteceu e o que fazer, em português, do ponto de vista de quem opera. */
  why: string;
  /** O mesmo em poucas palavras, para a linha da lista. */
  short: string;
  /** A linha da lista mostra "Reprocessar" escrito (o resto reprocessa pela ficha). */
  rowRetry: boolean;
}

/** Texto do banco cortado para caber numa linha. */
const cut = (v: string | null, max = 60) => { const t = (v ?? "").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const lower = (v: string | null) => (v ?? "").toLowerCase();
const waitingBuyer = (d: Pick<Delivery, "last_error">) => lower(d.last_error).includes("aguardando conta");
const noCourse = (d: Pick<Delivery, "last_error">) => lower(d.last_error).includes("sem curso");

/**
 * A situação que a tela mostra. Junta a situação da entrega com a da venda, porque o banco não marca a entrega
 * quando a venda é desfeita depois (o acesso é retirado em `user_access`, a entrega continua "entregue").
 */
export function deliveryState(d: Pick<Delivery, "status" | "last_error" | "tx_status">): DeliveryState {
  if (d.status === "revoked") return { key: "revoked", label: "Revogada", tone: "neutral", why: "Acesso retirado. Não dá para reprocessar daqui.", short: "Acesso retirado", rowRetry: false };
  if (d.status === "delivered") {
    if (d.tx_status && UNDONE.has(d.tx_status)) {
      return { key: "undone", label: "Venda desfeita", tone: "neutral", why: `A venda foi entregue e depois ficou como "${txStatusLabel(d.tx_status).toLowerCase()}". O acesso desta compra é retirado nesse caso.`, short: `Entregue, depois ${txStatusLabel(d.tx_status).toLowerCase()}`, rowRetry: false };
    }
    return { key: "delivered", label: "Entregue", tone: "good", why: d.tx_status === "disputed" ? "Acesso liberado. A venda está em disputa." : "Acesso liberado ao comprador.", short: d.tx_status === "disputed" ? "Acesso liberado, venda em disputa" : "Acesso liberado", rowRetry: false };
  }
  if (!isPaid(d.tx_status)) {
    return { key: "unpaid", label: "Sem pagamento", tone: "neutral", why: `A venda está como "${txStatusLabel(d.tx_status).toLowerCase()}", então não há o que entregar.`, short: `Venda ${txStatusLabel(d.tx_status).toLowerCase()}`, rowRetry: false };
  }
  if (noCourse(d)) return { key: "no_course", label: "Sem curso", tone: "warn", why: "O produto não tem curso ligado. Só o seller resolve, ligando um curso ao produto; a entrega é refeita sozinha quando ele ligar.", short: "Só o seller resolve, ligando um curso", rowRetry: false };
  if (d.status === "failed") return { key: "failed", label: "Falhou", tone: "bad", why: d.last_error?.trim() || "A liberação falhou sem detalhe registrado.", short: cut(d.last_error) || "Falhou sem detalhe registrado", rowRetry: true };
  if (waitingBuyer(d)) return { key: "waiting_buyer", label: "Aguardando o comprador", tone: "info", why: "O comprador ainda não tem conta com este e-mail confirmado. O acesso sai sozinho quando ele criar a conta e confirmar o e-mail.", short: "Sai sozinho quando ele criar a conta", rowRetry: false };
  return { key: "waiting", label: "Aguardando", tone: "info", why: d.last_error?.trim() || "Aguardando a primeira tentativa.", short: cut(d.last_error) || "Aguardando a primeira tentativa", rowRetry: true };
}

export interface RetryResult { status: string; reason?: string }
export function retryOutcome(raw: unknown, email: string): { kind: "success" | "warning"; message: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as RetryResult;
  if (r.status === "delivered") return { kind: "success", message: `Acesso liberado para ${email}.` };
  if (r.status === "pending") return { kind: "warning", message: "Continua aguardando: o comprador ainda não tem conta com o e-mail confirmado." };
  if (r.status === "failed") return { kind: "warning", message: r.reason === "course_not_linked" ? "Não foi possível liberar: o produto não tem curso ligado." : "Não foi possível liberar o acesso." };
  return { kind: "warning", message: "O servidor respondeu algo inesperado. Atualize a lista para ver como ficou." };
}

/** Erros do reprocessar em português (a função de entrega responde em inglês). */
export function retryError(e: unknown): string {
  const raw = String((e as { message?: unknown } | null)?.message ?? "");
  if (/payment is not confirmed/i.test(raw)) return "A venda não está paga, então não há o que entregar.";
  if (/product or seller is missing/i.test(raw)) return "A venda não tem produto, então não há acesso para entregar.";
  if (/customer email is invalid/i.test(raw)) return "O e-mail do comprador na venda é inválido. O acesso não tem para onde ir.";
  if (/transaction not found/i.test(raw)) return "A venda desta entrega não existe mais.";
  if (/delivery not found/i.test(raw)) return "Esta entrega não existe mais. Atualize a lista.";
  if (/forbidden|access denied/i.test(raw)) return "Você não tem permissão para reprocessar entregas.";
  return adminWriteError(e, "Não foi possível reprocessar a entrega. Tente de novo em instantes.");
}
