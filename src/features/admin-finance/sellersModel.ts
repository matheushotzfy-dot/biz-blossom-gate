import { z } from "zod";
import type { Tone } from "@/features/admin-ui";

const count = z.coerce.number().int().nonnegative();
const money = z.coerce.number().finite();
export const sellerRowSchema = z.object({
  user_id: z.string().uuid(), full_name: z.string().nullable(), email: z.string().nullable(),
  account_status: z.string().nullable(), seller_type: z.string().nullable(), balance_frozen: z.boolean().nullable(), created_at: z.string(),
  attempts: count, sales: count, volume: money, med: count, med_amount: money,
  chargebacks: count, chargeback_amount: money, refunds: count, refund_amount: money,
});
export const sellersPageSchema = z.object({
  rows: z.array(sellerRowSchema), total: count, page: count, page_size: count.positive(), checked_at: z.string(),
  summary: z.object({ registered: count, selling: count, kyc: count, volume: money, med: count, chargebacks: count }),
});
export type SellerRow = z.infer<typeof sellerRowSchema>;
export interface SellerFilters { page: number; search: string; state: string; risk: string; sort: string; sellingOnly: boolean }
export const initialSellerFilters: SellerFilters = { page: 0, search: "", state: "all", risk: "all", sort: "volume", sellingOnly: false };
export function validateSellerNumbers(values: Record<string, string>, percentages: string[], days: string[] = []): boolean {
  return Object.entries(values).every(([key, raw]) => {
    if (!raw.trim()) return true;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 && (!percentages.includes(key) || value <= 100)
      && (!days.includes(key) || (Number.isInteger(value) && value >= 1 && value <= 365));
  });
}

/* ───────────── Rótulos da lista e da ficha ───────────── */

/** Situação do cadastro: um nome e uma cor só, na lista, na ficha, no ranking e nos inativos. */
export const ACCOUNT_STATUS: Record<string, { label: string; tone: Tone }> = {
  approved: { label: "Aprovada", tone: "good" },
  pending: { label: "Sem documentos", tone: "neutral" },
  pending_review: { label: "Em análise", tone: "warn" },
  rejected: { label: "Recusada", tone: "bad" },
  blocked: { label: "Bloqueada", tone: "bad" },
};
export function accountStatus(status: string | null | undefined): { label: string; tone: Tone } {
  return ACCOUNT_STATUS[status ?? ""] ?? { label: status ? "Situação desconhecida" : "Sem situação", tone: "neutral" };
}

export function sellerTypeLabel(type: string | null | undefined): string {
  if (type === "white") return "White";
  if (type === "black") return "Black";
  if (type === "gray") return "Gray";
  return "Sem classificação";
}

