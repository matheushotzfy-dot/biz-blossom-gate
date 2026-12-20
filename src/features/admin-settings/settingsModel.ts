import { brl } from "@/features/admin-finance/types";

/* Regras e leitura das Configurações do admin. Puro (sem React), testado em src/test/admin-settings.test.tsx. */

export type FeeKind = "percentage" | "fixed";
export interface FeeRow { id: string; name: string; fee_type: FeeKind; value: number }
export interface ReleaseOverride { user_id: string; name: string; email: string | null; days: number; updated_at: string | null }
export interface HistoryItem {
  id: string; action: string; created_at: string; admin_name: string | null; details: Record<string, unknown>;
  /** O que mudou (id do seller nas mudanças por seller) e o nome dele, quando o servidor manda. */
  entity_id?: string | null; seller_name?: string | null;
}

export interface SettingsData {
  fees: FeeRow[];
  individualFeeSellers: number;
  maxTicket: { value: number; configured: boolean; updatedAt: string | null; updatedBy: string | null; individual: number };
  release: { globalDays: number; updatedAt: string | null; updatedBy: string | null; overrides: ReleaseOverride[]; overridesTotal: number };
  signup: { requireEmailVerification: boolean; configured: boolean; updatedAt: string | null; updatedBy: string | null };
  history: HistoryItem[];
  generatedAt: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, d = 0) => { const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN; return Number.isFinite(n) ? n : d; };
const strOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);

export function parseSettings(raw: unknown): SettingsData {
  if (!isObj(raw) || !Array.isArray(raw.fees)) throw new Error("Resposta inesperada das configurações");
  const t = isObj(raw.max_ticket) ? raw.max_ticket : {};
  const r = isObj(raw.release) ? raw.release : {};
  const s = isObj(raw.signup) ? raw.signup : {};
  return {
    fees: raw.fees.filter(isObj).filter((f) => typeof f.id === "string" && typeof f.name === "string").map((f) => ({
      id: String(f.id), name: String(f.name), fee_type: f.fee_type === "percentage" ? "percentage" : "fixed", value: num(f.value),
    })),
    individualFeeSellers: num(raw.individual_fee_sellers),
    maxTicket: { value: num(t.value, 10000), configured: t.configured === true, updatedAt: strOrNull(t.updated_at), updatedBy: strOrNull(t.updated_by), individual: num(t.individual) },
    release: {
      globalDays: num(r.global_days, 7), updatedAt: strOrNull(r.updated_at), updatedBy: strOrNull(r.updated_by), overridesTotal: num(r.overrides_total),
      overrides: (Array.isArray(r.overrides) ? r.overrides : []).filter(isObj).filter((o) => typeof o.user_id === "string").map((o) => ({
        user_id: String(o.user_id), name: strOrNull(o.name) ?? "Seller sem nome", email: strOrNull(o.email), days: num(o.days, 7), updated_at: strOrNull(o.updated_at),
      })),
    },
    signup: { requireEmailVerification: s.require_email_verification !== false, configured: s.configured === true, updatedAt: strOrNull(s.updated_at), updatedBy: strOrNull(s.updated_by) },
    history: (Array.isArray(raw.history) ? raw.history : []).filter(isObj).filter((h) => typeof h.id === "string").map((h) => ({
      id: String(h.id), action: String(h.action ?? ""), created_at: String(h.created_at ?? ""), admin_name: strOrNull(h.admin_name), details: isObj(h.details) ? h.details : {},
      entity_id: strOrNull(h.entity_id), seller_name: strOrNull(h.seller_name),
    })),
    generatedAt: strOrNull(raw.generated_at),
  };
}

/* ───────── taxas ───────── */

export type FeeGroupId = "pix" | "card" | "boleto" | "withdrawal" | "other" | "extra";
interface FeeMeta { group: FeeGroupId; label: string; short: string; hint?: string }

