import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorBlock } from "@/features/admin-antifraud/BlacklistPanel";
import { brl } from "@/features/admin-finance/types";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { whenLabel } from "@/features/admin-settings/settingsModel";
import { PremiumPanel } from "@/pages/admin/tabs/AdminPremium";
import { RESERVE_KEY, useAdminReserve } from "./reserveApi";
import { ReserveDialog, type ReserveDialogState } from "./ReserveDialog";
import { RESERVE_METHODS, describeReserveHistory, holdLabel, resolve, ruleSummary, type ReserveRule, type ReserveSeller } from "./reserveModel";

/** A regra em quatro linhas: geral e cada forma de pagamento (com "segue a geral" quando não tem a própria). */
export function RuleTable({ rule }: { rule: ReserveRule }) {
  return (
    <dl className="divide-y divide-border/50 rounded-[16px] bg-muted/40 px-4">
      <div className="flex items-center justify-between gap-4 py-3">
        <dt className="text-[14px] font-semibold text-foreground">Regra geral</dt>
        <dd className="text-[14px] font-semibold tabular-nums text-foreground">{holdLabel(rule.general_pct, rule.general_days)}</dd>
      </div>
      {RESERVE_METHODS.map((m) => {
        const r = resolve(rule, m.id);
        return (
          <div key={m.id} className="flex items-center justify-between gap-4 py-3">
            <dt className="text-[14px] text-foreground">{m.label}</dt>
            <dd className="text-right text-[14px] tabular-nums">
              {r.own ? <span className="font-semibold text-foreground">{holdLabel(r.pct, r.days)}</span> : <span className="text-muted-foreground">Segue a geral</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Painel de Configurações: retenção de saldo da plataforma, regras próprias por seller e as últimas mudanças. */
export function ReservePanel() {
  const qc = useQueryClient();
  const q = useAdminReserve();
  const [edit, setEdit] = useState<ReserveDialogState | null>(null);
  const [remove, setRemove] = useState<ReserveSeller | null>(null);
  const [lastRemove, setLastRemove] = useState<ReserveSeller | null>(null);
  const d = q.data;

  return (
    <PremiumPanel title="Retenção de saldo" icon={ShieldCheck}>
      <p className="mb-5 max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
        Uma parte de cada venda fica retida por alguns dias antes de cair no saldo do seller, como reserva para reembolsos e disputas. A mudança vale só para as vendas feitas depois dela.
      </p>

      {!d ? (
        q.isError ? <ErrorBlock title="Não foi possível carregar a retenção de saldo." error={q.error} onRetry={() => void q.refetch()} />
          : <p className="flex items-center gap-2 py-6 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando a regra…</p>
      ) : (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-semibold text-foreground">Regra da plataforma</h3>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">{d.global.updated_at ? `Alterada ${whenLabel(d.global.updated_at)}.` : "Ainda não alterada."}</p>
                </div>
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setEdit({ target: "global", seller: null, rule: d.global })}><Pencil className="h-3.5 w-3.5" /> Alterar regra</Button>
              </div>
              <RuleTable rule={d.global} />
              <p className="mt-3 text-[12.5px] leading-snug text-muted-foreground">
                {d.heldCount === 0 ? "Nenhum valor retido por esta regra agora." : `${brl(d.heldTotal)} retidos agora, em ${d.heldCount} ${d.heldCount === 1 ? "venda" : "vendas"}.`}
                {d.keptCount > 0 && ` ${d.keptCount} ${d.keptCount === 1 ? "conta ficou" : "contas ficaram"} com a regra anterior, da última mudança feita só para contas novas.`}
              </p>
            </div>

            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-semibold text-foreground">Regras próprias</h3>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    {d.sellers.length === 0 ? "Nenhum seller com regra definida pela equipe." : `${d.sellers.length} ${d.sellers.length === 1 ? "seller tem" : "sellers têm"} regra própria.`}
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setEdit({ target: "seller", seller: null, rule: d.global })}><Plus className="h-3.5 w-3.5" /> Adicionar regra própria</Button>
              </div>
              {d.sellers.length > 0 && (
                <ul className="divide-y divide-border/50">
                  {d.sellers.map((s) => (
                    <li key={s.user_id} className="flex items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-medium text-foreground">{s.name}</p>
                        <p className="truncate text-[12.5px] text-muted-foreground">{ruleSummary(s)}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" title="Alterar regra" aria-label={`Alterar regra de ${s.name}`} onClick={() => setEdit({ target: "seller", seller: { user_id: s.user_id, name: s.name, email: s.email }, rule: s, own: true })}><Pencil className="h-4 w-4" /></Button>
                        <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-destructive hover:text-destructive" title="Remover regra própria" aria-label={`Remover regra de ${s.name}`} onClick={() => { setLastRemove(s); setRemove(s); }}><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {d.history.length > 0 && (
            <div className="mt-6 border-t border-border/50 pt-5">
              <h3 className="mb-2 text-[13px] font-semibold text-foreground">Últimas mudanças</h3>
              <ol className="divide-y divide-border/50">
                {d.history.slice(0, 6).map((h) => {
                  const l = describeReserveHistory(h);
                  return (
                    <li key={h.id} className="py-3 first:pt-1 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                        <p className="text-[14px] font-semibold text-foreground">{l.title}</p>
                        <p className="text-[12.5px] text-muted-foreground">{whenLabel(h.created_at)}{h.admin ? `, por ${h.admin}` : ""}</p>
                      </div>
                      {l.detail && <p className="mt-0.5 text-[13px] text-foreground/85">{l.detail}</p>}
                      {l.reason && <p className="mt-0.5 break-words text-[13px] text-muted-foreground">Motivo: {l.reason}</p>}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          <ReserveDialog state={edit} onClose={() => setEdit(null)} keptCount={d.keptCount} />
          <RemoveReserveDialog seller={remove} last={lastRemove} onClose={() => setRemove(null)} globalRule={d.global} onDone={() => void qc.invalidateQueries({ queryKey: RESERVE_KEY })} />
        </>
      )}
    </PremiumPanel>
  );
}

/** Tira a regra própria de um seller (também usado na ficha do seller). */
export function RemoveReserveDialog({ seller, last, onClose, globalRule, onDone }: { seller: { user_id: string; name: string } | null; last: { user_id: string; name: string } | null; onClose: () => void; globalRule: ReserveRule; onDone?: () => void }) {
  const who = (seller ?? last)?.name ?? "este seller";
  return (
    <ReasonDialog open={!!seller} onClose={onClose} icon={<Trash2 className="h-5 w-5" />} title="Remover a regra própria?" subtitle={who}
      confirmLabel="Remover regra" danger reason="required" presets={["Voltar ao padrão", "Regra não é mais necessária"]}
      confirmText={`Remover a regra própria de retenção de ${who}: ele volta para a regra da plataforma (${ruleSummary(globalRule)}).`}
      onSubmit={async (reason) => {
        await callRpc("admin_clear_reserve", { _user_id: (seller ?? last)!.user_id, _reason: reason });
        toast.success("Regra própria removida. O seller foi avisado.");
        onDone?.();
      }}>
      <p className="text-[14px] leading-relaxed text-foreground/90">
        {who} volta a seguir a regra da plataforma ({ruleSummary(globalRule)}) nas próximas vendas e é avisado. O que já está retido mantém a data que tinha.
      </p>
    </ReasonDialog>
  );
}
