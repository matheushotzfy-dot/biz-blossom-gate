import { useCallback, useRef, useState } from "react";
import { firePixelEvent, type PixelConfig } from "@/lib/pixelTracking";
import type { CheckoutAttempt, CheckoutProcessor } from "./paymentContract";
import type { CheckoutOutcome } from "./status";
import { readJson, removeKey, writeJson } from "./storage";
import type { CheckoutMethod, CheckoutProduct } from "./types";
import { usePaymentWatch } from "./usePaymentWatch";

/** Cobrança aberta: guardada na sessão para que recarregar a página não perca o QR Code nem a consulta. */
export interface PaymentRecord {
  transactionId: string;
  method: CheckoutMethod;
  payload: Record<string, unknown>;
  total: number;
  email: string;
  savedAt: number;
}

export type FlowState =
  | { phase: "form"; notice: string | null }
  | { phase: "pending"; record: PaymentRecord; restored: boolean }
  | { phase: "approved" | "failed" | "expired"; record: PaymentRecord };

export const KEEP_PENDING_MS = 3 * 60 * 60 * 1000;
const pendingKey = (productId: string) => `vp-ck-pending:${productId}`;
const firedKey = (event: string, transactionId: string) => `vp-ck-fired:${event}:${transactionId}`;

export const GENERIC_ERROR = "Não foi possível iniciar o pagamento. Nada foi cobrado. Confira os dados e tente de novo.";
export const UNAVAILABLE_NOTICE = "Os pagamentos deste produto estão indisponíveis agora. Nada foi cobrado.";

function fireOnce(pixels: PixelConfig[], event: string, product: CheckoutProduct, record: PaymentRecord) {
  if (readJson<boolean>("session", firedKey(event, record.transactionId))) return;
  writeJson("session", firedKey(event, record.transactionId), true);
  firePixelEvent(pixels, event, { content_name: product.name, content_id: product.id, value: record.total, session_key: record.transactionId });
}

export function useCheckoutFlow(opts: { product: CheckoutProduct; pixels: PixelConfig[]; processor: CheckoutProcessor; restore?: boolean }) {
  const { product, pixels, processor, restore = true } = opts;
  const [state, setState] = useState<FlowState>(() => {
    const saved = restore ? readJson<PaymentRecord>("session", pendingKey(product.id)) : null;
    if (saved && typeof saved.transactionId === "string" && Date.now() - saved.savedAt < KEEP_PENDING_MS) {
      return { phase: "pending", record: saved, restored: true };
    }
    return { phase: "form", notice: null };
  });
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const pixelsRef = useRef(pixels);
  pixelsRef.current = pixels;

  const settle = useCallback((outcome: Exclude<CheckoutOutcome, "pending">, record: PaymentRecord) => {
    removeKey("session", pendingKey(product.id));
    if (outcome === "approved") fireOnce(pixelsRef.current, "Purchase", product, record);
    setState({ phase: outcome, record });
  }, [product]);

  const submit = useCallback(async (attempt: CheckoutAttempt, meta: { total: number }) => {
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    try {
      const result = await processor.createPayment(attempt);
      if (result.status === "unavailable") {
        setState({ phase: "form", notice: UNAVAILABLE_NOTICE });
        return;
      }
      const record: PaymentRecord = {
        transactionId: result.transactionId,
        method: attempt.method,
        payload: result.status === "pending" ? result.paymentPayload : {},
        total: meta.total,
        email: attempt.customer.email,
        savedAt: Date.now(),
      };
      if (result.status === "approved") { settle("approved", record); return; }
      writeJson("session", pendingKey(product.id), record);
      if (record.method === "pix") fireOnce(pixelsRef.current, "PixGenerated", product, record);
      if (record.method === "boleto") fireOnce(pixelsRef.current, "BoletoGenerated", product, record);
      setState({ phase: "pending", record, restored: false });
    } catch {
      setState({ phase: "form", notice: GENERIC_ERROR });
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }, [processor, product, settle]);

  const reset = useCallback(() => {
    removeKey("session", pendingKey(product.id));
    setState({ phase: "form", notice: null });
  }, [product.id]);

  const dismissNotice = useCallback(() => setState((prev) => (prev.phase === "form" && prev.notice ? { phase: "form", notice: null } : prev)), []);

  // Consulta o status enquanto há cobrança aberta (prazos em usePaymentWatch).
  const pendingRecord = state.phase === "pending" ? state.record : null;
  usePaymentWatch(pendingRecord?.transactionId ?? null, state.phase === "pending" && state.restored, (outcome) => {
    if (pendingRecord) settle(outcome, pendingRecord);
  });

  return { state, submitting, submit, reset, dismissNotice };
}
