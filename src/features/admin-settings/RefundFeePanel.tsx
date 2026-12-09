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
export interface FeeRule { returnFee: boolean; updatedAt: string | null; updatedBy: string | null }
export interface RefundFeePolicy extends FeeRule { dispute: FeeRule }
type RuleId = "refund" | "dispute";

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export function normalizeRefundFeePolicy(raw: unknown): RefundFeePolicy {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    // Sem resposta clara vale o padrão do banco: a taxa volta.
    returnFee: o.return_fee !== false, updatedAt: str(o.updated_at), updatedBy: str(o.updated_by),
    dispute: { returnFee: o.dispute_return_fee !== false, updatedAt: str(o.dispute_updated_at), updatedBy: str(o.dispute_updated_by) },
  };
}

/** A conta de uma venda de exemplo devolvida por inteiro, para o dono ver quem paga o quê em cada regra. */
export function refundExample(returnFee: boolean, amount = 100, fee = 6) {
  const net = amount - fee;
  return { amount, fee, sellerDebit: returnFee ? net : amount, platformKeeps: returnFee ? 0 : fee };
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const RULES: Record<RuleId, {
  label: string; on: string; off: string; rpc: string; scope: string;
  askOn: string; askOff: string; doneOn: string; doneOff: string; presetOn: string; presetOff: string;
}> = {
  refund: {
    label: "Devolver a nossa taxa quando a venda é reembolsada",
    on: "Ligado: o seller devolve só o que recebeu e a plataforma abre mão da taxa da parte reembolsada.",
    off: "Desligado: a plataforma fica com a taxa e o seller devolve o valor inteiro do reembolso.",
    rpc: "admin_set_refund_fee_policy", scope: "num reembolso total",
    askOn: "Voltar a devolver a taxa no reembolso?", askOff: "Ficar com a taxa no reembolso?",
    doneOn: "A taxa volta a ser devolvida no reembolso.", doneOff: "A plataforma passa a ficar com a taxa no reembolso.",
    presetOn: "Política de reembolso mais leve para o seller", presetOff: "Cobrir o custo da operação em vendas reembolsadas",
  },
  dispute: {
    label: "Devolver a nossa taxa em MED e chargeback",
    on: "Ligado: perdendo a disputa, o seller perde só o que recebeu e a plataforma abre mão da taxa.",
    off: "Desligado: a plataforma fica com a taxa e o seller perde o valor inteiro da venda.",
    rpc: "admin_set_dispute_fee_policy", scope: "num MED ou chargeback perdido",
    askOn: "Voltar a devolver a taxa em MED e chargeback?", askOff: "Ficar com a taxa em MED e chargeback?",
    doneOn: "A taxa volta a ser devolvida em MED e chargeback.", doneOff: "A plataforma passa a ficar com a taxa em MED e chargeback.",
    presetOn: "Política de disputa mais leve para o seller", presetOff: "Cobrir o custo da operação em MED e chargeback",
  },
};

/**
 * Taxa da plataforma quando o dinheiro volta para o comprador. Duas chaves separadas: reembolso e MED/chargeback.
 * Ligada, o seller é debitado só do líquido e a plataforma abre mão da taxa; desligada, a plataforma fica com a
 * taxa e o seller é debitado do valor inteiro. Vale para o que acontecer depois da troca.
 */
export function RefundFeePanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: REFUND_FEE_KEY, queryFn: async () => normalizeRefundFeePolicy(await callRpc("get_refund_fee_policy")), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<{ rule: RuleId; next: boolean }>({ rule: "refund", next: true });
  const policy = q.data;
  const meta = RULES[ask.rule];
  const next = refundExample(ask.next);

  const row = (id: RuleId, rule: FeeRule) => {
    const m = RULES[id];
    const ex = refundExample(rule.returnFee);
    return (
      <div key={id} className="py-4 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-[280px]">
            <label htmlFor={`settings-fee-${id}`} className="text-[14.5px] font-semibold text-foreground">{m.label}</label>
            <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
              {rule.returnFee ? m.on : m.off}
              {rule.updatedAt && ` Alterado ${whenLabel(rule.updatedAt)}${rule.updatedBy ? `, por ${rule.updatedBy}` : ""}.`}
            </p>
          </div>
          <Switch id={`settings-fee-${id}`} checked={rule.returnFee} onCheckedChange={(v) => { setAsk({ rule: id, next: v }); setOpen(true); }} aria-label={m.label} />
        </div>
        <p className="mt-2.5 text-[13px] text-foreground">
          Venda de {brl(ex.amount)} com taxa de {brl(ex.fee)}: saem <strong className="font-semibold tabular-nums">{brl(ex.sellerDebit)}</strong> do saldo do seller e a plataforma fica com <strong className="font-semibold tabular-nums">{brl(ex.platformKeeps)}</strong>.
        </p>
      </div>
    );
  };

  return (
    <PremiumPanel title="Taxa em reembolso, MED e chargeback" icon={Undo2}>
      {q.isLoading ? (
        <p className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando as regras…</p>
      ) : q.isError || !policy ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-foreground">
          <span>Não foi possível carregar as regras de taxa.</span>
          <button type="button" className="font-semibold text-primary hover:underline" onClick={() => void q.refetch()}>Tentar de novo</button>
        </div>
      ) : (
        <>
          <div className="divide-y divide-border">
            {row("refund", policy)}
            {row("dispute", policy.dispute)}
          </div>
          <p className="mt-4 text-[12.5px] leading-snug text-muted-foreground">
            Cada chave vale para o que acontecer depois da troca. Reembolso parcial segue a proporção. Em MED e chargeback o líquido já fica congelado na abertura; a taxa só entra na conta se o seller perder.
          </p>
        </>
      )}

      <ReasonDialog open={open} onClose={() => setOpen(false)} icon={<Undo2 className="h-5 w-5" />}
        title={ask.next ? meta.askOn : meta.askOff}
        confirmLabel={ask.next ? "Devolver a taxa" : "Ficar com a taxa"} danger={!ask.next}
        reason="required" presets={[ask.next ? meta.presetOn : meta.presetOff]}
        confirmText={`Daqui para frente, ${meta.scope} de ${brl(next.amount)} com taxa de ${brl(next.fee)}, saem ${brl(next.sellerDebit)} do saldo do seller.`}
        onSubmit={async (reason) => {
          await callRpc(meta.rpc, { _return_fee: ask.next, _reason: reason });
          toast.success(ask.next ? meta.doneOn : meta.doneOff);
          await Promise.all([qc.invalidateQueries({ queryKey: REFUND_FEE_KEY }), qc.invalidateQueries({ queryKey: SETTINGS_KEY })]);
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">
          {ask.next
            ? "O seller volta a ser debitado só do líquido. A taxa sai da receita da plataforma."
            : "O seller passa a ser debitado do valor inteiro, taxa incluída. O que já foi decidido não muda."}
        </p>
      </ReasonDialog>
    </PremiumPanel>
  );
}
