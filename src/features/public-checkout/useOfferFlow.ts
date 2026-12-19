import { useCallback, useMemo, useRef, useState } from "react";
import type { CheckoutProcessor, OfferStepName } from "./paymentContract";
import { stepMode, type OfferStep, type PostPurchaseOffer } from "./postPurchase";
import { readJson, removeKey, writeJson } from "./storage";
import type { CheckoutMethod } from "./types";
import { KEEP_PENDING_MS } from "./useCheckoutFlow";
import { usePaymentWatch } from "./usePaymentWatch";

/** Onde o comprador está na sequência de ofertas desta venda. Fica guardado por venda: voltar à página não recomeça. */
export type OfferStage = "up" | "down" | "closed" | "taken";
interface StoredStage { stage: OfferStage; step?: OfferStepName; redirected?: boolean }

/** Cobrança aberta da oferta (Pix): guardada na sessão para recarregar a página sem perder o código. */
export interface OfferCharge {
  step: OfferStepName;
  transactionId: string;
  method: CheckoutMethod;
  payload: Record<string, unknown>;
  total: number;
  savedAt: number;
}

export const OFFER_ERROR = "Não foi possível cobrar a oferta agora. Nada foi cobrado. Tente de novo.";
export const OFFER_UNAVAILABLE = "A cobrança desta oferta está indisponível agora. Nada foi cobrado.";
const SETTLE_NOTICE = { failed: "O pagamento da oferta não foi concluído. Nada foi cobrado.", expired: "O prazo para pagar a oferta acabou. Nada foi cobrado." } as const;

const stageKey = (tx: string) => `vp-ck-offer:${tx}`;
const chargeKey = (tx: string) => `vp-ck-offer-pending:${tx}`;

/** Aceita também o formato antigo (texto puro "down" ou "closed"). */
export function readOfferStage(tx: string): StoredStage {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(stageKey(tx)); } catch { /* sem armazenamento: começa do início */ }
  if (raw === "down" || raw === "closed") return { stage: raw };
  try {
    const data = raw ? (JSON.parse(raw) as Partial<StoredStage>) : null;
    if (data && (data.stage === "up" || data.stage === "down" || data.stage === "closed" || data.stage === "taken")) {
      return { stage: data.stage, step: data.step === "downsell" ? "downsell" : data.step === "upsell" ? "upsell" : undefined, redirected: data.redirected === true };
    }
  } catch { /* valor estranho: começa do início */ }
  return { stage: "up" };
}

export type OfferView =
  | { kind: "none" }
  | { kind: "redirect" | "link" | "charge"; step: OfferStep }
  | { kind: "taken"; step: OfferStep };

type ProcessorAbility = Pick<CheckoutProcessor, "available" | "CardFields" | "createOfferPayment">;

/**
 * O que aparece agora. Etapa que não tem como aparecer (sem cobrança possível e sem link) é pulada.
 * Tipo "page": na primeira vez leva ao link do vendedor; depois disso vira um cartão com o link, sem levar de novo.
 */
export function resolveOfferView(offer: PostPurchaseOffer | null, stored: StoredStage, processor: ProcessorAbility): OfferView {
  if (!offer) return { kind: "none" };
  const stepOf = (name: OfferStepName | undefined) => (name === "downsell" && offer.downsell ? offer.downsell : offer.upsell);
  const paid = offer.taken.find((item) => item.outcome === "approved");
  if (paid) return { kind: "taken", step: stepOf(paid.step) };
  if (stored.stage === "taken") return { kind: "taken", step: stepOf(stored.step) };
  if (stored.stage === "closed") return { kind: "none" };
  if (stored.stage === "up") {
    if (offer.type === "page") {
      if (offer.upsell.url) return { kind: stored.redirected ? "link" : "redirect", step: offer.upsell };
    } else {
      const mode = stepMode(offer.upsell, processor);
      if (mode !== "none") return { kind: mode, step: offer.upsell };
    }
  }
  const mode = stepMode(offer.downsell, processor);
  return mode !== "none" && offer.downsell ? { kind: mode, step: offer.downsell } : { kind: "none" };
}