// Os nomes são o contrato com o banco (o gatilho do saque e `split_transaction_fee` procuram por eles): a tela só troca o valor.
const FEE_META: Record<string, FeeMeta> = {
  "Taxa PIX": { group: "pix", label: "Percentual por venda", short: "Pix, percentual" },
  "Taxa Fixa PIX": { group: "pix", label: "Valor fixo por venda", short: "Pix, valor fixo" },
  "Taxa Cartão": { group: "card", label: "Percentual por venda", short: "Cartão, percentual" },
  "Taxa Fixa Cartão": { group: "card", label: "Valor fixo por venda", short: "Cartão, valor fixo" },
  "Taxa Boleto Percentual": { group: "boleto", label: "Percentual por venda", short: "Boleto, percentual" },
  "Taxa Fixa Boleto": { group: "boleto", label: "Valor fixo por venda", short: "Boleto, valor fixo" },
  "Taxa Boleto": { group: "boleto", label: "Valor fixo de reserva", short: "Boleto, valor fixo de reserva", hint: "Só vale quando o valor fixo por venda não existe." },
  "Taxa de Saque": { group: "withdrawal", label: "Valor por saque", short: "Saque", hint: "Descontado de cada saque pedido a partir de agora." },
  "Taxa Fixa por Transação": { group: "other", label: "Valor fixo por venda", short: "Outros meios, valor fixo", hint: "Para vendas que não são Pix, cartão nem boleto." },
};

export const FEE_GROUPS: { id: FeeGroupId; title: string }[] = [
  { id: "pix", title: "Pix" }, { id: "card", title: "Cartão de crédito" }, { id: "boleto", title: "Boleto" },
  { id: "withdrawal", title: "Saque" }, { id: "other", title: "Outros meios" }, { id: "extra", title: "Outras taxas" },
];

export interface FeeLine extends FeeRow { label: string; hint?: string }

/**
 * "Taxa Boleto" só é lida como reserva quando "Taxa Fixa Boleto" não existe (`Taxas.tsx`): com as duas, a reserva
 * nunca vale e a linha só confundia. Ela volta para a tela se um dia o fixo por venda deixar de existir.
 */
export const visibleFees = (fees: FeeRow[]): FeeRow[] =>
  fees.some((f) => f.name === "Taxa Fixa Boleto") ? fees.filter((f) => f.name !== "Taxa Boleto") : fees;

export function groupFees(fees: FeeRow[]): { id: FeeGroupId; title: string; lines: FeeLine[] }[] {
  const rank = (n: string) => Object.keys(FEE_META).indexOf(n);
  return FEE_GROUPS.map((g) => ({
    ...g,
    lines: fees
      .filter((f) => (FEE_META[f.name]?.group ?? "extra") === g.id)
      .sort((a, b) => (rank(a.name) - rank(b.name)) || a.name.localeCompare(b.name))
      .map((f) => ({ ...f, label: FEE_META[f.name]?.label ?? f.name, hint: FEE_META[f.name]?.hint })),
  })).filter((g) => g.lines.length > 0);
}
export const feeShortName = (name: string) => FEE_META[name]?.short ?? name;

/** Uma linha da tela de taxas: a forma de pagamento com o percentual e o fixo lado a lado. */
export interface FeeRowView { id: string; title: string; hint?: string; pct: FeeLine | null; fixed: FeeLine | null }
const ROW_HINT: Partial<Record<FeeGroupId, string>> = {
  withdrawal: "Descontada de cada saque pedido a partir de agora.",
  other: "Para vendas que não são Pix, cartão nem boleto.",
};

