import { fmtDateTime } from "@/features/admin-finance/format";

export const PAGE_SIZE = 25;
/** Mínimo de caracteres para a busca de vendas (o servidor recusa menos que isso). */
export const SALE_SEARCH_MIN = 3;

export type DisputeType = "medpix" | "pre_med_pix" | "refund" | "chargeback";
export type TypeFilter = DisputeType | "all";
export type StatusFilter = "active" | "ready" | "seller" | "buyer" | "all";

export const TYPES: { value: DisputeType; label: string; hint: string }[] = [
  { value: "medpix", label: "MED Pix", hint: "O comprador contestou um Pix no banco. Só vale para venda paga com Pix." },
  { value: "pre_med_pix", label: "Pré-MED", hint: "Aviso do banco antes do MED formal. Só vale para venda paga com Pix." },
  { value: "chargeback", label: "Chargeback", hint: "O comprador contestou a compra com a operadora do cartão. Só vale para venda no cartão." },
  { value: "refund", label: "Reembolso", hint: "O comprador pede o dinheiro de volta. Vale para qualquer forma de pagamento." },
];
export const typeLabel = (t: string) => TYPES.find((x) => x.value === t)?.label ?? "Outro tipo";

/** Situações da lista (abas da tela). */
export const STATUS_PILLS: { value: StatusFilter; label: string }[] = [
  { value: "active", label: "Em aberto" },
  { value: "ready", label: "Prontas para decidir" },
  { value: "seller", label: "A favor do seller" },
  { value: "buyer", label: "Contra o seller" },
  { value: "all", label: "Todas" },
];

/** Como a venda foi paga, em português. */
export const methodLabel = (m: string | null) => (m === "pix" ? "Pix" : m === "credit_card" ? "Cartão" : m === "boleto" ? "Boleto" : m ? m : "—");

/* ───────── dados que vêm do servidor ───────── */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);
/** Número que pode não vir (servidor antigo): `null` em vez de 0. */
const numOrNull = (v: unknown) => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

export interface DisputeItem {
  id: string; transaction_id: string; seller_user_id: string; seller_name: string; seller_email: string | null;
  type: string; status: string; reason: string; amount: number; buyer_name: string | null; buyer_email: string | null;
  created_at: string; response_deadline: string | null; seller_response: string | null; seller_responded_at: string | null;
  admin_notes: string | null; fee_amount: number; resolved_at: string | null; external_ref: string | null; evidence: string[];
  held_amount: number; payment_method: string | null; tx_amount: number; product_name: string | null;
  /** Já dá para decidir: aberta ou em análise, com defesa do seller ou prazo vencido (conta do servidor). */
  ready: boolean;
  /** Números da VENDA (o `fee_amount` acima é a taxa da DISPUTA). `null` = o servidor não mandou. */
  tx_fee_amount: number | null; tx_net_amount: number | null; tx_refunded_amount: number | null; tx_fee_refunded_amount: number | null;
}
export interface DisputesSummary {
  all: number; active: number; open: number; in_review: number; seller: number; buyer: number;
  overdue: number; soon: number; held: number; active_amount: number; lost_amount: number; fees: number;
  /** Prontas para decidir (defesa recebida ou prazo vencido). `null` = o servidor não mandou. */
  ready: number | null;
}
/** Números do programa: seguem só o tipo, nunca a busca nem a situação escolhida. */
export interface DisputesProgram { active: number; ready: number; overdue: number; held: number }
export interface TypeCounts { all: number; medpix: number; pre_med_pix: number; refund: number; chargeback: number }
export interface DisputesPage { items: DisputeItem[]; total: number; summary: DisputesSummary; typeCounts: TypeCounts; program: DisputesProgram | null }

