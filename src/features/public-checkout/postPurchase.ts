import { supabase } from "@/integrations/supabase/client";
import type { CheckoutProcessor, OfferStepName } from "./paymentContract";
import { outcomeFromStatus, safeHttpsUrl, type CheckoutOutcome } from "./status";
import type { CheckoutMethod } from "./types";

/**
 * Oferta depois da compra (upsell e downsell), configurada pelo vendedor em Produto > Upsell.
 * Vem de `get_post_purchase_offer`, que só responde para compra paga dos últimos 7 dias.
 *
 * Cada etapa é de um de dois jeitos, e quem decide é o servidor:
 * - "charge": o link que o vendedor cadastrou é o checkout de outro produto DELE. O servidor devolve o produto, o preço
 *   que vai cobrar e as formas liberadas, e a oferta é paga aqui mesmo (`CheckoutProcessor.createOfferPayment`).
 * - "link": endereço de fora. O botão só abre o link do vendedor, sempre https. Nada é cobrado por aqui.
 *
 * A resposta antiga da função (sem `steps`) continua valendo: vira etapa "link".
 */
export interface OfferStep {
  step: OfferStepName;
  kind: "charge" | "link";
  /** Produto do vendedor que a oferta cobra (só em "charge"). */
  productId: string | null;
  name: string | null;
  description: string | null;
  imageUrl: string | null;
  /** "charge": o valor que o servidor vai cobrar. "link": o preço que o vendedor anunciou (pode não vir). */
  price: number | null;
  /** Preço normal do produto, quando maior que o da oferta. Só existe em "charge": nunca é um "de" inventado. */
  listPrice: number | null;
  /** Percentual que o vendedor anunciou (só em "link"; em "charge" a tela calcula pelos preços de verdade). */
  discount: number | null;
  methods: CheckoutMethod[];
  url: string | null;
  host: string | null;
}

export interface OfferTaken { step: OfferStepName; transactionId: string; outcome: CheckoutOutcome }

export interface PostPurchaseOffer {
  /** "page": o vendedor pediu para levar o comprador ao link dele. "popup": a oferta aparece na confirmação. */
  type: "page" | "popup";
  upsell: OfferStep;
  downsell: OfferStep | null;
  /** Ofertas desta venda que já viraram cobrança (o servidor lê as transações filhas). */
  taken: OfferTaken[];
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const money = (value: unknown): number | null => { const n = Number(value); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; };
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");
/** Foto da oferta: https (como o servidor devolve) ou imagem embutida. Nunca vira link, só `src` de imagem. */
const imageUrl = (value: unknown): string | null => (typeof value === "string" && /^data:image\/[a-z+.-]+[;,]/i.test(value) && value.length <= 200_000 ? value : safeHttpsUrl(value));
const METHODS: CheckoutMethod[] = ["pix", "credit_card", "boleto"];

/** Etapa cobrável, como o servidor descreve em `steps.<etapa>`. Sem produto, preço ou forma de pagamento, não é cobrável. */
function chargeStep(step: OfferStepName, raw: unknown, fallbackUrl: string | null): OfferStep | null {
  if (!isObject(raw) || raw.kind !== "charge" || typeof raw.product_id !== "string" || !raw.product_id) return null;
  const price = money(raw.price);
  const methods = METHODS.filter((method) => Array.isArray(raw.methods) && raw.methods.includes(method));
  if (price === null || methods.length === 0) return null;
  const list = money(raw.list_price);
  const url = safeHttpsUrl(raw.url) ?? fallbackUrl;
  return {
    step, kind: "charge", productId: raw.product_id, name: text(raw.name, 120), description: text(raw.description, 600), imageUrl: imageUrl(raw.image_url),
    price, listPrice: list !== null && list > price ? list : null, discount: null, methods, url, host: url ? hostOf(url) : null,
  };
}

function linkStep(step: OfferStepName, raw: unknown, name: string | null, discount: unknown): OfferStep | null {
  if (!isObject(raw)) return null;
  const url = safeHttpsUrl(raw.url);
  if (!url) return null;
  const percent = Number(discount);
  return {
    step, kind: "link", productId: null, name, description: null, imageUrl: null, price: money(raw.price), listPrice: null,
    discount: Number.isInteger(percent) && percent >= 1 && percent <= 90 ? percent : null, methods: [], url, host: hostOf(url),
  };
}

function takenList(raw: unknown): OfferTaken[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isObject(item) || (item.step !== "upsell" && item.step !== "downsell") || typeof item.transaction_id !== "string") return [];
    return [{ step: item.step, transactionId: item.transaction_id, outcome: outcomeFromStatus(item.status) }];
  });
}

export function parseOffer(raw: unknown): PostPurchaseOffer | null {
  if (!isObject(raw) || (raw.type !== "page" && raw.type !== "popup")) return null;
  const steps = isObject(raw.steps) ? raw.steps : {};
  const name = text(raw.name, 120);
  const upLink = linkStep("upsell", raw, name, raw.discount);
  const downLink = linkStep("downsell", raw.downsell, null, null);
  const upsell = chargeStep("upsell", steps.upsell, upLink?.url ?? null) ?? upLink;
  if (!upsell) return null;
  return { type: raw.type, upsell, downsell: chargeStep("downsell", steps.downsell, downLink?.url ?? null) ?? downLink, taken: takenList(raw.taken) };
}

/** Falha de rede, função ausente ou compra sem oferta dão no mesmo: a confirmação segue sem oferta. */
export async function loadOffer(transactionId: string): Promise<PostPurchaseOffer | null> {
  try {
    const { data, error } = await supabase.rpc("get_post_purchase_offer", { _transaction_id: transactionId });
    return error ? null : parseOffer(data);
  } catch {
    return null;
  }
}

/** Formas que a oferta pode cobrar AGORA: Pix, e cartão só quando a adquirente entrega o formulário dela. Boleto fica de fora (leva dias). */
export function chargeMethods(step: OfferStep, processor: Pick<CheckoutProcessor, "available" | "CardFields" | "createOfferPayment">): CheckoutMethod[] {
  if (step.kind !== "charge" || !processor.available || typeof processor.createOfferPayment !== "function") return [];
  return step.methods.filter((method) => method === "pix" || (method === "credit_card" && Boolean(processor.CardFields)));
}

/**
 * Como a etapa aparece para o comprador. Falha fechada: sem como cobrar, a oferta cobrável cai para o link do vendedor
 * (se houver) e, sem link, a etapa não existe. Nunca aparece um botão de pagar que não paga.
 */
export function stepMode(step: OfferStep | null, processor: Pick<CheckoutProcessor, "available" | "CardFields" | "createOfferPayment">): "charge" | "link" | "none" {
  if (!step) return "none";
  if (chargeMethods(step, processor).length > 0) return "charge";
  return step.url ? "link" : "none";
}

/** Desconto de verdade, pelos dois preços que o servidor devolveu. */
export function realDiscount(step: Pick<OfferStep, "price" | "listPrice">): number | null {
  if (!step.price || !step.listPrice || step.listPrice <= step.price) return null;
  const percent = Math.round((1 - step.price / step.listPrice) * 100);
  return percent >= 1 ? percent : null;
}
