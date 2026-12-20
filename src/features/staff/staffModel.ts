/**
 * Regras e textos da equipe no admin (Funcionários, Gerentes, Comissões e Pedidos da equipe), sem React.
 * A comissão do gerente é uma parte da TAXA de cada venda da carteira (`AGENTS.md`, 2026-12-14).
 */
import { friendlyError } from "@/lib/friendlyError";
import { STAFF_PERMISSIONS, type StaffFeeLimits } from "./staffPolicy";

export type StaffRole = "employee" | "manager" | "partner";
export const ROLE_LABEL: Record<StaffRole, string> = { employee: "Funcionário", manager: "Gerente", partner: "Sócio" };

const SP = "America/Sao_Paulo";
/** "19/12/2026 14:05", no fuso de São Paulo. */
export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: SP, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
/** "19/12/2026", no fuso de São Paulo. */
export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: SP, day: "2-digit", month: "2-digit", year: "numeric" }) : "";
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const pctText = (n: number) => `${(Number.isFinite(n) ? n : 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/* ───────────── Erros do servidor em português ───────────── */

const SERVER_ERRORS: [RegExp, string][] = [
  [/reautentica|recent.?auth|confirme sua senha/i, "Confirme sua senha e tente de novo."],
  [/invalid limits/i, "Os pisos ou a comissão estão fora do permitido. A comissão vai de 0 a 50%."],
  [/invalid permissions?|permissão inválida/i, "Alguma permissão não é aceita pelo servidor. Recarregue a página e tente de novo."],
  [/invalid staff target|conta staff inválida/i, "Essa conta não é da equipe ou não pode ser alterada aqui."],
  [/not an active manager|manager required/i, "Essa conta não é um gerente ativo."],
  [/reason required|authorization and reason/i, "Escreva o motivo (pelo menos 5 caracteres)."],
  [/invalid seller/i, "Essa conta não é de seller."],
  [/insufficient_commission_balance/i, "O valor passa do saldo da comissão."],
  [/já (foi )?decidido|already decided/i, "Esse pedido já foi decidido. A lista foi atualizada."],
  [/não está na carteira deste gerente/i, "Esse seller não está mais na carteira deste gerente."],
  [/só gerente tem comissão/i, "Só gerente tem comissão."],
  [/explique o motivo/i, "Escreva o motivo (pelo menos 5 caracteres)."],
];
/** Mensagem do servidor (muitas vêm em inglês) para a pessoa. */
export function staffServerError(error: unknown, fallback = "Não foi possível concluir a ação. Tente de novo."): string {
  const raw = typeof error === "string" ? error : String((error as { message?: unknown } | null)?.message ?? "");
  for (const [test, text] of SERVER_ERRORS) if (test.test(raw)) return text;
  return friendlyError(error, fallback);
}

/* ───────────── Contas da equipe ───────────── */

export interface StaffMember {
  user_id: string;
  role: StaffRole;
  name: string;
  email: string | null;
  /** Perfil não encontrado: mostramos "Conta sem perfil". */
  missingProfile: boolean;
  frozen: boolean;
  created_at: string | null;
  pct: number;
  /** Só as chaves de `STAFF_PERMISSIONS`. */
  permissions: string[];
  /** Permissões antigas guardadas no banco, sem efeito (salvar remove). */
  legacyPermissions: number;
  limits: StaffFeeLimits;
  sellers: number;
}

export type StaffSort = "name" | "pct" | "sellers" | "permissions";

export function sortMembers(rows: StaffMember[], sort: StaffSort): StaffMember[] {
  return [...rows].sort((a, b) => {
    if (sort === "pct") return b.pct - a.pct || a.name.localeCompare(b.name, "pt-BR");
    if (sort === "sellers") return b.sellers - a.sellers || a.name.localeCompare(b.name, "pt-BR");
    if (sort === "permissions") return b.permissions.length - a.permissions.length || a.name.localeCompare(b.name, "pt-BR");
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

export function matchesSearch(text: string, ...fields: (string | null | undefined)[]) {
  const q = text.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => (f ?? "").toLowerCase().includes(q));
}

export interface StaffDraft { permissions: string[]; limits: StaffFeeLimits; pct: number }

const limitText: Record<keyof StaffFeeLimits, { label: string; fmt: (n: number) => string }> = {
  min_transaction_percentage: { label: "piso percentual", fmt: pctText },
  min_transaction_fixed: { label: "piso do valor fixo", fmt: brl },
  min_withdrawal_fee: { label: "piso da taxa de saque", fmt: brl },
};

/** O que muda ao salvar, em frases curtas ("Comissão de 4% para 5%"). Lista vazia = nada mudou. */
export function describeStaffChanges(before: StaffDraft, after: StaffDraft, role: StaffRole): string[] {
  const out: string[] = [];
  if (role === "manager" && before.pct !== after.pct) out.push(`Comissão de ${pctText(before.pct)} para ${pctText(after.pct)} da taxa de cada venda`);
  for (const k of Object.keys(limitText) as (keyof StaffFeeLimits)[]) {
    if (before.limits[k] !== after.limits[k]) out.push(`${limitText[k].label[0].toUpperCase()}${limitText[k].label.slice(1)} de ${limitText[k].fmt(before.limits[k])} para ${limitText[k].fmt(after.limits[k])}`);
  }
  const on = after.permissions.filter((k) => !before.permissions.includes(k)).length;
  const off = before.permissions.filter((k) => !after.permissions.includes(k)).length;
  if (on) out.push(on === 1 ? "1 permissão ligada" : `${on} permissões ligadas`);
  if (off) out.push(off === 1 ? "1 permissão desligada" : `${off} permissões desligadas`);
  return out;
}

export const permissionCountText = (n: number) => `${n} de ${STAFF_PERMISSIONS.length}`;

/* ───────────── Comissões ───────────── */

/** A partir deste dia a base do lançamento é a taxa da venda; antes era o líquido do seller. */
export const FEE_BASE_SINCE = "2026-12-14T00:00:00-03:00";

export type LedgerKind = "accrual" | "clawback" | "payout" | "adjustment";
export const ledgerKind = (type: string): LedgerKind =>
  type === "accrual" ? "accrual" : type === "payout" ? "payout" : type === "adjustment" ? "adjustment" : "clawback";
export const LEDGER_LABEL: Record<LedgerKind, string> = { accrual: "Comissão", clawback: "Estorno", payout: "Pagamento", adjustment: "Ajuste" };

export interface LedgerSums { accrued: number; clawbacks: number; paid: number; adjustments: number; balance: number; count: number }
const cents = (n: number) => Math.round(n * 100) / 100;

/** Saldo = soma dos lançamentos (o mesmo critério de `get_staff_commission_balance` desde 14/12). */
export function sumLedger(entries: { type: string; amount: number | string }[]): LedgerSums {
  const s: LedgerSums = { accrued: 0, clawbacks: 0, paid: 0, adjustments: 0, balance: 0, count: 0 };
  for (const e of entries) {
    const amt = Number(e.amount) || 0;
    const k = ledgerKind(e.type);
    if (k === "accrual") s.accrued += amt;
    else if (k === "payout") s.paid += -amt;
    else if (k === "adjustment") s.adjustments += amt;
    else s.clawbacks += -amt;
    s.balance += amt;
    s.count += 1;
  }
  return { accrued: cents(s.accrued), clawbacks: cents(s.clawbacks), paid: cents(s.paid), adjustments: cents(s.adjustments), balance: cents(s.balance), count: s.count };
}

/** O que ainda dá para pagar: saldo menos os pagamentos pendentes (dos dois lados saem do mesmo saldo). */
export const freeBalance = (balance: number, pending: number) => cents(balance - pending);

export interface CommissionRow extends LedgerSums {
  user_id: string;
  name: string;
  email: string;
  role: "manager" | "employee";
  pct: number;
  pendingAmount: number;
  pendingCount: number;
  lastPaidAt: string | null;
}

export type CommissionSort = "balance" | "accrued" | "clawbacks" | "paid" | "pct" | "pending";

export function sortCommissions(rows: CommissionRow[], sort: CommissionSort): CommissionRow[] {
  const key: Record<CommissionSort, (r: CommissionRow) => number> = {
    balance: (r) => r.balance, accrued: (r) => r.accrued, clawbacks: (r) => r.clawbacks, paid: (r) => r.paid, pct: (r) => r.pct, pending: (r) => r.pendingAmount,
  };
  return [...rows].sort((a, b) => key[sort](b) - key[sort](a) || a.name.localeCompare(b.name, "pt-BR"));
}

/** CSV para Excel em português: BOM, ponto e vírgula, vírgula decimal e datas de São Paulo. */
export function commissionsCsv(rows: CommissionRow[]): string {
  const num = (n: number) => n.toFixed(2).replace(".", ",");
  const head = ["Nome", "E-mail", "Função", "Comissão (% da taxa)", "Gerado", "Estornos", "Pago", "A pagar", "Pedido pendente", "Último pagamento"];
  const lines = rows.map((r) => [
    r.name, r.email, r.role === "manager" ? "Gerente" : "Funcionário", num(r.pct), num(r.accrued), num(r.clawbacks), num(r.paid), num(r.balance), num(r.pendingAmount), when(r.lastPaidAt),
  ]);
  const cell = (c: string) => `"${String(c).replace(/"/g, '""')}"`;
  return "\ufeff" + [head, ...lines].map((l) => l.map(cell).join(";")).join("\r\n");
}

