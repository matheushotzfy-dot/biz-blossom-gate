import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { AdminButton, ErrorState, InfoList, SheetSection, SkeletonRows } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { RESERVE_KEY, useAdminReserve } from "./reserveApi";
import { ReserveDialog, type ReserveDialogState } from "./ReserveDialog";
import { RemoveReserveDialog } from "./ReservePanel";
import { RESERVE_METHODS, holdLabel, resolve } from "./reserveModel";

/** Retenção de saldo na ficha do seller: a regra que vale para ele, e definir ou tirar a regra própria (motivo + senha). */
export function SellerReserveCard({ seller, canEdit }: { seller: SellerHit; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useAdminReserve(seller.user_id, canEdit);
  const [edit, setEdit] = useState<ReserveDialogState | null>(null);
  const [remove, setRemove] = useState(false);
  const s = q.data?.seller;
  const own = s?.own === true && s.origin === "manual";

  return (
    <SheetSection title="Retenção de saldo" description="A parte de cada venda que fica presa antes de cair no saldo. Vale só para as vendas feitas depois da mudança.">
      {!canEdit ? (
        <p className="ss-soft">Só o administrador vê e altera a retenção de saldo.</p>
      ) : !q.data || !s ? (
        q.isError ? <ErrorState title="Não foi possível carregar a retenção deste seller." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
          : <SkeletonRows rows={2} label="Carregando a retenção" />
      ) : (
        <>
          <InfoList items={[
            { label: "Regra", value: own ? "Própria, definida pela equipe" : s.own ? "Regra anterior da plataforma, mantida nesta conta" : "Segue a regra da plataforma", strong: true },
            { label: "Regra geral", value: holdLabel(s.rule.general_pct, s.rule.general_days) },
            ...RESERVE_METHODS.map((m) => { const r = resolve(s.rule, m.id); return { label: m.label, value: r.own ? holdLabel(r.pct, r.days) : "Segue a geral" }; }),
          ]} />
          <div className="ss-actions">
            <AdminButton size="sm" onClick={() => setEdit({ target: "seller", seller, rule: s.rule, own })}>{own ? "Alterar regra" : "Definir regra própria"}</AdminButton>
            {s.own && <AdminButton size="sm" variant="quiet" onClick={() => setRemove(true)}>Voltar para a regra da plataforma</AdminButton>}
          </div>
          <ReserveDialog state={edit} onClose={() => setEdit(null)} />
          <RemoveReserveDialog seller={remove ? seller : null} last={seller} onClose={() => setRemove(false)} globalRule={q.data.global} onDone={() => void qc.invalidateQueries({ queryKey: RESERVE_KEY })} />
        </>
      )}
    </SheetSection>
  );
}
