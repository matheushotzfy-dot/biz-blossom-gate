import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { toast } from "sonner";
import { useReason } from "@/components/seller-ui/confirm";
import { AdminButton, Notice, SettingGroup, SettingRow, StatusBadge } from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { friendlyError } from "@/lib/friendlyError";
import { callRpc } from "./toolsApi";
import { LIMITS, SWITCH_COPY, SWITCH_KEYS, sinceLine, type SwitchKey, type ToolsData } from "./toolsModel";

/**
 * As duas pausas de emergência, uma linha cada. Cada uma pede o motivo (5 a 300 caracteres, o limite do servidor)
 * e a senha de novo, e vale no banco (não só na tela).
 */
export function PausePanel({ data, onChanged }: { data: ToolsData; onChanged: () => void }) {
  const { ask, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [error, setError] = useState<{ key: SwitchKey; text: string } | null>(null);

  const apply = useMutation({
    mutationFn: (a: { key: SwitchKey; paused: boolean; reason: string }) => callRpc("admin_set_kill_switch", { _key: a.key, _paused: a.paused, _reason: a.reason }),
    onSuccess: (_d, a) => { toast.success(a.paused ? `${SWITCH_COPY[a.key].title} pausados.` : `${SWITCH_COPY[a.key].title} liberados.`); onChanged(); },
    onError: (e, a) => setError({ key: a.key, text: friendlyError(e, "Não foi possível mudar. Nada mudou.") }),
  });

  const run = async (key: SwitchKey, paused: boolean) => {
    setError(null);
    const copy = SWITCH_COPY[key];
    const step = paused ? copy.pause : copy.resume;
    const reason = await ask({
      title: step.title, description: step.description, tone: paused ? "danger" : "default", label: "Motivo", minLength: LIMITS.reasonMin, maxLength: LIMITS.reason,
      confirmLabel: step.label, placeholder: paused ? "Ex.: instabilidade na adquirente, aguardando contato" : "Ex.: problema resolvido, tudo normalizado",
    });
    if (!reason) return;
    sensitive.confirm(`${step.label}: ${reason}`, async () => { await apply.mutateAsync({ key, paused, reason }).catch(() => undefined); });
  };

  return (
    <SettingGroup title="Pausas de emergência" description="Valem na hora, para todos os sellers. Pedem o motivo e a senha de novo, e ficam na auditoria.">
      {SWITCH_KEYS.map((key) => {
        const copy = SWITCH_COPY[key];
        const s = data.switches[key];
        const since = sinceLine(s);
        const busy = apply.isPending && apply.variables?.key === key;
        return (
          <div key={key} role="group" aria-label={copy.title}>
            <SettingRow label={copy.title}
              hint={<>
                {copy.effect}
                {since ? <><br />{since}{s.reason ? ` Motivo: ${s.reason}` : ""}</> : !s.paused ? <><br />Nunca foi pausado por aqui.</> : null}
              </>}
              control={
                <span className="sis-pause">
                  <StatusBadge tone={s.paused ? "bad" : "good"}>{s.paused ? copy.pausedWord : copy.openWord}</StatusBadge>
                  <AdminButton variant={s.paused ? "primary" : "danger"} icon={s.paused ? Play : Pause} busy={busy} disabled={apply.isPending}
                    onClick={() => void run(key, !s.paused)}>
                    {s.paused ? copy.resume.label : copy.pause.label}
                  </AdminButton>
                </span>
              } />
            {error?.key === key && <div style={{ padding: "0 20px 16px" }}><Notice tone="bad">{error.text}</Notice></div>}
          </div>
        );
      })}
      {reasonDialog}
      {sensitive.dialog}
    </SettingGroup>
  );
}
