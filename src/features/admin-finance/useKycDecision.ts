import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { friendlyError } from "@/lib/friendlyError";
import { isStaleDecision } from "@/features/admin-kyc/kycAdmin";

/** Escolha do gerente no menu de aprovação: "default" e "none" não escolhem ninguém, qualquer outro valor é o id. */
export function managerForApproval(choice: string): string | null {
  return choice === "default" || choice === "none" ? null : choice;
}

export const MIN_KYC_REASON = 5;

/** Outra pessoa decidiu antes: nada mudou e a ficha relê a conta. */
export const STALE_REJECT_MESSAGE = "Esta conta não está mais esperando análise. A ficha foi atualizada com a situação de agora.";

/** A função do banco ainda não conhece o parâmetro `_skip_manager` (migration pendente). */
export function isMissingSignature(error: { code?: string; message?: string } | null | undefined): boolean {
  const msg = String(error?.message ?? "");
  return error?.code === "PGRST202" || /could not find the function|_skip_manager/i.test(msg);
}

/**
 * Aprovar ou recusar o cadastro de um seller. As duas ações notificam o seller, então só uma roda por vez:
 * o guarda é um ref (vale já no mesmo clique) e `busy` desliga os botões na tela.
 *
 * Gerente na aprovação: no servidor, `_manager` nulo quer dizer "o gerente padrão". Para "Nenhum gerente" a tela manda
 * `_skip_manager: true`. Enquanto a função não tiver esse parâmetro, a tela só aprova sem gerente quando não existe
 * gerente padrão (aí nulo dá o mesmo resultado); com gerente padrão, recusa em vez de vincular a conta a ele.
 */
export function useKycDecision({ enabled, onDone, onStale }: {
  enabled: boolean;
  onDone: (userId: string, kind: "approved" | "rejected") => void;
  /** A conta saiu da situação que a tela mostrava (outra pessoa decidiu): a ficha relê a conta. */
  onStale?: (userId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const guarded = useCallback(async (job: () => Promise<boolean>): Promise<boolean> => {
    if (!enabled || running.current) return false;
    running.current = true;
    setBusy(true);
    try { return await job(); } finally { running.current = false; setBusy(false); }
  }, [enabled]);

  /** `defaultManager`: nome do gerente padrão, `null` quando não há (para a frase do aviso e para a regra acima). */
  const approve = useCallback((userId: string, managerChoice: string, defaultManager: string | null = null) => guarded(async () => {
    if (!userId) return false;
    const call = (args: Record<string, unknown>) => supabase.rpc("admin_approve_seller_with_manager" as never, args as never);
    let { error } = managerChoice === "none"
      ? await call({ _seller: userId, _manager: null, _skip_manager: true })
      : await call({ _seller: userId, _manager: managerForApproval(managerChoice) });
    if (error && managerChoice === "none" && isMissingSignature(error)) {
      if (defaultManager) {
        toast.error("Ainda não dá para aprovar sem gerente: o servidor colocaria a conta na carteira do gerente padrão.", {
          description: `Escolha um gerente ou tire ${defaultManager} de gerente padrão em Equipe.`,
        });
        return false;
      }
      ({ error } = await call({ _seller: userId, _manager: null }));
    }
    if (error) { toast.error(friendlyError(error)); return false; }
    toast.success(managerChoice === "none" ? "Cadastro aprovado, sem gerente."
      : managerChoice !== "default" ? "Cadastro aprovado e vinculado ao gerente escolhido."
        : defaultManager ? `Cadastro aprovado e vinculado ao gerente padrão, ${defaultManager}.` : "Cadastro aprovado. Não há gerente padrão, então a conta ficou sem gerente.");
    onDone(userId, "approved");
    return true;
  }), [guarded, onDone]);

  /**
   * `expectedStatus`: a situação que a ficha mostrava ao pedir a recusa. A função de 3 parâmetros (a mesma da aba
   * Verificações) recusa com "Esta conta não está mais esperando análise" se a conta mudou no meio; nada muda no banco
   * e a ficha relê a conta (`onStale`).
   */
  const reject = useCallback((userId: string, rawReason: string, expectedStatus: string) => guarded(async () => {
    const reason = rawReason.trim();
    if (!userId) return false;
    if (reason.length < MIN_KYC_REASON) { toast.error(`Explique o motivo da recusa em pelo menos ${MIN_KYC_REASON} caracteres`); return false; }
    const { error } = await supabase.rpc("admin_reject_kyc" as never, { _user_id: userId, _reason: reason, _expected_status: expectedStatus } as never);
    if (error) {
      if (isStaleDecision(error)) { toast.error(STALE_REJECT_MESSAGE); onStale?.(userId); return false; }
      toast.error(friendlyError(error, "Não foi possível recusar o cadastro."));
      return false;
    }
    toast.success("Cadastro recusado. O seller recebeu o motivo.");
    onDone(userId, "rejected");
    return true;
  }), [guarded, onDone, onStale]);

  return { busy, approve, reject };
}
