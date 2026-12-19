import type { Tables } from "@/integrations/supabase/types";
import { csvCell } from "@/features/admin-finance/topSellersExport";
import { fmtDateTime } from "@/features/admin-finance/format";
import { deriveTransactionStatus } from "@/lib/utils";

export type Tx = Tables<"transactions">;
export type StatusKey = "all" | "completed" | "pending" | "failed" | "refunded" | "chargeback";

export const PAGE_SIZE = 80;
export const EXPORT_PAGE = 200;
export const EXPORT_CAP = 10_000;
/** Taxa de chargeback a partir da qual o painel avisa. */
export const CHARGEBACK_ALERT_PCT = 1;

export interface TxSummary { total: number; gross: number; net: number; fees: number; approved: number; pending: number; failed: number; refunded: number; chargeback: number; chargeback_amount: number; refunded_amount: number }
export const EMPTY_SUMMARY: TxSummary = { total: 0, gross: 0, net: 0, fees: 0, approved: 0, pending: 0, failed: 0, refunded: 0, chargeback: 0, chargeback_amount: 0, refunded_amount: 0 };

export interface TxPage { items: Tx[]; total: number; summary: TxSummary }

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export function parseSummary(raw: unknown): TxSummary {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...EMPTY_SUMMARY };
  for (const k of Object.keys(out) as (keyof TxSummary)[]) out[k] = num(r[k]);
  return out;
}

/** Valida a resposta da RPC: sem lista de itens, é erro (não "nenhuma transação"). */
export function parsePage(raw: unknown): TxPage {
  const r = raw as { items?: unknown; total?: unknown; summary?: unknown; totals?: unknown } | null;
  if (!r || !Array.isArray(r.items)) throw new Error("Resposta inesperada do servidor.");
  return { items: r.items as Tx[], total: num(r.total), summary: parseSummary(r.summary ?? r.totals) };
}

/** Tudo o que foi pago em algum momento: as que continuam aprovadas, as devolvidas e as que viraram chargeback. */
export const paidCount = (s: TxSummary): number => s.approved + s.refunded + s.chargeback;
/**
 * Aprovação = pagas ÷ tentativas. Uma venda reembolsada ou contestada depois de paga continua contando como paga:
 * antes ela saía do numerador e a aprovação caía a cada reembolso.
 */
