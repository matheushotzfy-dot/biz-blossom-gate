import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { outcomeFromStatus, type CheckoutOutcome } from "./status";

export type SettledOutcome = Exclude<CheckoutOutcome, "pending">;

/**
 * Confere o status de uma cobrança aberta (Pix ou boleto) em `get_checkout_status`: primeira consulta em 3 s
 * (ou na hora, quando a cobrança foi recuperada de uma visita anterior), depois a cada 5 s, a cada 15 s passados
 * ~5 min, e para em ~1 h. Volta a conferir quando a aba fica visível. Status desconhecido segue "pendente":
 * nada aprova por engano. Usado pelo checkout e pela oferta de depois da compra.
 */
export function usePaymentWatch(transactionId: string | null, immediate: boolean, onSettle: (outcome: SettledOutcome) => void) {
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;

  useEffect(() => {
    if (!transactionId) return;
    let stopped = false;
    let inFlight = false;
    let count = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (stopped || inFlight) return;
      inFlight = true;
      count += 1;
      let outcome: CheckoutOutcome = "pending";
      try {
        const { data, error } = await supabase.rpc("get_checkout_status", { _transaction_id: transactionId });
        if (!error) outcome = outcomeFromStatus(data);
      } catch { /* sem rede agora: tenta de novo */ }
      inFlight = false;
      if (stopped) return;
      if (outcome !== "pending") { settleRef.current(outcome); return; }
      if (count >= 300) return;
      timer = setTimeout(tick, count > 60 ? 15_000 : 5_000);
    };

    timer = setTimeout(tick, immediate ? 0 : 3_000);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (timer) clearTimeout(timer);
      void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [transactionId, immediate]);
}
