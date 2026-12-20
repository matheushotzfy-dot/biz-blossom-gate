/**
 * Regras puras da aba Verificações do admin: opções de gerente na aprovação, textos do resultado, página válida da
 * fila e ajuda da busca. Nada aqui fala com o servidor.
 */
import type { Tone } from "@/features/admin-ui";
import type { KycDocType } from "@/components/kyc/kycSteps";
import { REJECT_PRESETS, reviewActionError, type QueueFilter, type QueueItem } from "@/features/kyc/kycReviewModel";

/* ───────────── Gerente na aprovação (`admin_approve_seller_decision`) ───────────── */

/** O que o servidor faz com o gerente: ver a migration `20261220090000_aprovacao_gerente_escolha.sql`. */
export type ManagerMode = "none" | "default" | "keep" | "choose";

export interface ManagerOption {
  value: string; label: string; mode: ManagerMode; manager: string | null; hint: string;
  /** Pedaço da frase da confirmação: "sem gerente", "na carteira de Ana". */
  phrase: string;
}

export interface ManagerContext {
  /** Gerente atual da conta: `undefined` = ainda lendo, `null` = nenhum, `false` = a leitura falhou. */
  current: { id: string; name: string } | null | undefined | false;
  /** Lista de gerentes: `null` = falhou (só sobram as opções sem escolher nome). */
  list: { user_id: string; name: string }[] | null;
  defaultId: string | null;
  defaultName: string | null;
}

/**
 * Opções do seletor "Gerente da carteira", a primeira é a escolhida por padrão.
 * Com gerente atual: manter (padrão) ou passar para outro. "Sem gerente" não aparece, porque o servidor não tira um
 * vínculo que já existe na aprovação (isso é outra ação, em Gerentes).
 * Sem gerente: o padrão (se houver), sem gerente, ou um gerente.
 * Leitura do atual falhou: "default" (o servidor mantém o atual se houver; senão usa o padrão) ou escolher um.
 */
export function managerOptions(ctx: ManagerContext): ManagerOption[] {
  const others = (exclude: string | null, verb: string) => (ctx.list ?? []).filter((m) => m.user_id !== exclude).map((m): ManagerOption => ({
    value: `m:${m.user_id}`, label: `${verb} ${m.name}`, mode: "choose", manager: m.user_id, hint: `A conta entra na carteira de ${m.name}.`, phrase: `na carteira de ${m.name}`,
  }));
  const cur = ctx.current;
  if (cur === undefined) return [];
  if (cur === false) {
    return [
      { value: "default", label: "Manter o atual ou usar o padrão", mode: "default", manager: null, hint: "Se a conta já tem gerente, ele continua; se não tem, entra o gerente padrão.", phrase: "com o gerente atual ou o padrão" },
      ...others(null, "Vincular a"),
    ];
  }
  if (cur) {
    return [
      { value: "keep", label: `Manter ${cur.name}`, mode: "keep", manager: null, hint: `A conta continua na carteira de ${cur.name}.`, phrase: `na carteira de ${cur.name}` },
      ...others(cur.id, "Passar para"),
    ];
  }
  const def: ManagerOption = ctx.defaultName
    ? { value: "default", label: `Gerente padrão: ${ctx.defaultName}`, mode: "default", manager: null, hint: `A conta entra na carteira de ${ctx.defaultName}.`, phrase: `na carteira de ${ctx.defaultName}` }
    : { value: "default", label: "Gerente padrão (nenhum definido)", mode: "default", manager: null, hint: "Não há gerente padrão: a conta fica sem gerente.", phrase: "sem gerente" };
  return [
    def,
    { value: "none", label: "Sem gerente", mode: "none", manager: null, hint: "A conta fica sem gerente e ninguém ganha comissão sobre ela.", phrase: "sem gerente" },
    ...others(ctx.defaultId, "Vincular a"),
  ];
}

/** Frase da confirmação de senha: diz o nome e com quem a conta fica. */
export const approvalPhrase = (name: string, option: ManagerOption | undefined) =>
  `Aprovar a verificação de ${name}${option ? `, ${option.phrase}` : ""}. O seller é avisado e passa a operar.`;

/* ───────────── Fila ───────────── */

export const PAGE_SIZE = 25;

const FILTERS: QueueFilter[] = ["pending_review", "pending", "rejected", "approved", "all"];
export const asFilter = (v: string | null): QueueFilter => (FILTERS.includes(v as QueueFilter) ? (v as QueueFilter) : "pending_review");

/**
 * A fila encolheu (decisão nossa ou de outra pessoa) e a página atual ficou vazia: volta para a última página que
 * existe. `null` = está tudo certo.
 */
export function pageAfterShrink(page: number, itemsOnPage: number, total: number, size = PAGE_SIZE): number | null {
  if (itemsOnPage > 0 || page <= 1) return null;
  const last = Math.max(1, Math.ceil(total / size));
  return last < page ? last : null;
}

