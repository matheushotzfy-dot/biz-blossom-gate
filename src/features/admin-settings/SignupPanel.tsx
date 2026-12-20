import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MailCheck } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Notice, SettingGroup, SettingRow } from "@/features/admin-ui";
import { ReasonDialog } from "./ReasonDialog";
import { SETTINGS_KEY, callRpc } from "./settingsApi";
import { REASON_PRESETS, changedBy, type SettingsData } from "./settingsModel";
import "./settings.css";

/** O risco de deixar a confirmação desligada, numa frase (usado aqui e no aviso do topo de Configurações). */
export const SIGNUP_RISK = "Sem confirmação de e-mail, qualquer pessoa cria conta com o e-mail de um comprador e recebe o acesso aos cursos dele.";

export function SignupPanel({ data }: { data: SettingsData }) {
  const qc = useQueryClient();
  const on = data.signup.requireEmailVerification;
  const [target, setTarget] = useState<boolean | null>(null);
  const [last, setLast] = useState<boolean>(!on);
  const ask = (next: boolean) => { setLast(next); setTarget(next); };

  return (
    <SettingGroup title="Cadastro" description="Como uma conta nova entra no painel.">
      <SettingRow htmlFor="settings-email-verification" label="Exigir confirmação de e-mail"
        hint={<>{on ? "Quem cria conta precisa clicar no link enviado por e-mail antes de entrar." : "Quem cria conta entra na hora, sem confirmar o e-mail."}{data.signup.configured && data.signup.updatedAt ? ` ${changedBy("Alterado", data.signup.updatedAt, data.signup.updatedBy)}` : ""}</>}
        control={<Switch id="settings-email-verification" checked={on} onCheckedChange={(v) => ask(v)} aria-label="Exigir confirmação de e-mail" />} />
      {!on && (
        <div className="cfg-box-pad">
          <Notice tone="warn" details={<p>A entrega de acesso procura contas pelo e-mail do comprador. Deixe desligado só enquanto não houver envio de e-mail funcionando: ligado sem envio, ninguém novo consegue entrar.</p>}>{SIGNUP_RISK}</Notice>
        </div>
      )}

      <ReasonDialog open={target !== null} onClose={() => setTarget(null)} icon={<MailCheck className="h-5 w-5" />}
        title={last ? "Ligar a confirmação de e-mail?" : "Desligar a confirmação de e-mail?"}
        confirmLabel={last ? "Ligar confirmação" : "Desligar confirmação"} danger={!last}
        reason={last ? "none" : "required"} presets={REASON_PRESETS.email}
        confirmText={last ? "Novas contas passam a precisar confirmar o e-mail antes de entrar." : "Novas contas passam a entrar sem confirmar o e-mail. Isso permite roubar o acesso de compradores."}
        onSubmit={async (reason) => {
          await callRpc("admin_set_email_verification", { _enabled: last, _reason: last ? "" : reason });
          toast.success(last ? "Confirmação de e-mail ligada." : "Confirmação de e-mail desligada.");
          await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">
          {last
            ? "Quem criar conta daqui para frente precisa confirmar o e-mail. Contas que já existem não mudam. Só ligue se o envio de e-mail estiver funcionando, senão ninguém novo consegue entrar."
            : "Quem criar conta daqui para frente entra sem confirmar o e-mail. Qualquer pessoa pode usar o e-mail de um comprador e receber o conteúdo dele."}
        </p>
      </ReasonDialog>
    </SettingGroup>
  );
}
