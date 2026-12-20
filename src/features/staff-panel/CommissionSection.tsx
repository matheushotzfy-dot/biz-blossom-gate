import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Send, Wallet } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AdminButton, AdminPage, EmptyState, ErrorState, Section, SkeletonRows, Stat, StatRow, StatusBadge, type Tone } from "@/features/admin-ui";
import {
  PAYOUT_STATUS, availableForPayout, checkPayout, dayTime, ledgerLabel, money, staffError, type LedgerRow, type Payout, type Portfolio,
} from "./staffPanelModel";

const TONE: Record<string, Tone> = { success: "good", warning: "warn", destructive: "bad", info: "info", neutral: "neutral" };

/** Comissão do gerente: saldo, o que entrou e saiu, e o pedido de pagamento (o dono paga por fora e marca como pago). */
export default function CommissionSection({ data, range }: { data: Portfolio; range: { from: Date; to: Date } }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const uid = user?.id ?? "";
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const payouts = useQuery({
    queryKey: ["staff-commission", "payouts", uid],
    enabled: !!uid,
    queryFn: async (): Promise<Payout[]> => {
      const { data: rows, error: e } = await supabase.from("staff_commission_payouts").select("id,amount,status,method,notes,created_at,processed_at").eq("staff_user_id", uid).order("created_at", { ascending: false }).limit(30);
      if (e) throw e;
      return (rows ?? []).map((r) => ({ id: r.id, amount: Number(r.amount) || 0, status: r.status ?? "pending", method: r.method, notes: r.notes, createdAt: r.created_at, processedAt: r.processed_at }));
    },
  });
  const ledger = useQuery({
    queryKey: ["staff-commission", "ledger", uid, range.from.toISOString(), range.to.toISOString()],
    enabled: !!uid,
    queryFn: async (): Promise<LedgerRow[]> => {
      const { data: rows, error: e } = await supabase.from("staff_commissions_ledger").select("id,type,amount,balance_after,description,created_at")
        .eq("staff_user_id", uid).gte("created_at", range.from.toISOString()).lte("created_at", range.to.toISOString())
        .order("created_at", { ascending: false }).limit(100);
      if (e) throw e;
      return (rows ?? []).map((r) => ({ id: r.id, type: r.type ?? "", amount: Number(r.amount) || 0, balanceAfter: Number(r.balance_after) || 0, description: r.description, createdAt: r.created_at }));
    },
  });

  const m = data.metrics;
  const available = availableForPayout(m.commissionBalance, payouts.data ?? []);
  const pendingTotal = (payouts.data ?? []).filter((p) => p.status === "pending").reduce((s, p) => s + p.amount, 0);
  const check = checkPayout(amount, available);

  const request = async () => {
    setTried(true); setError(null);
    if (busy || !check.amount || !uid) return;
    setBusy(true);
    try {
      const { error: e } = await supabase.from("staff_commission_payouts").insert({ staff_user_id: uid, amount: check.amount, method: "pix", notes: note.trim() || null });
      if (e) { setError(staffError(e)); return; }
      toast.success("Pedido de pagamento enviado ao dono.");
      setAmount(""); setNote(""); setTried(false);
      void qc.invalidateQueries({ queryKey: ["staff-commission"] });
      void qc.invalidateQueries({ queryKey: ["staff-portfolio"] });
    } finally { setBusy(false); }
  };

  return (
    <AdminPage title="Comissão"
        description={data.commissionPct !== null ? `Você recebe ${data.commissionPct.toLocaleString("pt-BR")}% da taxa que cada venda paga da carteira gera. Reembolso e chargeback estornam a comissão daquela venda.` : "O dono ainda não definiu o seu percentual de comissão."}>
      <StatRow cols={4}>
        <Stat label="Saldo" value={money(m.commissionBalance)} hint="Comissão acumulada menos o já pago" />
        <Stat label="Pode pedir" value={money(available)} hint={pendingTotal > 0 ? `${money(pendingTotal)} já pedidos` : "Nada pedido em aberto"} />
        <Stat label="Gerada no período" value={money(m.commissionGenerated)} />
        <Stat label="Estornada no período" value={money(m.commissionReversed)} tone={m.commissionReversed > 0 ? "warn" : "neutral"} />
      </StatRow>

      <div className="au-split" data-even="true">
        <Section boxed title="Pedir pagamento" description="O dono recebe o pedido, paga por Pix e marca como pago. O valor sai do seu saldo quando ele marcar.">
          <div className="space-y-4">
            <div>
              <label htmlFor="payout-amount" className="text-[13.5px] font-semibold text-foreground">Valor</label>
              <div className="relative mt-2">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[14px] text-muted-foreground">R$</span>
                <input id="payout-amount" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(null); }} placeholder="0,00"
                  aria-invalid={(tried && !!check.error) || undefined} aria-describedby="payout-amount-hint"
                  className="au-input tabular-nums" style={{ paddingLeft: 44, fontSize: 16, ...(tried && check.error ? { borderColor: "var(--au-bad)" } : null) }} />
              </div>
              <p id="payout-amount-hint" className={tried && check.error ? "mt-1.5 text-[12.5px] font-medium text-destructive" : "mt-1.5 text-[12.5px] text-muted-foreground"}>
                {tried && check.error ? check.error : `Até ${money(available)}.`}
                {available > 0 && <button type="button" className="au-link ml-2" onClick={() => setAmount(available.toLocaleString("pt-BR", { minimumFractionDigits: 2 }))}>Pedir tudo</button>}
              </p>
            </div>
            <div>
              <label htmlFor="payout-note" className="text-[13.5px] font-semibold text-foreground">Recado para o dono <span className="font-normal text-muted-foreground">(opcional)</span></label>
              <div className="mt-2"><input id="payout-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Ex.: chave Pix de sempre" className="au-input" style={{ fontSize: 16 }} /></div>
            </div>
            {error && <p role="alert" className="text-[13px] font-medium text-destructive">{error}</p>}
            <AdminButton variant="primary" icon={Send} busy={busy} onClick={() => void request()} disabled={busy || available <= 0}>Enviar pedido</AdminButton>
          </div>
        </Section>

        <Section boxed title="Pedidos de pagamento">
          {payouts.isError ? <ErrorState title="Não foi possível carregar os pedidos." text={staffError(payouts.error)} onRetry={() => void payouts.refetch()} retrying={payouts.isFetching} />
            : payouts.isPending ? <SkeletonRows rows={3} label="Carregando os pedidos" />
              : (payouts.data ?? []).length === 0 ? <EmptyState icon={Wallet} title="Nenhum pedido ainda" text="Quando houver saldo, peça o pagamento ao lado." />
                : (
                  <ul className="m-0 p-0" style={{ listStyle: "none" }}>
                    {(payouts.data ?? []).map((p, i) => {
                      const st = PAYOUT_STATUS[p.status] ?? { label: p.status, tone: "neutral" as const };
                      return (
                        <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3" style={i > 0 ? { borderTop: "1px solid var(--au-line)" } : undefined}>
                          <span className="min-w-0">
                            <span className="block text-[14px] font-semibold tabular-nums text-foreground">{money(p.amount)}</span>
                            <span className="block text-[12.5px] text-muted-foreground">Pedido em {dayTime(p.createdAt)}{p.processedAt ? `, pago em ${dayTime(p.processedAt)}` : ""}</span>
                            {p.notes && <span className="block truncate text-[12.5px] text-muted-foreground">Recado: {p.notes}</span>}
                          </span>
                          <StatusBadge tone={TONE[st.tone] ?? "neutral"}>{st.label}</StatusBadge>
                        </li>
                      );
                    })}
                  </ul>
                )}
        </Section>
      </div>

      <Section boxed title="Movimentos no período" description="Cada comissão, estorno e pagamento, com o saldo depois de cada um.">
        {ledger.isError ? <ErrorState title="Não foi possível carregar os movimentos." text={staffError(ledger.error)} onRetry={() => void ledger.refetch()} retrying={ledger.isFetching} />
          : ledger.isPending ? <SkeletonRows rows={4} label="Carregando os movimentos" />
            : (ledger.data ?? []).length === 0 ? <EmptyState icon={History} title="Nenhum movimento no período" text="Troque o período no topo para ver outros dias." />
              : (
                <ul className="m-0 p-0" style={{ listStyle: "none" }}>
                  {(ledger.data ?? []).map((r, i) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 py-3" style={i > 0 ? { borderTop: "1px solid var(--au-line)" } : undefined}>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-medium text-foreground">{ledgerLabel(r.type)}</span>
                        <span className="block truncate text-[12.5px] text-muted-foreground">{dayTime(r.createdAt)}{r.description ? `, ${r.description}` : ""}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className={r.amount < 0 ? "block text-[14px] font-semibold tabular-nums text-destructive" : "block text-[14px] font-semibold tabular-nums text-success"}>{r.amount < 0 ? "−" : "+"}{money(Math.abs(r.amount))}</span>
                        <span className="block text-[12px] tabular-nums text-muted-foreground">saldo {money(r.balanceAfter)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
      </Section>
    </AdminPage>
  );
}