function parseItem(r: Record<string, unknown>): DisputeItem {
  return {
    id: str(r.id), transaction_id: str(r.transaction_id), seller_user_id: str(r.seller_user_id),
    seller_name: str(r.seller_name) || str(r.seller_email) || "Seller sem nome", seller_email: strOrNull(r.seller_email),
    type: str(r.type), status: str(r.status), reason: str(r.reason), amount: num(r.amount),
    buyer_name: strOrNull(r.buyer_name), buyer_email: strOrNull(r.buyer_email),
    created_at: str(r.created_at), response_deadline: strOrNull(r.response_deadline),
    seller_response: strOrNull(r.seller_response), seller_responded_at: strOrNull(r.seller_responded_at),
    admin_notes: strOrNull(r.admin_notes), fee_amount: num(r.fee_amount), resolved_at: strOrNull(r.resolved_at), external_ref: strOrNull(r.external_ref),
    evidence: Array.isArray(r.evidence) ? r.evidence.filter((e): e is string => typeof e === "string" && e.trim() !== "") : [],
    held_amount: num(r.held_amount), payment_method: strOrNull(r.payment_method), tx_amount: num(r.tx_amount), product_name: strOrNull(r.product_name),
    ready: r.ready === true,
    tx_fee_amount: numOrNull(r.tx_fee_amount), tx_net_amount: numOrNull(r.tx_net_amount),
    tx_refunded_amount: numOrNull(r.tx_refunded_amount), tx_fee_refunded_amount: numOrNull(r.tx_fee_refunded_amount),
  };
}

export function parseDisputesPage(raw: unknown): DisputesPage {
  if (!isObj(raw) || !Array.isArray(raw.items)) throw new Error("Resposta inesperada do servidor.");
  const s = isObj(raw.summary) ? raw.summary : {};
  const c = isObj(raw.type_counts) ? raw.type_counts : {};
  const pg = isObj(raw.program) ? raw.program : null;
  return {
    items: raw.items.filter(isObj).map(parseItem), total: num(raw.total),
    summary: {
      all: num(s.all), active: num(s.active), open: num(s.open), in_review: num(s.in_review), seller: num(s.seller), buyer: num(s.buyer),
      overdue: num(s.overdue), soon: num(s.soon), held: num(s.held), active_amount: num(s.active_amount), lost_amount: num(s.lost_amount), fees: num(s.fees),
      ready: numOrNull(s.ready),
    },
    program: pg ? { active: num(pg.active), ready: num(pg.ready), overdue: num(pg.overdue), held: num(pg.held) } : null,
    typeCounts: { all: num(c.all), medpix: num(c.medpix), pre_med_pix: num(c.pre_med_pix), refund: num(c.refund), chargeback: num(c.chargeback) },
  };
}

export interface DisputeEvent { id: string; event: string; note: string | null; created_at: string; actor_name: string | null }
export function parseEvents(raw: unknown): DisputeEvent[] {
  if (!Array.isArray(raw)) throw new Error("Resposta inesperada do servidor.");
  return raw.filter(isObj).map((e) => ({ id: str(e.id), event: str(e.event), note: strOrNull(e.note), created_at: str(e.created_at), actor_name: strOrNull(e.actor_name) }));
}

const EVENT_LABEL: Record<string, string> = {
  opened: "Disputa aberta",
  in_review: "Movida para análise",
  seller_responded: "Seller enviou a defesa",
  won_by_seller: "Decidida a favor do seller",
  lost_by_seller: "Decidida contra o seller",
  refund_payout_queued: "Repasse ao comprador criado em Reembolsos a confirmar",
  refund_pending_at_open: "Havia um reembolso aguardando confirmação",
};
export const eventLabel = (e: string) => EVENT_LABEL[e] ?? "Outra atualização";

export interface SaleHit {
  id: string; amount: number; refunded_amount: number; status: string; payment_method: string | null;
  customer_name: string | null; customer_email: string | null; created_at: string; is_simulated: boolean;
  seller_name: string | null; product_name: string | null; open_dispute: boolean; pending_refund: boolean;
  /** Líquido e taxa da venda; `null` = o servidor não mandou. */
  net_amount?: number | null; fee_amount?: number | null;
}
export function parseSales(raw: unknown): SaleHit[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error("Resposta inesperada do servidor.");
  return raw.filter(isObj).map((s) => ({
    id: str(s.id), amount: num(s.amount), refunded_amount: num(s.refunded_amount), status: str(s.status), payment_method: strOrNull(s.payment_method),
    customer_name: strOrNull(s.customer_name), customer_email: strOrNull(s.customer_email), created_at: str(s.created_at), is_simulated: s.is_simulated === true,
    seller_name: strOrNull(s.seller_name), product_name: strOrNull(s.product_name), open_dispute: s.open_dispute === true, pending_refund: s.pending_refund === true,
    net_amount: numOrNull(s.net_amount), fee_amount: numOrNull(s.fee_amount),
  }));
}

