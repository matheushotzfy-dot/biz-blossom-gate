import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ChoiceGrid, FieldLabel } from "@/components/seller-ui/form";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc, useRefreshErrors } from "./errorsApi";
import { DELETE_PRESETS, DELETE_SCOPES, type DeleteScope } from "./errorsModel";

/**
 * Apaga erros já resolvidos. Os abertos nunca são apagados: resolva primeiro. Pede motivo e a senha de novo, e fica na auditoria.
 * `oldPossible` falso trava a opção dos antigos (nenhum erro resolvido está sem ocorrência há mais de 30 dias).
 */
export function DeleteDialog({ open, onClose, resolved, oldPossible }: { open: boolean; onClose: () => void; resolved: number; oldPossible: boolean }) {
  const refresh = useRefreshErrors();
  const first: DeleteScope = oldPossible ? "resolved_old" : "resolved";
  const [scope, setScope] = useState<DeleteScope>(first);
  // A escolha volta à primeira opção NA MESMA renderização em que o popup abre. Com `useEffect` o popup abria com a
  // escolha antiga, o foco automático caía nela e, depois que a escolha mudava, o contorno de foco ficava na opção
  // que não estava marcada (parecia haver duas marcadas).
  const [shownFor, setShownFor] = useState<string | null>(null);
  const openKey = open ? first : null;
  if (openKey !== shownFor) {
    setShownFor(openKey);
    if (openKey) setScope(first);
  }
  const current = DELETE_SCOPES.find((s) => s.value === scope)!;

  return (
    <ReasonDialog open={open} onClose={onClose} icon={<Trash2 className="h-5 w-5" />} title="Apagar erros resolvidos?"
      subtitle={`${resolved.toLocaleString("pt-BR")} ${resolved === 1 ? "erro resolvido" : "erros resolvidos"} no total`}
      confirmLabel="Apagar" busyLabel="Apagando…" danger reason="required" presets={DELETE_PRESETS}
      confirmText={`Apagar erros: ${current.label.toLowerCase()}. Não dá para desfazer.`}
      extraProblem={scope === "resolved_old" && !oldPossible ? "Nenhum erro resolvido está sem ocorrência há mais de 30 dias." : null}
      onSubmit={async (reason) => {
        const out = (await callRpc("admin_delete_error_logs", { _scope: scope, _reason: reason })) as { deleted?: number } | null;
        const n = Number(out?.deleted ?? 0);
        toast.success(`${n.toLocaleString("pt-BR")} ${n === 1 ? "registro apagado" : "registros apagados"}.`);
        refresh();
      }}>
      <div>
        <FieldLabel>O que apagar</FieldLabel>
        <ChoiceGrid<DeleteScope> label="O que apagar" columns={1} value={scope} onChange={setScope}
          options={DELETE_SCOPES.map((s) => ({
            value: s.value, label: s.label,
            description: s.value === "resolved_old" && !oldPossible ? "Nenhum erro resolvido está sem ocorrência há mais de 30 dias." : s.effect,
            disabled: s.value === "resolved_old" && !oldPossible,
          }))} />
        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">Não dá para desfazer.</p>
      </div>
    </ReasonDialog>
  );
}
