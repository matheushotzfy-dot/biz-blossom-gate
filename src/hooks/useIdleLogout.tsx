import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

/** Quanto antes de sair a pessoa é avisada. */
export const IDLE_WARNING_MS = 60_000;

/** Movimento de mouse e rolagem não confirmam presença enquanto o aviso está na tela (podem ser sem querer). */
const PASSIVE = new Set(["mousemove", "scroll"]);
const EVENTS = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"] as const;

/**
 * Sai sozinho depois de `minutes` sem uso (protege as sessões do admin e da equipe). Qualquer clique, tecla, toque,
 * rolagem ou movimento do mouse recomeça a contagem. Um minuto antes de sair aparece um aviso com
 * "Continuar conectado"; enquanto ele está na tela, só clique, tecla ou toque (ou o próprio botão) seguram a sessão.
 * A contagem é desta aba: outra aba aberta não segura esta.
 */
export function useIdleLogout(minutes = 15, redirectTo = "/admin-matheus") {
  useEffect(() => {
    const total = minutes * 60_000;
    const warnAfter = Math.max(total - IDLE_WARNING_MS, 0);
    const toastId = `idle-logout:${redirectTo}`;
    let warnTimer: number | undefined;
    let outTimer: number | undefined;
    let warning = false;
    let done = false;

    const clear = () => { window.clearTimeout(warnTimer); window.clearTimeout(outTimer); };

    const logout = async () => {
      if (done) return;
      done = true;
      clear();
      toast.dismiss(toastId);
      try {
        await supabase.auth.signOut();
      } finally {
        toast.warning(`Sessão encerrada depois de ${minutes} min sem uso.`);
        window.location.replace(redirectTo);
      }
    };

    const restart = () => {
      if (done) return;
      if (warning) { warning = false; toast.dismiss(toastId); }
      clear();
      warnTimer = window.setTimeout(warn, warnAfter);
      outTimer = window.setTimeout(() => { void logout(); }, total);
    };

    function warn() {
      if (done) return;
      warning = true;
      toast.warning("Você vai sair do painel em 1 minuto", {
        id: toastId,
        description: `Por segurança, a sessão fecha depois de ${minutes} min sem uso.`,
        duration: Infinity,
        action: { label: "Continuar conectado", onClick: () => restart() },
      });
    }

    const onActivity = (e: Event) => {
      if (warning && PASSIVE.has(e.type)) return;
      restart();
    };

    EVENTS.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    restart();

    return () => {
      done = true;
      clear();
      if (warning) toast.dismiss(toastId);
      EVENTS.forEach((e) => window.removeEventListener(e, onActivity));
    };
  }, [minutes, redirectTo]);
}