/** Agrupa as taxas em linhas: Pix, Cartão, Boleto, Outros meios e Saque; taxa com nome desconhecido ganha a própria linha. */
export function feeRows(fees: FeeRow[]): FeeRowView[] {
  const rows: FeeRowView[] = [];
  for (const g of groupFees(visibleFees(fees))) {
    if (g.id === "extra") {
      for (const l of g.lines) rows.push({ id: l.id, title: l.name, pct: l.fee_type === "percentage" ? l : null, fixed: l.fee_type === "fixed" ? l : null });
      continue;
    }
    const pcts = g.lines.filter((l) => l.fee_type === "percentage");
    const fixes = g.lines.filter((l) => l.fee_type === "fixed");
    rows.push({ id: g.id, title: g.id === "withdrawal" ? "Saque" : g.title, hint: ROW_HINT[g.id], pct: pcts[0] ?? null, fixed: fixes[0] ?? null });
    // mais de uma taxa do mesmo tipo no mesmo meio: as sobras ganham linha própria em vez de sumir
    for (const l of [...pcts.slice(1), ...fixes.slice(1)]) rows.push({ id: l.id, title: `${g.title}, ${l.label.toLowerCase()}`, pct: l.fee_type === "percentage" ? l : null, fixed: l.fee_type === "fixed" ? l : null });
  }
  return rows;
}

export type FeeDraft = Record<string, string>;
export const feeDraft = (fees: FeeRow[]): FeeDraft => Object.fromEntries(fees.map((f) => [f.id, feeInputText(f.value)]));

/** Confere o rascunho inteiro: os erros por campo e a lista do que muda (na ordem da tela). */
export function checkFeeDraft(fees: FeeRow[], draft: FeeDraft): { errors: Record<string, string>; changes: { fee: FeeRow; to: number }[] } {
  const errors: Record<string, string> = {};
  const changes: { fee: FeeRow; to: number }[] = [];
  const order = feeRows(fees).flatMap((r) => [r.pct, r.fixed]).filter((f): f is FeeLine => !!f);
  for (const f of order) {
    const text = draft[f.id] ?? feeInputText(f.value);
    const res = checkFee(text, f);
    if ("error" in res) errors[f.id] = res.error;
    else if (res.value !== f.value) changes.push({ fee: f, to: res.value });
  }
  return { errors, changes };
}

/** "Pix, percentual: de 5,99% para 4,99%" */
export const feeChangeText = (c: { fee: FeeRow; to: number }) => `${feeShortName(c.fee.name)}: de ${fmtFee(c.fee.fee_type, c.fee.value)} para ${fmtFee(c.fee.fee_type, c.to)}`;

export const feeLimit = (f: Pick<FeeRow, "fee_type" | "name">) => (f.fee_type === "percentage" ? 50 : f.name === "Taxa de Saque" ? 500 : 100);

export function fmtFee(kind: FeeKind, value: number): string {
  return kind === "percentage" ? `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%` : brl(value);
}
/** Valor como o admin digita (vírgula decimal, sem símbolo). */
export const feeInputText = (value: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

/** Lê o que foi digitado: `5`, `5,5`, `5.49`, `4,99`. Sem milhar (a maior taxa é R$ 500). */
export function checkFee(text: string, fee: Pick<FeeRow, "fee_type" | "name">): { value: number } | { error: string } {
  const t = text.trim();
  if (!t) return { error: "Informe o valor." };
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(t)) return { error: "Use só números, com até 2 casas decimais." };
  const value = Number(t.replace(",", "."));
  const max = feeLimit(fee);
  if (value > max) return { error: `O máximo é ${fmtFee(fee.fee_type, max)}.` };
  return { value };
}

/* ───────── limite de ticket ───────── */

export const TICKET_MIN = 1;
export const TICKET_MAX = 1_000_000;
export function checkTicket(value: number | null): string | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return "Informe o limite.";
  if (value < TICKET_MIN || value > TICKET_MAX) return `O limite fica entre ${brl(TICKET_MIN)} e ${brl(TICKET_MAX)}.`;
  return null;
}

export type TicketScope = "new" | "all";