/** Busca de venda em página (`admin_search_sales_page`): pagas e reais primeiro; `hasMore` = há mais do que veio. */
export function parseSalesPage(raw: unknown): { items: SaleHit[]; hasMore: boolean } {
  if (!isObj(raw) || !Array.isArray(raw.items)) throw new Error("Resposta inesperada do servidor.");
  return { items: parseSales(raw.items), hasMore: raw.has_more === true };
}

/* ───────── situação ───────── */

export type Tone = "success" | "warning" | "info" | "neutral" | "destructive";
export const isActive = (d: Pick<DisputeItem, "status">) => d.status === "open" || d.status === "in_review";

export function statusInfo(d: Pick<DisputeItem, "status" | "seller_response">): { label: string; tone: Tone } {
  if (d.status === "resolved_seller") return { label: "A favor do seller", tone: "success" };
  if (d.status === "resolved_buyer") return { label: "Contra o seller", tone: "destructive" };
  if (d.status === "in_review") return { label: "Em análise", tone: "info" };
  if (d.status === "open") return d.seller_response ? { label: "Defesa recebida", tone: "info" } : { label: "Aguardando defesa", tone: "warning" };
  return { label: "Encerrada", tone: "neutral" };
}

/** "em 3 h", "em 2 dias", "há 5 h", "há 1 dia". */
export function relativeSpan(ms: number): string {
  const future = ms >= 0; const min = Math.floor(Math.abs(ms) / 60_000);
  let body: string;
  if (min < 1) return future ? "em instantes" : "agora há pouco";
  if (min < 60) body = `${min} min`;
  else if (min < 48 * 60) body = `${Math.floor(min / 60)} h`;
  else { const d = Math.floor(min / 1440); body = `${d} ${d === 1 ? "dia" : "dias"}`; }
  return future ? `em ${body}` : `há ${body}`;
}

/** Prazo que o seller tem para se defender. Some depois da decisão ou quando a defesa já chegou. */
export function deadlineInfo(d: Pick<DisputeItem, "status" | "response_deadline" | "seller_response">, now = Date.now()): { label: string; tone: Tone } | null {
  if (!isActive(d)) return null;
  if (d.seller_response) return { label: "Defesa enviada", tone: "info" };
  if (!d.response_deadline) return { label: "Sem prazo definido", tone: "neutral" };
  const t = new Date(d.response_deadline).getTime();
  if (Number.isNaN(t)) return { label: "Sem prazo definido", tone: "neutral" };
  const diff = t - now;
  if (diff < 0) return { label: `Prazo venceu ${relativeSpan(diff)}`, tone: "destructive" };
  if (diff < 48 * 3_600_000) return { label: `Prazo vence ${relativeSpan(diff)}`, tone: "warning" };
  return { label: `Prazo vence ${relativeSpan(diff)}`, tone: "neutral" };
}

export const dateLabel = fmtDateTime;

/* ───────── regras que o servidor também confere ───────── */

/** Forma de pagamento como o servidor confere (`open_dispute_core`): sem diferenciar maiúsculas; cartão aceita os nomes antigos. */
const method = (m: string | null | undefined) => String(m ?? "").trim().toLowerCase();
export const isPixMethod = (m: string | null | undefined) => method(m) === "pix";
export const isCardMethod = (m: string | null | undefined) => ["credit_card", "card", "cartao"].includes(method(m));
const methodName = (m: string | null) => (isCardMethod(m) ? "Cartão" : isPixMethod(m) ? "Pix" : methodLabel(m));

