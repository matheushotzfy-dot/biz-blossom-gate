import type { TablesUpdate } from "@/integrations/supabase/types";
import type { AllowedMethods, Product } from "@/components/products/productPresentation";
import { maskBRL, parseBRL, toMaskedBRL } from "@/components/seller-ui/money";

/**
 * Regras de criar e editar produto, sem tela e sem banco (testadas em `product-rules.test.ts`).
 * Os limites repetem o que o banco confere: nome de 2 a 200 (`products_name_length_check`), preço de R$ 1,00 a
 * R$ 99.999,99 (`validate_product_price`) e endereços só http(s) sem espaço nem aspas (`*_http_chk`).
 * O que só a análise da equipe cobra (descrição, capa, página, suporte) fica em `reviewChecklist`.
 */
export type { AllowedMethods, Product };

export const NAME_MIN = 2;
export const NAME_MAX = 200;
export const DESCRIPTION_MIN = 50;
export const DESCRIPTION_MAX = 2000;
export const PRICE_MIN = 1;
export const PRICE_MAX = 99999.99;
export const DISCOUNT_MAX = 90;

/* ───────── Imagem ───────── */

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
export const IMAGE_ACCEPT = Object.keys(IMAGE_EXTENSION).join(",");

/** Por que o arquivo não serve como foto, ou null. */
export function imageProblem(file: Pick<File, "type" | "size">): string | null {
  if (!IMAGE_EXTENSION[file.type]) return "Use uma imagem JPG, PNG, WebP ou GIF.";
  if (file.size > IMAGE_MAX_BYTES) return "A imagem passa de 5 MB. Escolha um arquivo menor.";
  return null;
}

/** A extensão sai do tipo do arquivo, nunca do nome: o storage só aceita nomes terminados em png, jpg, webp ou gif. */
export const imageExtension = (file: Pick<File, "type">): string | null => IMAGE_EXTENSION[file.type] ?? null;

/* ───────── Campos ───────── */

export const priceNumber = (masked: string): number => parseBRL(masked);
export const maskPrice = (raw: string): string => maskBRL(raw.replace(/\D/g, "").slice(0, 8));

export function nameProblem(name: string): string | null {
  const size = name.trim().length;
  if (size === 0) return "Dê um nome ao produto.";
  if (size < NAME_MIN) return `O nome precisa de pelo menos ${NAME_MIN} letras.`;
  if (size > NAME_MAX) return `O nome pode ter até ${NAME_MAX} caracteres.`;
  return null;
}

export function priceProblem(masked: string): string | null {
  if (!masked.trim()) return "Informe o valor.";
  const value = priceNumber(masked);
  if (value < PRICE_MIN) return "O valor mínimo é R$ 1,00.";
  if (value > PRICE_MAX) return "O valor máximo é R$ 99.999,99.";
  return null;
}

/** `required` = cobrar o mínimo (criação rápida e análise). Rascunho aceita descrição curta ou vazia. */
export function descriptionProblem(description: string, required: boolean): string | null {
  const size = description.trim().length;
  if (size > DESCRIPTION_MAX) return `A descrição pode ter até ${DESCRIPTION_MAX} caracteres.`;
  if (!required) return null;
  if (size === 0) return "Descreva o que o comprador recebe.";
  if (size < DESCRIPTION_MIN) return `Escreva mais ${DESCRIPTION_MIN - size} ${DESCRIPTION_MIN - size === 1 ? "caractere" : "caracteres"}. O mínimo é ${DESCRIPTION_MIN}.`;
  return null;
}

/** "seusite.com" vira "https://seusite.com"; o que já tem http(s) fica como está. */
export function normalizeUrl(raw: string): string {
  const value = raw.trim();
  return value && !/^https?:\/\//i.test(value) ? `https://${value}` : value;
}