/** Aviso depois de salvar o limite, com as contagens do servidor (`sellers_got_old_limit`, `sellers_had_own_limit`). */
export function ticketSavedText(scope: TicketScope, raw: unknown): string {
  const r = isObj(raw) ? raw : {};
  if (scope === "all") {
    const cleared = num(r.overrides_cleared);
    return cleared > 0 ? `Limite aplicado a todos os sellers. ${cleared} ${cleared === 1 ? "limite próprio foi apagado" : "limites próprios foram apagados"}.` : "Limite aplicado a todos os sellers.";
  }
  if (r.sellers_got_old_limit === undefined) return "Novo limite salvo. Quem já tinha conta continua com o limite que tinha.";
  const got = num(r.sellers_got_old_limit);
  const had = num(r.sellers_had_own_limit);
  const parts = [
    got > 0 ? `${got} ${got === 1 ? "seller ficou" : "sellers ficaram"} com o limite antigo como próprio` : null,
    had > 0 ? `${had} já ${had === 1 ? "tinha" : "tinham"} limite próprio e não ${had === 1 ? "mudou" : "mudaram"}` : null,
  ].filter(Boolean);
  return parts.length ? `Novo limite salvo para contas novas. ${parts.join("; ")}.` : "Novo limite salvo para contas novas.";
}
export const TICKET_SCOPES: { value: TicketScope; title: string; hint: (current: number, individual: number) => string }[] = [
  { value: "new", title: "Só para quem criar conta depois", hint: (cur) => `Quem já tem conta continua com ${brl(cur)}, guardado como limite próprio.` },
  { value: "all", title: "Para todos os sellers", hint: (_c, ind) => (ind > 0 ? `Apaga ${ind} ${ind === 1 ? "limite próprio" : "limites próprios"}.` : "Ninguém tem limite próprio hoje.") },
];

/* ───────── prazo do cartão ───────── */

export const RELEASE_OPTIONS = [1, 7, 15, 30] as const;
export const releaseLabel = (d: number) => `D+${d}`;

/* ───────── motivo ───────── */

export const REASON_MIN = 5;
export const checkReason = (text: string): string | null => (text.trim().length < REASON_MIN ? "Escreva o motivo (mínimo 5 caracteres)." : null);

export const REASON_PRESETS = {
  fees: ["Acordo comercial com os sellers", "Voltar ao padrão da plataforma"],
  platformFees: ["Novo preço da plataforma", "Correção de valor digitado errado"],
  ticket: ["Reduzir o risco de fraude", "Liberar vendas de ticket mais alto", "Padronizar para todos"],
  release: ["Reduzir o risco de chargeback", "Seller com histórico limpo", "Voltar ao padrão"],
  email: ["Ainda sem envio de e-mail configurado", "Teste interno"],
} as const;

/* ───────── histórico ───────── */

const d = (v: unknown) => (isObj(v) ? v : {});
export type HistoryTopic = "fees" | "release" | "limits" | "refunds" | "crypto" | "reserve";
export interface HistoryLine { title: string; detail: string | null; reason: string | null; topic: HistoryTopic }

const fromTo = (a: string, b: string) => `De ${a} para ${b}`;

