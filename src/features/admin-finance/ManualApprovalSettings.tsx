import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Notice, SettingGroup, SettingRow, SkeletonRows } from "@/features/admin-ui";
import { rpcErrorMessage } from "./types";
import { useReason } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "./useSensitiveConfirm";

/**
 * Valor gravado em `platform_settings.manual_approval`. Só `acquirer_auto_intake` é lido por alguém (a edge
 * `acquirer-med-webhook`, quando houver adquirente). `refunds`, `med` e `withdrawals` não são lidos por nenhuma
 * função: todo reembolso entra na fila, todo MED é decidido à mão e nenhum saque se aprova sozinho, com ou sem
 * interruptor. Por isso eles saíram da tela. A gravação muda UMA regra por vez (`admin_set_manual_approval_key`,
 * que trava a linha no servidor): uma mudança feita em outra sessão nunca é desfeita por esta.
 */
export interface Settings { refunds: boolean; med: boolean; withdrawals: boolean; acquirer_auto_intake: boolean }
export const DEFAULTS: Settings = { refunds: true, med: true, withdrawals: true, acquirer_auto_intake: false };

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

async function readSettings(): Promise<Settings> {
  const { data, error } = await supabase.from("platform_settings").select("value").eq("key", "manual_approval").maybeSingle();
  if (error) throw error;
  // sem linha gravada = nunca foi alterado: vale o padrão
  return { ...DEFAULTS, ...((data?.value as Partial<Settings> | null) ?? {}) };
}

/** Regra da entrada automática de MED. Só o dono altera, com a senha de novo. */
export function ManualApprovalSettings() {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { confirm, dialog } = useSensitiveConfirm();
  const { ask: askReason, dialog: reasonDialog } = useReason();

  const load = useCallback(async () => {
    setState("loading");
    try { setS(await readSettings()); setState("ok"); } catch { setState("error"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (value: boolean) => {
    if (saving) return;
    setSaveError(null);
    const reason = await askReason({
      title: value ? "Ligar o MED automático pela adquirente?" : "Desligar o MED automático pela adquirente?",
      description: value ? "O MED passa a ser aberto sozinho quando a adquirente avisar." : "A adquirente passa a só gerar um alerta para você abrir o MED.",
      label: "Motivo (fica no histórico)", minLength: 5, confirmLabel: value ? "Continuar e ligar" : "Continuar e desligar", tone: "default",
    });
    if (!reason) return;
    confirm(`${value ? "Ligar" : "Desligar"} "Abrir MED automático pela adquirente". ${value ? "O MED passa a ser aberto sozinho quando a adquirente avisar." : "A adquirente passa a só gerar um alerta para você abrir o MED."}`, async () => {
      setSaving(true);
      try {
        const { data, error } = await supabase.rpc("admin_set_manual_approval_key" as never, { _key: "acquirer_auto_intake", _value: value, _reason: reason.trim() } as never);
        if (error) {
          setSaveError(sentence(rpcErrorMessage(error)));
          // "nada a mudar": outra sessão já tinha mudado. Relê para mostrar o valor real.
          if (/nada a mudar/i.test(String((error as { message?: string }).message ?? ""))) void load();
          return;
        }
        setS({ ...DEFAULTS, ...((data as unknown as Partial<Settings>) ?? {}) });
        toast.success(value ? "MED automático ligado" : "MED automático desligado");
      } catch (e) {
        setSaveError(sentence(rpcErrorMessage(e)));
      } finally { setSaving(false); }
    });
  };

  return (
    <SettingGroup title="Aprovação manual" description="Reembolsos, MED e saques sempre esperam a sua decisão. A regra abaixo só vale com uma adquirente configurada.">
      {state === "loading" ? <SkeletonRows rows={1} label="Carregando a regra" />
        : state === "error" ? (
          <div style={{ padding: 16 }}>
            <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void load() }}>Não foi possível ler a regra atual. Ela não aparece para você não decidir olhando um valor que talvez não seja o real.</Notice>
          </div>
        ) : (
          <>
            <SettingRow htmlFor="ma-acquirer" label="Abrir MED automático pela adquirente" hint={s.acquirer_auto_intake ? "Ligado: o MED abre sozinho quando a adquirente avisar." : "Desligado: a adquirente só gera um alerta para você abrir."}
              control={<Switch id="ma-acquirer" checked={s.acquirer_auto_intake} disabled={saving} onCheckedChange={(v) => void toggle(v)} aria-label="Abrir MED automático pela adquirente" />} />
            {saveError && <div style={{ padding: "0 16px 16px" }}><Notice tone="bad">{saveError}</Notice></div>}
          </>
        )}
      {reasonDialog}
      {dialog}
    </SettingGroup>
  );
}