/** "2 MED Pix, 1 chargeback" (só o que houve), ou `null` quando não houve nada. */
export function occurrencesText(r: { med?: number; chargebacks?: number; refunds?: number }): string | null {
  const med = r.med ?? 0, chargebacks = r.chargebacks ?? 0, refunds = r.refunds ?? 0;
  const parts: string[] = [];
  if (med > 0) parts.push(`${med} MED Pix`);
  if (chargebacks > 0) parts.push(`${chargebacks} ${chargebacks === 1 ? "chargeback" : "chargebacks"}`);
  if (refunds > 0) parts.push(`${refunds} ${refunds === 1 ? "reembolso" : "reembolsos"}`);
  return parts.length ? parts.join(", ") : null;
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/* ───────────── Taxas próprias do seller ───────────── */

export type FeeKey = "pix_percentage" | "pix_fixed" | "card_percentage" | "card_fixed" | "boleto_percentage" | "boleto_fixed" | "withdrawal_fee" | "max_ticket";
export type FeeForm = Record<FeeKey, string>;
export const EMPTY_FEES: FeeForm = { pix_percentage: "", pix_fixed: "", card_percentage: "", card_fixed: "", boleto_percentage: "", boleto_fixed: "", withdrawal_fee: "", max_ticket: "" };

/** Os mesmos tetos das taxas da plataforma (`validate_fee_value`): até 50%, fixa até R$ 100, saque até R$ 500. */
export const FEE_LIMITS: Record<FeeKey, { max: number; percent?: boolean; min?: number }> = {
  pix_percentage: { max: 50, percent: true }, card_percentage: { max: 50, percent: true }, boleto_percentage: { max: 50, percent: true },
  pix_fixed: { max: 100 }, card_fixed: { max: 100 }, boleto_fixed: { max: 100 },
  withdrawal_fee: { max: 500 },
  max_ticket: { max: 1_000_000, min: 1 },
};

/** Lê "4,99" ou "4.99"; vazio = segue a plataforma (`null`); texto inválido = `NaN`. */
export function parseFee(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t.replace(/\./g, (m, i, s: string) => (s.includes(",") ? "" : m)).replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

/** Primeiro problema de cada campo (só os que têm problema). */
export function feeProblems(form: FeeForm): Partial<Record<FeeKey, string>> {
  const out: Partial<Record<FeeKey, string>> = {};
  for (const key of Object.keys(FEE_LIMITS) as FeeKey[]) {
    const v = parseFee(form[key]);
    if (v === null) continue;
    const lim = FEE_LIMITS[key];
    if (Number.isNaN(v)) out[key] = "Use só números.";
    else if (v < (lim.min ?? 0)) out[key] = key === "max_ticket" ? "O limite precisa ser de pelo menos R$ 1,00." : "Não pode ser negativo.";
    else if (v > lim.max) out[key] = lim.percent ? `No máximo ${lim.max}%.` : `No máximo R$ ${lim.max.toLocaleString("pt-BR")}.`;
  }
  return out;
}

export function feesFromRow(row: Partial<Record<FeeKey, number | null>> | null | undefined): FeeForm {
  const out = { ...EMPTY_FEES };
  if (!row) return out;
  for (const key of Object.keys(out) as FeeKey[]) {
    const v = row[key];
    out[key] = v === null || v === undefined ? "" : String(v).replace(".", ",");
  }
  return out;
}

/* ───────────── Gerente na aprovação ───────────── */

export type ManagerChoice = { kind: "default" } | { kind: "none" } | { kind: "manager"; id: string };

/** Frase da confirmação: diz exatamente quem fica com a conta. */
export function managerChoiceText(choice: ManagerChoice, defaultName: string | null, nameOf: (id: string) => string): string {
  if (choice.kind === "none") return "sem gerente";
  if (choice.kind === "manager") return `na carteira de ${nameOf(choice.id)}`;
  return defaultName ? `na carteira do gerente padrão, ${defaultName}` : "sem gerente (não há gerente padrão definido)";
}

/* ───────────── Disputas e vendas contadas como o servidor conta ───────────── */

/** Só `open` e `in_review` são abertas: é o que `admin_resolve_dispute` aceita decidir. */
export const isOpenDispute = (status: string) => status === "open" || status === "in_review";
export const REFUND_STATUSES = new Set(["refunded", "partially_refunded"]);
export const CHARGEBACK_STATUSES = new Set(["chargeback", "chargedback", "charged_back"]);

/** Que disputa a equipe pode abrir sobre uma venda paga: MED no Pix, chargeback no cartão; boleto não tem. */
export function disputeTypeFor(method: string | null | undefined): "medpix" | "chargeback" | null {
  if (method === "pix") return "medpix";
  if (method === "credit_card" || method === "card") return "chargeback";
  return null;
}

/** Documento do comprador só com o fim: "•••.•••.789-09" para CPF, "••.•••.•••/0001-90" para CNPJ. */
export function maskDocument(raw: string | null | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (!d) return "Não informado";
  if (d.length === 11) return `•••.•••.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `••.•••.•••/${d.slice(8, 12)}-${d.slice(12)}`;
  return `•••${d.slice(-3)}`;
}
export function documentKind(raw: string | null | undefined): "cpf" | "cnpj" | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length === 11 ? "cpf" : d.length === 14 ? "cnpj" : null;
}