const CRYPTO_TERM: Record<string, string> = {
  fee_pct: "taxa", spread: "margem sobre a cotação", quote_seconds: "validade da cotação", min_usdt: "mínimo em USDT",
  first_limit: "limite do primeiro saque", daily_limit: "limite por dia",
};
/** "Mudou: taxa e limite por dia." a partir de `before`/`after` do registro. */
function cryptoChanged(x: Record<string, unknown>): string | null {
  const a = d(x.before); const b = d(x.after);
  const keys = Object.keys(CRYPTO_TERM).filter((k) => k in b && num(a[k], NaN) !== num(b[k], NaN));
  if (!keys.length) return null;
  const names = keys.map((k) => CRYPTO_TERM[k]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
  return `Mudou: ${list}.`;
}

export function describeHistory(h: HistoryItem): HistoryLine {
  const x = d(h.details);
  const seller = h.seller_name ?? null;
  const reason = typeof x.reason === "string" && x.reason.trim() ? x.reason.trim() : null;
  switch (h.action) {
    case "platform_fee_update": {
      const kind: FeeKind = x.fee_type === "percentage" ? "percentage" : "fixed";
      return { title: "Taxa alterada", detail: `${feeShortName(String(x.name ?? "Taxa"))}: de ${fmtFee(kind, num(x.from))} para ${fmtFee(kind, num(x.to))}`, reason, topic: "fees" };
    }
    case "custom_fees_reset": {
      const n = num(x.sellers);
      return { title: "Taxas próprias zeradas", detail: `${n} ${n === 1 ? "seller voltou" : "sellers voltaram"} às taxas da plataforma`, reason, topic: "fees" };
    }
    case "max_ticket_set":
      return { title: "Limite por venda alterado", detail: `${fromTo(brl(num(x.from)), brl(num(x.to)))}, ${x.scope === "all" ? "para todos" : "só para quem criar conta depois"}`, reason, topic: "limits" };
    case "card_release_set":
      return { title: x.scope === "seller" ? (seller ? `Prazo do cartão de ${seller}` : "Prazo do cartão de um seller") : "Prazo padrão do cartão", detail: fromTo(releaseLabel(num(x.from)), releaseLabel(num(x.to))), reason, topic: "release" };
    case "card_release_clear":
      return { title: seller ? `Prazo próprio de ${seller} removido` : "Prazo próprio removido", detail: `Voltou ao padrão, de ${releaseLabel(num(x.from))} para ${releaseLabel(num(x.to))}`, reason, topic: "release" };
    case "email_verification_set":
      return { title: x.enabled === true ? "Confirmação de e-mail ligada" : "Confirmação de e-mail desligada", detail: null, reason, topic: "limits" };
    case "refund_fee_policy_set":
      return { title: x.return_fee === false ? "Taxa fica com a plataforma no reembolso" : "Taxa volta a ser devolvida no reembolso", detail: null, reason, topic: "refunds" };
    case "dispute_fee_policy_set":
      return { title: x.return_fee === false ? "Taxa fica com a plataforma em MED e chargeback" : "Taxa volta a ser devolvida em MED e chargeback", detail: null, reason, topic: "refunds" };
    case "crypto_terms_set":
      return { title: "Condições do saque em cripto alteradas", detail: cryptoChanged(x), reason, topic: "crypto" };
    default:
      return { title: "Mudança registrada", detail: null, reason, topic: "fees" };
  }
}

/** Uma entrada do histórico já pronta para a tela (configurações e retenção juntas). */
export interface HistoryEntry { id: string; at: string; admin: string | null; title: string; detail: string | null; reason: string | null; topic: HistoryTopic }

export const HISTORY_TOPICS: { value: "all" | HistoryTopic; label: string }[] = [
  { value: "all", label: "Tudo" }, { value: "fees", label: "Taxas" }, { value: "release", label: "Prazo e retenção" }, { value: "limits", label: "Limite e cadastro" },
  { value: "crypto", label: "Cripto" },
];
/** Prazo e retenção ficam juntos no filtro, como na tela; a taxa em reembolso, MED e chargeback entra em Taxas. */
export const topicMatches = (filter: "all" | HistoryTopic, topic: HistoryTopic) =>
  filter === "all" || filter === topic || (filter === "release" && topic === "reserve") || (filter === "fees" && topic === "refunds");

/** Junta e ordena do mais novo para o mais antigo. */
export function mergeHistory(...lists: HistoryEntry[][]): HistoryEntry[] {
  const seen = new Set<string>();
  return lists.flat().filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

export const settingsHistoryEntries = (items: HistoryItem[]): HistoryEntry[] =>
  items.map((h) => { const l = describeHistory(h); return { id: `s-${h.id}`, at: h.created_at, admin: h.admin_name, title: l.title, detail: l.detail, reason: l.reason, topic: l.topic }; });

/** "Alterado há 3 h, por Ana." */
export const changedBy = (verb: string, at: string, by: string | null) => {
  const when = whenLabel(at);
  return `${verb} ${/^\d/.test(when) ? `em ${when}` : when}${by ? `, por ${by}` : ""}.`;
};

/** "há 3 min", "ontem às 14:05"… no horário de Brasília. */
export function whenLabel(iso: string | null, now = Date.now()): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diff = Math.max(0, now - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `há ${hr} h`;
  return new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).replace(",", " às");
}