export const approvalRate = (s: TxSummary): number => (s.total ? (paidCount(s) / s.total) * 100 : 0);
/** Chargebacks sobre (aprovadas + chargebacks): é a conta que as bandeiras acompanham. */
export const chargebackRate = (s: TxSummary): number => (s.approved + s.chargeback ? (s.chargeback / (s.approved + s.chargeback)) * 100 : 0);
export const pct = (v: number, digits = 1): string => `${v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;

export const METHOD_LABEL: Record<string, string> = { pix: "Pix", credit_card: "Cartão", card: "Cartão", boleto: "Boleto" };
export const methodLabel = (m: string | null | undefined): string => (m ? METHOD_LABEL[m] ?? m : "—");

type StatusInput = Pick<Tx, "status" | "payment_method" | "created_at" | "pix_expires_at">;
export type TxTone = "neutral" | "good" | "warn" | "bad" | "info";

const DISPUTED = new Set(["disputed", "dispute", "med", "mediation", "in_protest"]);
const isPix = (t: Pick<Tx, "payment_method">) => String(t.payment_method ?? "").toLowerCase() === "pix";

/**
 * Situação de uma venda, um vocabulário só para a lista, a ficha e o CSV.
 * Venda com disputa aberta aparece como "Em disputa" (no Pix, "MED em análise"): antes saía como "Chargeback" no
 * cartão e "Erro" no boleto, sem olhar o tipo da disputa.
 */
export function txSituation(t: StatusInput): { label: string; tone: TxTone } {
  const raw = String(t.status ?? "").trim().toLowerCase();
  if (DISPUTED.has(raw)) return isPix(t) ? { label: "MED em análise", tone: "warn" } : { label: "Em disputa", tone: "warn" };
  if (raw === "partially_refunded") return { label: "Reembolso parcial", tone: "info" };
  switch (deriveTransactionStatus(t)) {
    case "approved": return { label: "Aprovada", tone: "good" };
    case "pending": return { label: "Pendente", tone: "warn" };
    case "expired": return { label: "Expirada", tone: "neutral" };
    case "cancelled": return { label: "Cancelada", tone: "neutral" };
    case "refunded": return { label: "Reembolsada", tone: "info" };
    case "chargeback": return { label: "Chargeback", tone: "bad" };
    case "med_lost": return { label: "MED Pix perdido", tone: "bad" };
    case "med": return { label: "MED em análise", tone: "warn" };
    case "error": return { label: "Recusada", tone: "bad" };
    default: return { label: raw || "Sem situação", tone: "neutral" };
  }
}
export const situationLabel = (t: StatusInput): string => txSituation(t).label;

/** A linha pede atenção? Dinheiro perdido (vermelho) ou disputa em andamento (âmbar). */
export function txRowTone(t: StatusInput): "bad" | "warn" | undefined {
  const tone = txSituation(t).tone;
  if (tone === "bad" && deriveTransactionStatus(t) !== "error") return "bad";
  return DISPUTED.has(String(t.status ?? "").toLowerCase()) ? "warn" : undefined;
}

/**
 * Tela onde a venda se resolve: disputa e chargeback de Pix ficam em MED Pix, de cartão em Chargeback;
 * venda paga ou já reembolsada, em Reembolsos. O que não foi pago não tem para onde ir.
 */
export function disputeTabFor(t: StatusInput): { tab: "medpix" | "chargeback" | "refunds"; label: string } | null {
  const raw = String(t.status ?? "").trim().toLowerCase();
  const lost = raw === "chargeback" || raw === "chargedback" || raw === "charged_back";
  if (lost || DISPUTED.has(raw)) return isPix(t) ? { tab: "medpix", label: "Abrir MED Pix" } : { tab: "chargeback", label: "Abrir Chargeback" };
  if (raw === "approved" || raw === "paid" || raw === "completed" || raw === "refunded" || raw === "partially_refunded") return { tab: "refunds", label: "Abrir Reembolsos" };
  return null;
}

/** Junta as páginas sem repetir venda: com `OFFSET`, uma venda nova empurra a lista e a página seguinte repete as últimas da anterior. */
export function uniqueById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}

export function exportPlan(total: number): { count: number; pages: number; truncated: boolean } {
  const count = Math.min(Math.max(0, total), EXPORT_CAP);
  return { count, pages: Math.ceil(count / EXPORT_PAGE), truncated: total > EXPORT_CAP };
}

const money = (v: unknown): string => num(v).toFixed(2).replace(".", ",");

/** CSV para Excel em português: separador ";", vírgula decimal, BOM, e células que começam com = + - @ ficam inofensivas. */
export function transactionsCsv(rows: Tx[], nameOf: (userId: string) => string, productOf: (productId: string | null) => string): string {
  const header = ["ID", "ID externo", "Data (Brasília)", "Cliente", "E-mail", "Documento", "Seller", "Produto", "Método", "Valor", "Desconto", "Taxa", "Líquido", "Situação", "Origem"];
  const body = rows.map((t) => [
    t.id, t.external_id ?? "", fmtDateTime(t.created_at), t.customer_name ?? "", t.customer_email ?? "", t.customer_document ?? "",
    nameOf(t.user_id), productOf(t.product_id), methodLabel(t.payment_method), money(t.amount), money(t.discount_amount), money(t.fee_amount), money(t.net_amount),
    situationLabel(t), t.source ?? "checkout",
  ]);
  return "﻿" + [header, ...body].map((r) => r.map(csvCell).join(";")).join("\r\n");
}