/** Tipo que não combina com a forma de pagamento da venda, ou `null` se tudo certo. */
export function typeProblem(type: DisputeType, sale: Pick<SaleHit, "payment_method"> | null): string | null {
  if (!sale) return null;
  if ((type === "medpix" || type === "pre_med_pix") && !isPixMethod(sale.payment_method)) return `${typeLabel(type)} só vale para venda no Pix. Esta foi paga com ${methodName(sale.payment_method)}.`;
  if (type === "chargeback" && !isCardMethod(sale.payment_method)) return `Chargeback só vale para venda no cartão. Esta foi paga com ${methodName(sale.payment_method)}.`;
  return null;
}

/** Situações em que o servidor aceita abrir disputa (`open_dispute_core`) e reembolsar (`admin_refund_transaction`). */
const DISPUTE_OK = new Set(["approved", "paid", "completed"]);
const REFUND_OK = new Set(["approved", "paid", "completed", "partially_refunded"]);
export const remainingOf = (s: Pick<SaleHit, "amount" | "refunded_amount">) => Math.max(0, Math.round((s.amount - s.refunded_amount) * 100) / 100);

/** O servidor recusa abrir disputa (pelo admin) em venda com reembolso aguardando confirmação. */
export const PENDING_REFUND_TEXT = "Esta venda tem um reembolso aguardando confirmação. Decida antes em Reembolsos a confirmar.";
export const isPendingRefundError = (e: unknown) => /reembolso pendente/i.test(String((e as { message?: unknown } | null)?.message ?? ""));

/** Motivo de a venda não poder receber uma disputa nova, ou `null`. */
export function saleBlockedForDispute(s: SaleHit): string | null {
  if (s.is_simulated) return "Venda simulada não gera disputa.";
  if (s.open_dispute || s.status === "disputed") return "Já existe uma disputa em aberto nesta venda.";
  if (remainingOf(s) <= 0) return "Esta venda já foi toda reembolsada.";
  if (!DISPUTE_OK.has(s.status)) return "Esta venda não está paga.";
  if (s.pending_refund) return PENDING_REFUND_TEXT;
  return null;
}
export function saleBlockedForRefund(s: SaleHit): string | null {
  if (s.is_simulated) return "Venda simulada não é reembolsada.";
  if (s.open_dispute || s.status === "disputed") return "Venda em disputa: decida a disputa antes de reembolsar.";
  if (s.pending_refund) return "Já existe um reembolso aguardando confirmação nesta venda.";
  if (remainingOf(s) <= 0) return "Esta venda já foi toda reembolsada.";
  if (!REFUND_OK.has(s.status)) return "Esta venda não está paga.";
  return null;
}

/** Referência do banco/adquirente: opcional; quando vem, de 3 a 120 caracteres (o servidor confere e não deixa repetir). */
export function refProblem(ref: string): string | null {
  const r = ref.trim();
  if (!r) return null;
  if (r.length < 3) return "A referência do banco precisa de pelo menos 3 caracteres.";
  if (r.length > 120) return "Use no máximo 120 caracteres.";
  return null;
}

export function checkOpen(sale: SaleHit | null, type: DisputeType, reason: string, days: number): string | null {
  if (!sale) return "Escolha a venda.";
  const blocked = saleBlockedForDispute(sale);
  if (blocked) return blocked;
  const t = typeProblem(type, sale);
  if (t) return t;
  if (reason.trim().length < 5) return "Explique o motivo (mínimo 5 caracteres).";
  if (!Number.isInteger(days) || days < 1 || days > 30) return "O prazo de defesa vai de 1 a 30 dias.";
  return null;
}

export function checkRefund(sale: SaleHit | null, amount: number, reason: string): string | null {
  if (!sale) return "Escolha a venda.";
  const blocked = saleBlockedForRefund(sale);
  if (blocked) return blocked;
  if (!(amount > 0)) return "Informe o valor a reembolsar.";
  if (amount > remainingOf(sale) + 0.001) return "O valor passa do que ainda pode ser reembolsado.";
  if (reason.trim().length < 5) return "Explique o motivo (mínimo 5 caracteres).";
  return null;
}

