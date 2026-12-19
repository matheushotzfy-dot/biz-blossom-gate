import { parseBRL } from "@/components/seller-ui/money";
import { formatCurrency } from "@/lib/utils";
import type { PaymentLink, PaymentLinkDraft, PaymentLinkPermissions } from "./types";

/**
 * Regras do link de pagamento do seller, sem tela e sem banco (testadas em `payment-link-model.test.ts`).
 *
 * `LINK_PAYMENTS_LIVE`: a página pública `/pl/:slug` ainda não cobra (não existe adquirente nem função que crie o
 * pagamento de um link). Enquanto for `false`, a página do seller e o popup avisam isso de frente. Ao ligar a
 * cobrança por link, troque para `true` aqui: os avisos somem e a prévia passa a mostrar o botão de pagar.
 */
export const LINK_PAYMENTS_LIVE = false;

export const LINK_LIMITS = { titleMin: 3, titleMax: 120, descriptionMax: 500, instructionsMax: 1000, redirectMax: 500, slugMin: 3, slugMax: 60, amountMin: 1, amountMax: 999999, usesMax: 1000000, pixMin: 5, pixMax: 1440 } as const;

export type LinkErrors = Partial<Record<keyof PaymentLinkDraft, string>>;

/* ───────── Endereço ───────── */

const plain = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Texto livre → endereço do link: minúsculas, sem acento, só letras, números e hífen, até 60. */
export const slugifyLink = (value: string): string => plain(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, LINK_LIMITS.slugMax).replace(/-+$/g, "");

/** O mesmo, enquanto a pessoa digita: deixa o hífen do fim para ela poder continuar a palavra seguinte. */
export const typeSlug = (value: string): string => plain(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, LINK_LIMITS.slugMax);

/** Endereço que vai valer: o que a pessoa escreveu ou, sem nada, o título. */
export const resolveSlug = (draft: Pick<PaymentLinkDraft, "slug" | "title">): string => slugifyLink(draft.slug || draft.title);

