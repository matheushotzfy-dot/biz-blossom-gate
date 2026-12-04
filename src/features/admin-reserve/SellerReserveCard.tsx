import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Edit, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorBlock } from "@/features/admin-antifraud/BlacklistPanel";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { PremiumPanel } from "@/pages/admin/tabs/AdminPremium";
import { RESERVE_KEY, useAdminReserve } from "./reserveApi";
import { ReserveDialog, type ReserveDialogState } from "./ReserveDialog";
import { RemoveReserveDialog, RuleTable } from "./ReservePanel";

/** Retenção de saldo na ficha do seller: mostra a regra que vale para ele e deixa definir ou tirar a regra própria. */
export function SellerReserveCard({ seller, canEdit }: { seller: SellerHit; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useAdminReserve(seller.user_id, canEdit);
  const [edit, setEdit] = useState<ReserveDialogState | null>(null);
  const [remove, setRemove] = useState(false);
  const s = q.data?.seller;
  const own = s?.own === true && s.origin === "manual";

  return (
    <PremiumPanel title="Retenção de saldo" icon={ShieldCheck}>
      <p className="mb-4 max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
        A parte de cada venda deste seller que fica retida antes de cair no saldo. A mudança vale só para as vendas feitas depois dela.
      </p>
      {!canEdit ? (
        <p className="text-[13px] text-muted-foreground">Só o administrador vê e altera a retenção de saldo.</p>
      ) : !q.data || !s ? (
        q.isError ? <ErrorBlock title="Não foi possível carregar a retenção deste seller." error={q.error} onRetry={() => void q.refetch()} />
          : <p className="flex items-center gap-2 py-4 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando a regra…</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <p className="mr-2 text-[15px] font-semibold text-foreground">
              {own ? "Regra própria, definida pela equipe" : s.own ? "Regra anterior da plataforma, mantida nesta conta" : "Segue a regra da plataforma"}
            </p>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEdit({ target: "seller", seller, rule: s.rule, own })}>
              <Edit className="h-3.5 w-3.5" /> {own ? "Alterar regra" : "Definir regra própria"}
            </Button>
            {s.own && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setRemove(true)}>Voltar para a regra da plataforma</Button>}
          </div>
          <div className="max-w-xl"><RuleTable rule={s.rule} /></div>
          <ReserveDialog state={edit} onClose={() => setEdit(null)} />
          <RemoveReserveDialog seller={remove ? seller : null} last={seller} onClose={() => setRemove(false)} globalRule={q.data.global} onDone={() => void qc.invalidateQueries({ queryKey: RESERVE_KEY })} />
        </>
      )}
    </PremiumPanel>
  );
}