/** Texto curto do reembolso digitado: só aparece com um valor que o servidor aceitaria. */
export function refundScope(sale: Pick<SaleHit, "amount" | "refunded_amount">, amount: number): string | null {
  const left = remainingOf(sale);
  if (!(amount > 0) || amount > left + 0.001) return null;
  return amount < left - 0.001 ? "Reembolso parcial: a venda e o acesso do comprador continuam." : "Reembolso total: o acesso do comprador é removido e as comissões são estornadas.";
}

export function checkDecision(outcome: "seller" | "buyer", note: string, fee: number, amount: number): string | null {
  if (note.trim().length < 5) return "Escreva a justificativa da decisão (mínimo 5 caracteres).";
  if (outcome === "buyer") {
    if (!(fee >= 0)) return "A taxa não pode ser negativa.";
    if (fee > amount) return "A taxa não pode passar do valor da disputa.";
  }
  return null;
}

/* ───────── o que a decisão faz no saldo ───────── */

/** Regra de Configurações: a taxa da venda volta (true) ou fica com a plataforma (false). `null` = não deu para ler. */
export interface FeePolicy { refund: boolean | null; dispute: boolean | null }
export function parseFeePolicy(raw: unknown): FeePolicy {
  const o = isObj(raw) ? raw : {};
  const b = (v: unknown) => (typeof v === "boolean" ? v : null);
  return { refund: b(o.return_fee), dispute: b(o.dispute_return_fee) };
}
/** A regra que vale para o tipo: disputa de reembolso segue a chave do reembolso; MED e chargeback, a de disputa. */
export const feeReturned = (type: string, p: FeePolicy | null | undefined): boolean | null => (p ? (type === "refund" ? p.refund : p.dispute) : null);

/**
 * Números da venda que a lista já manda por item (`tx_*`), no formato de `keptFeeOf`. `null` = o servidor não mandou
 * (a tela usa a venda lida de `transactions`).
 */
export function saleNumbersOf(d: Pick<DisputeItem, "tx_amount" | "tx_fee_amount" | "tx_refunded_amount">): { amount: number; fee_amount: number; refunded_amount: number } | null {
  if (d.tx_fee_amount === null) return null;
  return { amount: d.tx_amount, fee_amount: d.tx_fee_amount, refunded_amount: d.tx_refunded_amount ?? 0 };
}

/** Parte da taxa da venda que o servidor debita a mais quando a regra não devolve (`dispute_fee_keep_<id>`). */
export function keptFeeOf(tx: { amount: number; fee_amount: number; refunded_amount: number } | null | undefined): number | null {
  if (!tx || !(tx.amount > 0)) return null;
  return Math.round((tx.fee_amount * (tx.amount - tx.refunded_amount) / tx.amount) * 100) / 100;
}

export interface DecisionPlan {
  /** Frases do que acontece, na ordem. */
  lines: string[];
  /** Quanto sai do saldo do seller com esta decisão; `null` quando não dá para saber o total (regra ou venda não lidas). */
  debit: number | null;
  /** Uma frase para a confirmação de senha. */
  summary: string;
}

/**
 * O que a decisão provoca, com os números que o servidor usa (`handle_dispute_balance`): o líquido congelado na
 * abertura, a taxa da venda quando a regra manda ficar com ela e a taxa da disputa informada.
 */