/** A próxima em análise da página, depois da que acabou de ser decidida (ou a primeira antes dela). */
export function nextPending(items: QueueItem[], decidedId: string): QueueItem | null {
  const idx = items.findIndex((i) => i.userId === decidedId);
  const pend = (i: QueueItem) => i.status === "pending_review" && i.userId !== decidedId;
  return items.find((i, k) => k > idx && pend(i)) ?? items.find(pend) ?? null;
}

/**
 * Ajuda quando a busca não acha ninguém. CPF ou CNPJ inteiro (11 ou 14 dígitos) o servidor compara com o documento
 * de verdade; com menos dígitos, só com os números que ficam à mostra no documento mascarado.
 */
export function searchHelp(search: string): string {
  const digits = search.replace(/\D/g, "");
  const onlyDigits = digits.length > 0 && /^[\d.\-/\s]+$/.test(search.trim());
  if (onlyDigits && (digits.length === 11 || digits.length === 14)) return `Nenhuma conta com esse ${digits.length === 11 ? "CPF" : "CNPJ"}. Confira os números.`;
  if (onlyDigits) return "Com parte do número, a busca só acha os dígitos que ficam à mostra no cadastro. Digite o CPF ou o CNPJ inteiro.";
  return "Confira o nome ou o e-mail.";
}

/* ───────────── Situação ───────────── */

export const STATUS_TONE: Record<string, Tone> = { pending_review: "warn", approved: "good", rejected: "bad", blocked: "bad", pending: "neutral" };
export const toneOf = (status: string): Tone => STATUS_TONE[status] ?? "neutral";

/** "2ª tentativa" (só a partir da segunda). */
export const attemptLabel = (n: number) => (n > 1 ? `${n}ª tentativa` : null);

/** Motivos prontos que valem para o tipo de conta (o do cartão CNPJ só para CNPJ). */
export const presetsFor = (docType: "cpf" | "cnpj") => REJECT_PRESETS.filter((p) => docType === "cnpj" || !/cart[aã]o CNPJ/i.test(p));
/** Nome curto do motivo pronto (a primeira frase). */
export const presetTitle = (p: string) => p.split(".")[0];

/** O que conferir, na ordem em que quem analisa costuma olhar. */
export function checklist(required: KycDocType[]): string[] {
  return [
    "Nome e número nas fotos batem com o cadastro.",
    "Frente e verso são do mesmo documento e estão legíveis, sem cortes nem reflexo.",
    "Na selfie aparecem o rosto e o documento, e o rosto é o da foto do documento.",
    "Documento dentro da validade.",
    ...(required.includes("cnpj_card") ? ["Cartão CNPJ com a mesma razão social e o mesmo CNPJ do cadastro, com a empresa ativa."] : []),
  ];
}

const DT = { timeZone: "America/Sao_Paulo" } as const;
/** "17/12/2026" */
export const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { ...DT, day: "2-digit", month: "2-digit", year: "numeric" }) : null);
/** "17/12/2026 às 10:30" */
export const dateTime = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return `${d.toLocaleDateString("pt-BR", { ...DT, day: "2-digit", month: "2-digit", year: "numeric" })} às ${d.toLocaleTimeString("pt-BR", { ...DT, hour: "2-digit", minute: "2-digit" })}`;
};

/* ───────────── Erros das decisões ───────────── */

/** Erro de aprovar ou reprovar, em português e com o que fazer. */
export function decisionError(err: unknown): string {
  const raw = (err as { message?: string } | null)?.message ?? "";
  if (/could not find the function|function .* does not exist/i.test(raw)) return "Esta decisão ainda não está no servidor. A atualização do banco precisa ser aplicada antes.";
  if (isStaleDecision(err)) return "Esta conta não está mais esperando análise. A fila foi atualizada.";
  if (/^Não foi possível conferir/.test(raw)) return raw;
  return reviewActionError(err);
}

/** O servidor recusou porque a conta saiu de "em análise" (outra pessoa decidiu): a tela relê a fila. */
export const isStaleDecision = (err: unknown) => {
  const e = (err ?? {}) as { message?: string; hint?: string };
  return e.hint === "not pending" || /não está mais esperando|not pending/i.test(e.message ?? "");
};

/** O que aconteceu com o gerente, pela resposta do servidor (não pela escolha: o padrão pode não existir). */
export function managerOutcome(option: ManagerOption | undefined, r: { managerId: string | null; managerChanged: boolean }): string | null {
  if (!option) return null;
  if (!r.managerId) return "A conta ficou sem gerente.";
  if (option.mode === "keep" || (option.mode === "default" && !r.managerChanged)) return "A conta continua com o gerente que já tinha.";
  return `A conta entrou ${option.phrase}.`;
}