/* ───────────── Pedidos da equipe ───────────── */

export const STAFF_KIND_LABEL: Record<string, string> = {
  acquirer_change: "Trocar adquirente de seller", acquirer_toggle: "Ligar/desligar adquirente", fee_change: "Mudança de taxa",
  seller_freeze: "Congelar seller", platform_setting: "Configuração da plataforma", other: "Outro",
};
/** Só estes tipos são executados pelo banco quando o dono aprova (`admin_decide_staff_action`). Os outros só registram a decisão. */
export const EXECUTED_ON_APPROVAL = new Set(["acquirer_change", "acquirer_toggle"]);
export const REQUEST_ROLE: Record<string, string> = { partner: "Sócio", manager: "Gerente", employee: "Funcionário" };

export interface RequestPayload { seller_email?: string | null; active?: boolean | null }
export const payloadOf = (p: unknown): RequestPayload => (p && typeof p === "object" ? (p as RequestPayload) : {});

/** Ligar ou desligar: `null` quando o pedido antigo não diz (aprovar desligaria a adquirente). */
export function requestDirection(kind: string, payload: unknown): "on" | "off" | null {
  if (kind !== "acquirer_toggle") return null;
  const a = payloadOf(payload).active;
  return a === true ? "on" : a === false ? "off" : null;
}

/** Título do pedido, com a direção escrita quando é ligar/desligar adquirente. */
export function requestTitle(kind: string, payload: unknown): string {
  if (kind === "acquirer_toggle") {
    const d = requestDirection(kind, payload);
    return d === "on" ? "Ligar adquirente" : d === "off" ? "Desligar adquirente" : "Ligar ou desligar adquirente (sem direção)";
  }
  return STAFF_KIND_LABEL[kind] ?? "Outro pedido";
}

/** Aprovar só quando o banco sabe o que fazer: ligar/desligar sem direção fica travado. */
export const canApproveRequest = (kind: string, payload: unknown) => kind !== "acquirer_toggle" || requestDirection(kind, payload) !== null;