export function decisionPlan(
  outcome: "seller" | "buyer",
  d: Pick<DisputeItem, "held_amount" | "type" | "amount">,
  fee: number,
  ctx: { returned: boolean | null; keptFee: number | null },
  fmt: (n: number) => string,
): DecisionPlan {
  if (outcome === "seller") {
    return {
      lines: [`${fmt(d.held_amount)} voltam para o saldo do seller.`, "A venda volta a ser aprovada.", "A decisão é definitiva."],
      debit: 0,
      summary: `O seller ganha: ${fmt(d.held_amount)} voltam para o saldo dele.`,
    };
  }
  const lines = [`${fmt(d.held_amount)} que estavam congelados desde a abertura.`];
  let debit: number | null = d.held_amount;
  if (ctx.returned === false) {
    if (ctx.keptFee !== null) {
      if (ctx.keptFee > 0) lines.push(`Sai também ${fmt(ctx.keptFee)} da taxa da venda, que a regra de Configurações não devolve.`);
      debit = debit + ctx.keptFee;
    } else {
      lines.push("Sai também a parte da taxa da venda, que a regra de Configurações não devolve.");
      debit = null;
    }
  } else if (ctx.returned === null) {
    lines.push("A taxa da venda pode sair também, conforme a regra de Configurações (não foi possível ler a regra agora).");
    debit = null;
  }
  const disputeFee = fee > 0 ? fee : 0;
  if (disputeFee > 0) { lines.push(`É debitada a taxa da disputa de ${fmt(disputeFee)}.`); if (debit !== null) debit += disputeFee; }
  if (d.type === "refund") lines.push("A venda fica como reembolsada, o acesso do comprador é removido e nasce um pedido em Reembolsos a confirmar para você devolver o dinheiro ao comprador.");
  else lines.push("A venda vira chargeback, o acesso do comprador é removido e as comissões de quem participou dela são estornadas. Não nasce pedido de repasse.");
  lines.push("A decisão é definitiva.");
  if (debit !== null) debit = Math.round(debit * 100) / 100;
  return { lines, debit, summary: debit !== null ? `O seller perde: saem ${fmt(debit)} do saldo dele.` : `O seller perde: saem pelo menos ${fmt(d.held_amount + disputeFee)} do saldo dele.` };
}

/** Tipo que serve para a venda escolhida (Pix → MED Pix, cartão → chargeback, o resto → reembolso). Mantém o atual se já combina. */
export function fitType(current: DisputeType, sale: Pick<SaleHit, "payment_method">): DisputeType {
  if (!typeProblem(current, sale)) return current;
  return isPixMethod(sale.payment_method) ? "medpix" : isCardMethod(sale.payment_method) ? "chargeback" : "refund";
}

export const shortId = (id: string) => id.slice(0, 8);

/* ───────── tela ───────── */

/** Tipo com que cada id do menu abre a tela (`disputes`, se o coordenador criar o item único, abre com todos). */
export function typeForTab(tab: string | null | undefined): TypeFilter {
  if (tab === "chargeback") return "chargeback";
  if (tab === "refunds") return "refund";
  if (tab === "premed") return "pre_med_pix";
  if (tab === "medpix") return "medpix";
  return "all";
}

/** Fio da linha: vermelho com o prazo vencido, âmbar a menos de 48 h. */
export function deadlineTone(d: Pick<DisputeItem, "status" | "response_deadline" | "seller_response">, now = Date.now()): "bad" | "warn" | undefined {
  const dl = deadlineInfo(d, now);
  return dl?.tone === "destructive" ? "bad" : dl?.tone === "warning" ? "warn" : undefined;
}

/** Página que ainda existe depois que a lista encolheu (decidir a última de uma página). */
export const lastPage = (total: number, size = PAGE_SIZE) => Math.max(1, Math.ceil(total / size));

/** Quantas vendas a busca traz por vez (`admin_search_sales_page`, `_limit`). */
export const SALE_SEARCH_LIMIT = 15;

/** Pedaços de um texto com os endereços http(s) separados, para virar link seguro. */
export function linkify(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  const re = /https?:\/\/[^\s<>"']+/gi;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const raw = m[0].replace(/[),.;:!?]+$/, "");
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: raw, href: raw });
    last = at + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/**
 * Erro do servidor para a tela. As mensagens das funções de disputa já vêm em português e às vezes trazem um valor
 * ("passa do que ainda pode ser reembolsado (R$ 1.404,00)"), que o `friendlyError` confundiria com o código 404.
 */
export function disputeError(e: unknown, fallback: string, friendly: (e: unknown, f: string) => string): string {
  const raw = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message ?? "") : typeof e === "string" ? e : "";
  if (raw && raw.length <= 160 && /R\$\s?\d|\d+,\d{2}/.test(raw) && !/relation|column|constraint|pg_|postgres|jwt/i.test(raw)) return raw;
  return friendly(e, fallback);
}