export const publicLinkPath = (slug: string) => `/pl/${slug}`;
export const publicLinkUrl = (slug: string, origin: string = typeof window === "undefined" ? "" : window.location.origin) => `${origin}${publicLinkPath(slug)}`;
/** Endereço sem "https://", como a pessoa lê ("vemprapay.com/pl/consultoria"). */
export const readableLinkUrl = (slug: string, origin?: string) => publicLinkUrl(slug, origin).replace(/^https?:\/\//, "");

/* ───────── Formas de pagamento ───────── */

type Methods = Pick<PaymentLinkDraft, "accept_pix" | "accept_card" | "accept_boleto">;

/** Só o que a conta pode usar fica ligado. */
export const allowedMethods = (draft: Methods, permissions: PaymentLinkPermissions): Methods => ({
  accept_pix: permissions.accept_pix && draft.accept_pix,
  accept_card: permissions.accept_card && draft.accept_card,
  accept_boleto: permissions.accept_boleto && draft.accept_boleto,
});

/** Lista curta para resumo: "Pix e cartão". */
export function methodsList(m: Methods): string {
  const names = [m.accept_pix && "Pix", m.accept_card && "cartão", m.accept_boleto && "boleto"].filter(Boolean) as string[];
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

/**
 * A frase que a página pública escreve embaixo do total. Ela só lê Pix e cartão (boleto não aparece lá),
 * então a prévia repete exatamente isso.
 */
export function buyerMethodsText(m: Methods): string {
  if (m.accept_pix && m.accept_card) return "Aceita Pix ou cartão de crédito";
  if (m.accept_card) return "Aceita cartão de crédito";
  if (m.accept_pix) return "Aceita Pix";
  return "Nenhuma forma de pagamento liberada";
}

/* ───────── Validade do link ───────── */

export type ExpiryChoice = "none" | "24h" | "7d" | "30d" | "custom";
export const EXPIRY_CHOICES: Array<{ value: ExpiryChoice; label: string; hours?: number }> = [
  { value: "none", label: "Sem validade" },
  { value: "24h", label: "24 horas", hours: 24 },
  { value: "7d", label: "7 dias", hours: 24 * 7 },
  { value: "30d", label: "30 dias", hours: 24 * 30 },
  { value: "custom", label: "Escolher data" },
];

const pad = (n: number) => String(n).padStart(2, "0");
/** Data → valor de `<input type="datetime-local">` no horário do aparelho. */
export const toLocalInputValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Valor do campo para um atalho de validade, contado a partir de agora. */
export function expiryInputFor(choice: ExpiryChoice, now = Date.now()): string {
  const hours = EXPIRY_CHOICES.find((c) => c.value === choice)?.hours;
  return hours ? toLocalInputValue(new Date(now + hours * 36e5)) : "";
}

/** "26 de dezembro às 18:00" (com o ano quando não é o atual). */
export function expiryText(input: string, now = Date.now()): string | null {
  if (!input) return null;
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  const day = d.toLocaleDateString("pt-BR", sameYear ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" });
  return `${day} às ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ───────── Validade do Pix ───────── */

export const PIX_CHOICES = [{ minutes: 15, label: "15 minutos" }, { minutes: 30, label: "30 minutos" }, { minutes: 60, label: "1 hora" }, { minutes: 1440, label: "24 horas" }] as const;

export function pixValidityText(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const known = PIX_CHOICES.find((c) => c.minutes === minutes);
  if (known) return known.label;
  if (minutes % 60 === 0) return `${minutes / 60} horas`;
  return `${minutes} minutos`;
}

/* ───────── Validação ───────── */

const isHttpUrl = (value: string) => {
  try { const u = new URL(value); return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes("."); }
  catch { return false; }
};

/**
 * Confere o formulário e devolve um erro por campo (vazio = pode enviar). O erro das formas de pagamento fica
 * em `accept_pix`. `originalExpiresAt` é o valor que o campo tinha ao abrir a edição: validade vencida que a
 * pessoa não mexeu não impede salvar outra mudança (trocar o título de um link que já venceu).
 */
export function validateLinkDraft(draft: PaymentLinkDraft, options: { now?: number; originalExpiresAt?: string | null } = {}): LinkErrors {
  const errors: LinkErrors = {};
  const now = options.now ?? Date.now();
  const L = LINK_LIMITS;

  const title = draft.title.trim();
  if (title.length < L.titleMin) errors.title = "Informe um título com pelo menos 3 caracteres";
  else if (title.length > L.titleMax) errors.title = `O título pode ter até ${L.titleMax} caracteres`;

  const amount = parseBRL(draft.amount);
  if (amount < L.amountMin) errors.amount = "O valor mínimo é R$ 1,00";
  else if (amount > L.amountMax) errors.amount = "O valor máximo é R$ 999.999,00";

  if (draft.description.trim().length > L.descriptionMax) errors.description = `A descrição pode ter até ${L.descriptionMax} caracteres`;

  if (resolveSlug(draft).length < L.slugMin) errors.slug = "O endereço precisa de pelo menos 3 letras ou números";

  if (!draft.accept_pix && !draft.accept_card && !draft.accept_boleto) errors.accept_pix = "Ative pelo menos uma forma de pagamento";

  if (draft.max_uses !== "") {
    const uses = Number(draft.max_uses);
    if (!Number.isInteger(uses) || uses < 1) errors.max_uses = "Informe um número a partir de 1";
    else if (uses > L.usesMax) errors.max_uses = "O limite máximo é 1.000.000";
  }

  if (draft.expires_at) {
    const at = new Date(draft.expires_at).getTime();
    const untouched = options.originalExpiresAt != null && options.originalExpiresAt === draft.expires_at;
    if (Number.isNaN(at)) errors.expires_at = "Informe uma data válida";
    else if (at <= now && !untouched) errors.expires_at = "A validade precisa ser uma data futura";
  }

  const pix = Number(draft.pix_expiration_minutes);
  if (!Number.isInteger(pix) || pix < L.pixMin || pix > L.pixMax) errors.pix_expiration_minutes = "Escolha entre 5 minutos e 24 horas (1440 minutos)";

  const redirect = draft.redirect_url.trim();
  if (redirect && (redirect.length > L.redirectMax || !isHttpUrl(redirect))) errors.redirect_url = "Use um endereço completo, começando com https://";

  if (draft.instructions.trim().length > L.instructionsMax) errors.instructions = `As instruções podem ter até ${L.instructionsMax} caracteres`;

  return errors;
}

/** Em que bloco do formulário cada campo mora (para abrir o bloco quando o erro está dentro dele). */
export type LinkSection = "main" | "limits" | "look" | "after";
export const FIELD_SECTION: Record<keyof PaymentLinkDraft, LinkSection> = {
  title: "main", amount: "main", description: "main", accept_pix: "main", accept_card: "main", accept_boleto: "main",
  expires_at: "limits", max_uses: "limits", slug: "look", pix_expiration_minutes: "after", redirect_url: "after", instructions: "after",
};

/* ───────── Envio ───────── */

/** O que vai para a tabela `payment_links`. Contadores, situação da equipe e dono não entram: o banco cuida. */
export function linkPayload(draft: PaymentLinkDraft, permissions: PaymentLinkPermissions, coverUrl: string | null) {
  return {
    title: draft.title.trim(),
    description: draft.description.trim() || null,
    amount: parseBRL(draft.amount),
    slug: resolveSlug(draft),
    cover_url: coverUrl,
    ...allowedMethods(draft, permissions),
    max_uses: draft.max_uses ? Number(draft.max_uses) : null,
    expires_at: draft.expires_at ? new Date(draft.expires_at).toISOString() : null,
    pix_expiration_minutes: Number(draft.pix_expiration_minutes),
    instructions: draft.instructions.trim() || null,
    redirect_url: draft.redirect_url.trim() || null,
  };
}

/** Falha ao salvar, já traduzida. `field` aponta o campo culpado quando dá para saber. */
export class LinkSaveError extends Error {
  field?: keyof PaymentLinkDraft;
  constructor(message: string, field?: keyof PaymentLinkDraft) { super(message); this.name = "LinkSaveError"; this.field = field; }
}

type DbError = { code?: string | null; message?: string | null } | null | undefined;

/**
 * Erro do banco → frase para o seller. As mensagens em português escritas nos gatilhos (cadastro em análise,
 * conta bloqueada, forma não liberada) passam como estão; o resto é traduzido pelo código.
 */
export function linkErrorMessage(error: unknown, fallback = "Não foi possível salvar o link. Tente de novo."): { message: string; field?: keyof PaymentLinkDraft } {
  if (error instanceof LinkSaveError) return { message: error.message, field: error.field };
  const e = (error ?? {}) as DbError;
  const code = e?.code ?? "";
  const text = String(e?.message ?? "");
  if (code === "23505" || /duplicate key|slug_lower_key|payment_links_slug/i.test(text)) return { message: "Esse endereço já está em uso. Escolha outro endereço para o link.", field: "slug" };
  if (code === "23503" || /foreign key/i.test(text)) return { message: "Este link tem histórico e não pode ser apagado." };
  if (/redirect_url|_http_chk/i.test(text)) return { message: "O endereço de retorno precisa ser completo, começando com https://", field: "redirect_url" };
  if (code === "23514" || /check constraint/i.test(text)) return { message: "Algum valor não foi aceito. Confira o valor da cobrança e a validade do Pix." };
  if (/n[ãa]o est[áa] liberado para esta conta/i.test(text)) return { message: `${text.replace(/\.$/, "")}. Desligue essa forma de pagamento para salvar.`, field: "accept_pix" };
  if (/^(Seu cadastro|Sua conta|Escolha um plano)/.test(text)) return { message: text };
  if (/protected payment link fields/i.test(text)) return { message: "Esse dado do link é controlado pela plataforma e não pode ser alterado." };
  if (/failed to fetch|networkerror|load failed|network request/i.test(text)) return { message: "Sem conexão. Confira a internet e tente de novo." };
  if (/jwt|not authenticated|authentication required|sess[ãa]o expirada/i.test(text)) return { message: "Sua sessão expirou. Entre de novo para continuar." };
  return { message: fallback };
}

/* ───────── Capa ───────── */

export const COVER_MAX_BYTES = 4 * 1024 * 1024;
const COVER_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Recusa (com o motivo) arquivo que o bucket também recusaria; `null` = pode enviar. */
export function coverProblem(file: Pick<File, "type" | "size">): string | null {
  if (!COVER_EXT[file.type]) return "Use uma imagem JPG, PNG ou WebP.";
  if (file.size > COVER_MAX_BYTES) return "A capa pode ter no máximo 4 MB.";
  return null;
}

/** Extensão pelo tipo do arquivo (o nome pode vir sem extensão ou com outra). */
export const coverExtension = (file: Pick<File, "type">): string => COVER_EXT[file.type] ?? "jpg";

/** Caminho do arquivo dentro do bucket `payment-link-covers` a partir do endereço público; `null` se não for de lá. */
export function coverPathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /\/payment-link-covers\/([^?#]+)/.exec(url);
  return match ? decodeURIComponent(match[1]) : null;
}

/* ───────── Compartilhar ───────── */

/** Mensagem pronta para WhatsApp e para a folha de compartilhar do celular. */
export function shareMessage(link: Pick<PaymentLink, "title" | "amount" | "slug">, origin?: string): string {
  return `${link.title}, ${formatCurrency(Number(link.amount)).replace(/\u00a0/g, " ")}. Pague por aqui: ${publicLinkUrl(link.slug, origin)}`;
}

/* ───────── Resumos dos blocos fechados ───────── */

export function limitsSummary(draft: Pick<PaymentLinkDraft, "expires_at" | "max_uses">, now = Date.now()): string {
  const when = expiryText(draft.expires_at, now);
  const uses = Number(draft.max_uses);
  const limit = !draft.max_uses ? "sem limite de pagamentos" : uses === 1 ? "um pagamento só" : `até ${uses.toLocaleString("pt-BR")} pagamentos`;
  return `${when ? `Vale até ${when}` : "Sem validade"}, ${limit}`;
}

export function afterSummary(draft: Pick<PaymentLinkDraft, "pix_expiration_minutes" | "redirect_url" | "instructions">): string {
  const parts = [`Pix vale ${pixValidityText(Number(draft.pix_expiration_minutes)) || "?"}`];
  if (draft.redirect_url.trim()) parts.push("leva para a sua página");
  if (draft.instructions.trim()) parts.push("com instruções");
  return parts.join(", ");
}