const DB_URL = /^https?:\/\/[^\s<>"'\\]+$/i;
const hostOf = (url: string): string | null => { try { return new URL(url).hostname; } catch { return null; } };

/** Endereço que o banco aceita (http ou https, sem espaço nem aspas, até 2048) e que tem cara de site. */
export function isWebAddress(raw: string): boolean {
  const url = normalizeUrl(raw);
  if (!url || url.length > 2048 || !DB_URL.test(url)) return false;
  const host = hostOf(url);
  return !!host && /\.[a-z]{2,}$/i.test(host);
}

/** A oferta depois da compra só é mostrada com link https de até 2000 caracteres (`get_post_purchase_offer`). */
export function isHttpsAddress(raw: string): boolean {
  const url = raw.trim();
  return /^https:\/\/[^\s<>"'\\]+$/i.test(url) && url.length <= 2000 && !!hostOf(url);
}

/* ───────── Oferta depois da compra: produto do próprio vendedor ───────── */

/**
 * O checkout cobra a oferta ali mesmo quando o link é o checkout de OUTRO produto do mesmo vendedor, ativo e com preço
 * (`app_private.post_purchase_target`, migration `20261219120000_oferta_pos_compra_cobranca.sql`). O servidor só olha o
 * fim do endereço (`/pay/<código>` ou `/checkout/<código>`), não o domínio; o resto vira oferta por link.
 */
const OFFER_SLUG = /^https:\/\/[^/?#\s]+\/(?:pay|checkout)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#]\S*)?$/;

export const offerSlug = (url: string): string | null => {
  const value = url.trim();
  return value.length <= 2000 ? OFFER_SLUG.exec(value)?.[1] ?? null : null;
};

/** Código do checkout guardado no produto, nas mesmas formas que o servidor reconhece: "<código>", "/<código>" ou ".../pay|checkout/<código>". */
const checkoutSlugOf = (checkoutUrl: string | null | undefined): string => {
  const clean = (checkoutUrl ?? "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "");
  return /(?:^\/?|\/pay\/|\/checkout\/)([A-Za-z0-9_-]{1,64})$/.exec(clean)?.[1] ?? "";
};

/** Link de oferta para um produto do vendedor: sempre https (o servidor recusa http), no endereço onde o painel está. */
export function offerLinkFor(checkoutUrl: string | null | undefined, host: string = typeof window !== "undefined" ? window.location.host : ""): string {
  const slug = checkoutSlugOf(checkoutUrl);
  return slug && host ? `https://${host}/pay/${slug}` : "";
}

export interface OfferCandidate { id: string; name: string; price: number; image_url: string | null; status: string; checkout_url: string | null }

/** Qual produto do vendedor o link aponta (o próprio produto nunca conta). */
export function offerTarget<T extends Pick<OfferCandidate, "id" | "checkout_url">>(url: string, products: T[], mainId: string): T | null {
  const slug = offerSlug(url);
  if (!slug) return null;
  return products.find((product) => product.id !== mainId && checkoutSlugOf(product.checkout_url) === slug) ?? null;
}

/** Quanto o checkout cobra pela oferta: o preço da oferta quando é menor que o normal; senão, o preço normal do produto. */
export function offerChargePrice(offerPrice: string, productPrice: number): number {
  const offer = offerPrice.trim() ? priceNumber(offerPrice) : 0;
  return offer > 0 && offer < productPrice ? offer : productPrice;
}

export const isEmail = (raw: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw.trim());
export const phoneDigits = (raw: string): string => raw.replace(/\D/g, "").slice(0, 11);
export const isPhone = (raw: string): boolean => { const n = raw.replace(/\D/g, "").length; return n === 10 || n === 11; };

export function formatPhone(raw: string): string {
  const d = phoneDigits(raw);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/* ───────── Criação rápida ───────── */

export interface QuickForm { name: string; description: string; price: string }
export type QuickErrors = Partial<Record<keyof QuickForm, string>>;
export const EMPTY_QUICK: QuickForm = { name: "", description: "", price: "" };

export function validateQuick(form: QuickForm): QuickErrors {
  const errors: QuickErrors = {};
  const name = nameProblem(form.name);
  const price = priceProblem(form.price);
  const description = descriptionProblem(form.description, true);
  if (name) errors.name = name;
  if (price) errors.price = price;
  if (description) errors.description = description;
  return errors;
}

/* ───────── Formas de pagamento ───────── */

/** O que a conta pode usar (`profiles.pix_enabled/credit_card_enabled/boleto_enabled`). O banco recusa o resto. */
export const ALL_METHODS: AllowedMethods = { pix: true, card: true, boleto: true };

/** Produto novo: Pix e cartão ligados quando a conta pode, boleto desligado (a pessoa liga depois, se quiser). */
export const defaultMethods = (allowed: AllowedMethods) => ({
  checkout_pix_enabled: allowed.pix,
  checkout_credit_card_enabled: allowed.card,
  checkout_boleto_enabled: false,
});

/* ───────── Editor completo ───────── */

export type StepKey = "produto" | "pagamento" | "checkout" | "order-bump" | "upsell" | "coproducao" | "links";
export type UpsellType = "none" | "page" | "popup";

/** Tudo o que o editor completo grava em `products`. Checkout (cor, timer, banners), afiliados e coprodução têm tela própria. */
export interface ProductForm {
  name: string; description: string; price: string; imageUrl: string | null;
  pageUrl: string; displayName: string; supportEmail: string; supportPhone: string;
  pix: boolean; card: boolean; boleto: boolean;
  emailConfirm: boolean; addressRequired: boolean;
  deliveryType: string;
  upsellEnabled: boolean; upsellType: UpsellType; upsellName: string; upsellPrice: string; upsellDiscount: string; upsellUrl: string;
  downsellEnabled: boolean; downsellUrl: string; downsellPrice: string;
  emailTiming: string;
}

const UPSELL_TYPES: UpsellType[] = ["none", "page", "popup"];

export function formFromRow(row: Product): ProductForm {
  return {
    name: row.name ?? "",
    description: row.description ?? "",
    price: toMaskedBRL(Number(row.price)),
    imageUrl: row.image_url || null,
    pageUrl: row.page_url ?? "",
    displayName: row.display_name ?? "",
    supportEmail: row.support_email ?? "",
    supportPhone: row.support_phone ? formatPhone(row.support_phone) : "",
    pix: row.checkout_pix_enabled ?? true,
    card: row.checkout_credit_card_enabled ?? true,
    boleto: row.checkout_boleto_enabled ?? false,
    emailConfirm: row.checkout_email_confirm ?? true,
    addressRequired: row.checkout_address_required ?? false,
    deliveryType: row.delivery_type || "digital",
    upsellEnabled: !!row.upsell_enabled,
    upsellType: UPSELL_TYPES.includes(row.upsell_type as UpsellType) ? (row.upsell_type as UpsellType) : "none",
    upsellName: row.upsell_name ?? "",
    upsellPrice: row.upsell_price != null ? toMaskedBRL(Number(row.upsell_price)) : "",
    upsellDiscount: row.upsell_discount != null ? String(row.upsell_discount) : "",
    upsellUrl: row.upsell_url ?? "",
    downsellEnabled: !!row.downsell_enabled,
    downsellUrl: row.downsell_url ?? "",
    downsellPrice: row.downsell_price != null ? toMaskedBRL(Number(row.downsell_price)) : "",
    emailTiming: row.email_timing || "immediate",
  };
}

export type ProductPayload = Required<Pick<TablesUpdate<"products">,
  | "name" | "description" | "price" | "image_url" | "page_url" | "display_name" | "support_email" | "support_phone"
  | "checkout_pix_enabled" | "checkout_credit_card_enabled" | "checkout_boleto_enabled"
  | "checkout_email_confirm" | "checkout_address_required" | "delivery_type"
  | "upsell_enabled" | "upsell_type" | "upsell_name" | "upsell_price" | "upsell_discount" | "upsell_url"
  | "downsell_enabled" | "downsell_url" | "downsell_price" | "email_timing">>;

const text = (value: string): string | null => value.trim() || null;
const money = (masked: string): number | null => { const n = parseBRL(masked); return n > 0 ? n : null; };

/** O formulário no formato das colunas. Forma de pagamento que a conta não pode usar nunca vai ligada. */
export function payloadFromForm(form: ProductForm, allowed: AllowedMethods = ALL_METHODS): ProductPayload {
  const discount = /^\d{1,2}$/.test(form.upsellDiscount.trim()) ? Math.min(Number(form.upsellDiscount), DISCOUNT_MAX) : 0;
  return {
    name: form.name.trim(),
    description: text(form.description),
    price: priceNumber(form.price),
    image_url: form.imageUrl || null,
    page_url: form.pageUrl.trim() ? normalizeUrl(form.pageUrl) : null,
    display_name: text(form.displayName),
    support_email: text(form.supportEmail),
    support_phone: text(form.supportPhone),
    checkout_pix_enabled: form.pix && allowed.pix,
    checkout_credit_card_enabled: form.card && allowed.card,
    checkout_boleto_enabled: form.boleto && allowed.boleto,
    checkout_email_confirm: form.emailConfirm,
    checkout_address_required: form.addressRequired,
    delivery_type: form.deliveryType,
    upsell_enabled: form.upsellEnabled,
    upsell_type: form.upsellType,
    upsell_name: text(form.upsellName),
    upsell_price: money(form.upsellPrice),
    upsell_discount: discount,
    upsell_url: text(form.upsellUrl),
    downsell_enabled: form.downsellEnabled,
    downsell_url: text(form.downsellUrl),
    downsell_price: money(form.downsellPrice),
    email_timing: form.emailTiming,
  };
}

/**
 * Só as colunas que mudaram desde o que está salvo. O editor nunca regrava o que não mexeu: checkout, afiliados e
 * coprodução são alterados em outras telas e um salvar daqui não pode voltar esses valores para trás.
 */
export function changedPayload(saved: ProductForm, current: ProductForm, allowed: AllowedMethods = ALL_METHODS): Partial<ProductPayload> {
  const before = payloadFromForm(saved) as Record<string, unknown>;
  const after = payloadFromForm(current, allowed) as Record<string, unknown>;
  const diff: Record<string, unknown> = {};
  for (const key of Object.keys(after)) if (before[key] !== after[key]) diff[key] = after[key];
  return diff as Partial<ProductPayload>;
}

export interface FormIssue { field: keyof ProductForm; step: StepKey; message: string }

/**
 * O que impede SALVAR: só o que o banco recusaria (nome, preço) e campos preenchidos de forma errada.
 * Campo vazio não impede: rascunho pode ficar incompleto.
 */
export function saveIssues(form: ProductForm): FormIssue[] {
  const issues: FormIssue[] = [];
  const add = (field: keyof ProductForm, step: StepKey, message: string | null | false) => { if (message) issues.push({ field, step, message }); };

  add("name", "produto", nameProblem(form.name));
  add("price", "produto", priceProblem(form.price));
  add("description", "produto", descriptionProblem(form.description, false));
  add("pageUrl", "produto", form.pageUrl.trim() !== "" && !isWebAddress(form.pageUrl) && "Digite um endereço válido, como seuproduto.com.");
  add("supportEmail", "produto", form.supportEmail.trim() !== "" && !isEmail(form.supportEmail) && "Digite um e-mail válido.");
  add("supportPhone", "produto", form.supportPhone.trim() !== "" && !isPhone(form.supportPhone) && "Digite o telefone com DDD.");

  const offerOn = form.upsellEnabled && form.upsellType !== "none";
  if (form.upsellUrl.trim() !== "") add("upsellUrl", "upsell", !isHttpsAddress(form.upsellUrl) && "O link precisa começar com https:// e não pode ter espaços.");
  else add("upsellUrl", "upsell", offerOn && "Informe o link da oferta, ou escolha Nenhum.");
  add("upsellPrice", "upsell", form.upsellPrice.trim() !== "" && priceNumber(form.upsellPrice) > PRICE_MAX && "O valor da oferta vai até R$ 99.999,99.");
  add("upsellDiscount", "upsell", form.upsellDiscount.trim() !== "" && !(/^\d{1,2}$/.test(form.upsellDiscount.trim()) && Number(form.upsellDiscount) <= DISCOUNT_MAX) && `Use um número inteiro de 0 a ${DISCOUNT_MAX}.`);
  if (form.downsellUrl.trim() !== "") add("downsellUrl", "upsell", !isHttpsAddress(form.downsellUrl) && "O link precisa começar com https:// e não pode ter espaços.");
  else add("downsellUrl", "upsell", form.upsellEnabled && form.downsellEnabled && "Informe o link do downsell, ou desligue o downsell.");
  add("downsellPrice", "upsell", form.downsellPrice.trim() !== "" && priceNumber(form.downsellPrice) > PRICE_MAX && "O valor vai até R$ 99.999,99.");
  return issues;
}

/* ───────── O que falta para a análise ───────── */

export interface ReviewItem { key: string; label: string; done: boolean; step: StepKey; field: keyof ProductForm | "cover" }

/**
 * O que a equipe confere antes de colocar o produto no ar. `hasCover` conta a foto já salva ou a escolhida agora.
 * Sem `allowed` (lista de produtos) vale o que está ligado no produto.
 */
export function reviewChecklist(form: ProductForm, hasCover: boolean, allowed: AllowedMethods = ALL_METHODS): ReviewItem[] {
  return [
    { key: "name", label: "Nome", done: !nameProblem(form.name), step: "produto", field: "name" },
    { key: "price", label: "Valor", done: !priceProblem(form.price), step: "produto", field: "price" },
    { key: "description", label: `Descrição com ${DESCRIPTION_MIN} caracteres ou mais`, done: !descriptionProblem(form.description, true), step: "produto", field: "description" },
    { key: "cover", label: "Foto do produto", done: hasCover, step: "produto", field: "cover" },
    { key: "page", label: "Página de vendas", done: isWebAddress(form.pageUrl), step: "produto", field: "pageUrl" },
    { key: "producer", label: "Nome do produtor", done: form.displayName.trim() !== "", step: "produto", field: "displayName" },
    { key: "support", label: "Contato de suporte", done: isEmail(form.supportEmail) && isPhone(form.supportPhone), step: "produto", field: isEmail(form.supportEmail) ? "supportPhone" : "supportEmail" },
    { key: "methods", label: "Uma forma de pagamento ligada", done: (form.pix && allowed.pix) || (form.card && allowed.card) || (form.boleto && allowed.boleto), step: "pagamento", field: "pix" },
  ];
}

export const missingForReview = (items: ReviewItem[]): ReviewItem[] => items.filter((item) => !item.done);

/** Lista do que falta para um produto vindo do banco (cartão da lista, popup de criado, cópia). */
export const missingForReviewOf = (row: Product): ReviewItem[] => missingForReview(reviewChecklist(formFromRow(row), !!row.image_url));

/** Junta os rótulos numa frase: "foto do produto, página de vendas e nome do produtor". */
export function joinLabels(labels: string[]): string {
  const list = labels.map((label) => label.charAt(0).toLowerCase() + label.slice(1));
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

/* ───────── Erros do banco ───────── */

type DbError = { message?: string | null; code?: string | null; hint?: string | null } | null | undefined;

/** Diz o que houve e o que fazer, a partir da recusa do banco. `fallback` cobre o que não reconhecemos. */
export function productErrorMessage(error: DbError, fallback: string): string {
  const message = String(error?.message ?? "");
  const lower = message.toLowerCase();
  if (/kyc pendente/i.test(message)) return "Sua conta ainda não foi aprovada. Você cria produtos assim que a verificação terminar.";
  if (/kyc rejeitado/i.test(message)) return "A verificação da sua conta foi recusada. Regularize os documentos em Minha conta para criar produtos.";
  if (/conta bloqueada/i.test(message)) return "Sua conta está bloqueada. Fale com o suporte.";
  if (/conta congelada/i.test(message)) return "Sua conta está congelada e não pode criar produtos agora. Fale com o suporte.";
  if (lower.includes("rate_limit_exceeded")) return "Muitos produtos criados em pouco tempo. Espere um minuto e tente de novo.";
  if (/não está liberado para esta conta/i.test(message)) return `${message.replace(/^PIX/, "Pix")}. Desligue essa forma de pagamento ou fale com o suporte.`;
  if (/preço mínimo/i.test(message)) return "O valor mínimo é R$ 1,00.";
  if (/preço máximo/i.test(message)) return "O valor máximo é R$ 99.999,99.";
  if (lower.includes("products_name_length_check")) return `O nome precisa ter de ${NAME_MIN} a ${NAME_MAX} caracteres.`;
  if (lower.includes("products_description_length_check")) return "A descrição ficou longa demais.";
  if (/_http_chk/.test(message)) return "Um dos endereços não é válido. Use links que começam com https:// e sem espaços.";
  if (/^A equipe /.test(message)) return message;
  if (error?.hint === "product_status_restricted" || /status não permitida/i.test(message)) return "Essa mudança de situação só pode ser feita pela equipe.";
  if (lower.includes("jwt") || lower.includes("401")) return "Sua sessão expirou. Entre de novo para continuar.";
  if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("load failed")) return "Sem conexão com o servidor. Confira a internet e tente de novo.";
  return fallback;
}