interface Options {
  transactionId: string;
  offer: PostPurchaseOffer | null;
  processor: CheckoutProcessor;
  /** Oferta paga e confirmada pelo servidor (o checkout usa para disparar o pixel de compra). */
  onPaid?: (step: OfferStep, charge: OfferCharge) => void;
}

export function useOfferFlow({ transactionId, offer, processor, onPaid }: Options) {
  const [stored, setStoredState] = useState<StoredStage>(() => readOfferStage(transactionId));
  const [charge, setCharge] = useState<{ charge: OfferCharge; restored: boolean } | null>(() => {
    const saved = readJson<OfferCharge>("session", chargeKey(transactionId));
    return saved && typeof saved.transactionId === "string" && Date.now() - saved.savedAt < KEEP_PENDING_MS ? { charge: saved, restored: true } : null;
  });
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);

  const setStored = useCallback((next: StoredStage) => {
    setStoredState(next);
    writeJson("local", stageKey(transactionId), next);
  }, [transactionId]);

  const view = useMemo(() => resolveOfferView(offer, stored, processor), [offer, stored, processor]);
  const step = view.kind === "none" ? null : view.step;
  // A cobrança aberta só vale para a etapa que está na tela.
  const open = charge && view.kind === "charge" && charge.charge.step === view.step.step ? charge : null;

  const dropCharge = useCallback(() => {
    removeKey("session", chargeKey(transactionId));
    setCharge(null);
  }, [transactionId]);

  const finish = useCallback((paidStep: OfferStep, paid: OfferCharge) => {
    dropCharge();
    setNotice(null);
    setStored({ stage: "taken", step: paidStep.step });
    onPaid?.(paidStep, paid);
  }, [dropCharge, onPaid, setStored]);

  const accept = useCallback(async (method: CheckoutMethod, extra: { installments?: number; cardToken?: string; total: number }) => {
    if (busy.current || !step || view.kind !== "charge" || !processor.createOfferPayment) return;
    busy.current = true;
    setSubmitting(true);
    setNotice(null);
    try {
      const result = await processor.createOfferPayment({ parentTransactionId: transactionId, step: step.step, method, installments: extra.installments, cardToken: extra.cardToken });
      if (result.status === "unavailable") { setNotice(OFFER_UNAVAILABLE); return; }
      const next: OfferCharge = { step: step.step, transactionId: result.transactionId, method, payload: result.status === "pending" ? result.paymentPayload : {}, total: extra.total, savedAt: Date.now() };
      if (result.status === "approved") { finish(step, next); return; }
      writeJson("session", chargeKey(transactionId), next);
      setCharge({ charge: next, restored: false });
    } catch {
      setNotice(OFFER_ERROR);
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }, [finish, processor, step, transactionId, view.kind]);

  usePaymentWatch(open?.charge.transactionId ?? null, open?.restored ?? false, (outcome) => {
    if (!open || !step) return;
    if (outcome === "approved") { finish(step, open.charge); return; }
    dropCharge();
    setNotice(SETTLE_NOTICE[outcome]);
  });

  /** Recusar: do upsell vai ao downsell (se houver como mostrar) e depois some. Cobrança aberta é abandonada. */
  const decline = useCallback(() => {
    dropCharge();
    setNotice(null);
    setStored({ stage: step?.step === "upsell" ? "down" : "closed" });
  }, [dropCharge, setStored, step]);

  /** Volta do código Pix para o cartão da oferta. Não cancela a cobrança na adquirente, por isso a tela avisa para não pagar duas vezes. */
  const cancelCharge = useCallback(() => { dropCharge(); setNotice(null); }, [dropCharge]);

  /** Marca que o redirecionamento do tipo "page" já aconteceu: ao voltar, a pessoa não é levada de novo. */
  const markRedirected = useCallback(() => setStored({ stage: "up", redirected: true }), [setStored]);

  return { view, charge: open?.charge ?? null, submitting, notice, accept, decline, cancelCharge, markRedirected };
}
