import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { PremiumPanel } from "@/pages/admin/tabs/AdminPremium";
import { ReasonDialog } from "./ReasonDialog";
import { SETTINGS_KEY, callRpc } from "./settingsApi";
import { whenLabel } from "./settingsModel";

export const REFUND_FEE_KEY = ["admin-settings", "refund-fee"] as const;
export interface RefundFeePolicy { returnFee: boolean; updatedAt: string | null; updatedBy: string | null }

export function normalizeRefundFeePolicy(raw: unknown): RefundFeePolicy {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    // Sem resposta clara vale o padrão do banco: a taxa volta.
    returnFee: o.return_fee !== false,
    updatedAt: typeof o.updated_at === "string" ? o.updated_at : null,
    updatedBy: typeof o.updated_by === "string" && o.updated_by ? o.updated_by : null,
  };
}

/** A conta de um reembolso de exemplo, para o dono ver quem paga o quê em cada regra. */
export function refundExample(returnFee: boolean, amount = 100, fee = 6) {
  const net = amount - fee;
  return { amount, fee, sellerDebit: returnFee ? net : amount, platformKeeps: returnFee ? 0 : fee };
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Taxa da plataforma no reembolso: devolver (o seller é debitado só do líquido e a plataforma abre mão da taxa)
 * ou ficar com ela (o seller é debitado do valor inteiro devolvido). Vale para reembolsos feitos depois da troca.
 */
export function RefundFeePanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: REFUND_FEE_KEY, queryFn: async () => normalizeRefundFeePolicy(await callRpc("get_refund_fee_policy")), staleTime: 60_000 });
  const [target, setTarget] = useState<boolean | null>(null);
  const [last, setLast] = useState(true);
  const policy = q.data;
  const ask = (next: boolean) => { setLast(next); setTarget(next); };
  const ex = refundExample(policy?.returnFee ?? true);
  const next = refundExample(last);

  return (
    <PremiumPanel title="Reembolso" icon={Undo2}>
      {q.isLoading ? (
        <p className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando a regra…</p>
      ) : q.isError || !policy ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-foreground">
          <span>Não foi possível carregar a regra de reembolso.</span>
          <button type="button" className="font-semibold text-primary hover:underline" onClick={() => void q.refetch()}>Tentar de novo</button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0 flex-1 basis-[280px]">
              <label htmlFor="settings-refund-fee" className="text-[14.5px] font-semibold text-foreground">Devolver a nossa taxa quando a venda é reembolsada</label>
              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                {policy.returnFee
                  ? "Ligado: o seller devolve só o que recebeu e a plataforma abre mão da taxa da parte reembolsada."
                  : "Desligado: a plataforma fica com a taxa e o seller devolve o valor inteiro do reembolso."}
                {policy.updatedAt && ` Alterado ${whenLabel(policy.updatedAt)}${policy.updatedBy ? `, por ${policy.updatedBy}` : ""}.`}
              </p>
            </div>
            <Switch id="settings-refund-fee" checked={policy.returnFee} onCheckedChange={(v) => ask(v)} aria-label="Devolver a nossa taxa quando a venda é reembolsada" />
          </div>
          <dl className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 rounded-xl bg-muted/50 p-4 text-[13px]">
            <dt className="text-muted-foreground">Exemplo: venda de {brl(ex.amount)} com taxa de {brl(ex.fee)}, reembolso total</dt><dd />
            <dt className="text-foreground">Sai do saldo do seller</dt><dd className="text-right font-semibold tabular-nums text-foreground">{brl(ex.sellerDebit)}</dd>
            <dt className="text-foreground">Taxa que fica com a plataforma</dt><dd className="text-right font-semibold tabular-nums text-foreground">{brl(ex.platformKeeps)}</dd>
          </dl>
          <p className="mt-3 text-[12.5px] leading-snug text-muted-foreground">
            Vale para reembolsos feitos depois da troca, totais ou parciais (na proporção). Chargeback e MED não entram: neles o seller é debitado do líquido, como sempre.
          </p>
        </>
      )}

      <ReasonDialog open={target !== null} onClose={() => setTarget(null)} icon={<Undo2 className="h-5 w-5" />}
        title={last ? "Voltar a devolver a taxa no reembolso?" : "Ficar com a taxa no reembolso?"}
        confirmLabel={last ? "Devolver a taxa" : "Ficar com a taxa"} danger={!last}
        reason="required" presets={last ? ["Política de reembolso mais leve para o seller"] : ["Cobrir o custo da operação em vendas reembolsadas"]}
        confirmText={`Daqui para frente, num reembolso total de ${brl(next.amount)} com taxa de ${brl(next.fee)}, saem ${brl(next.sellerDebit)} do saldo do seller.`}
        onSubmit={async (reason) => {
          await callRpc("admin_set_refund_fee_policy", { _return_fee: last, _reason: reason });
          toast.success(last ? "A taxa volta a ser devolvida no reembolso." : "A plataforma passa a ficar com a taxa no reembolso.");
          await Promise.all([qc.invalidateQueries({ queryKey: REFUND_FEE_KEY }), qc.invalidateQueries({ queryKey: SETTINGS_KEY })]);
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">
          {last
            ? "O seller volta a devolver só o líquido da parte reembolsada. A taxa dessa parte sai da receita da plataforma."
            : "O seller passa a devolver o valor inteiro da parte reembolsada, taxa incluída. Reembolsos já feitos não mudam."}
        </p>
      </ReasonDialog>
    </PremiumPanel>
  );
}
