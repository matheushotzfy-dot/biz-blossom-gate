import "./staffAdmin.css";
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Percent, Receipt } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import { useReason, type ReasonOptions } from "@/components/seller-ui/confirm";
import {
  AdminButton, DetailSheet, EmptyState, ErrorState, InfoList, Notice, SheetSection, SkeletonRows, StatusBadge, money, useAdminShell, useLastValue,
} from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { usePeople } from "@/features/admin-finance/usePeople";
import { parseAmount, parsePercent } from "@/features/admin-withdrawals/withdrawalsModel";
import { STAFF_COMMISSION_MAX } from "./staffPolicy";
import { FEE_BASE_SINCE, LEDGER_LABEL, freeBalance, ledgerKind, pctText, staffServerError, when, type CommissionRow } from "./staffModel";
import { useAssignments } from "./StaffAssignment";
import { commissionDetailKey, commissionsKey, freshCommissionBalance } from "./useCommissions";

const LEDGER_LIMIT = 500;
type Payout = Tables<"staff_commission_payouts">;
type Ledger = Tables<"staff_commissions_ledger">;
type Override = Tables<"staff_commission_overrides">;

function useDetail(staffId: string | null) {
  return useQuery({
    queryKey: commissionDetailKey(staffId ?? ""),
    enabled: !!staffId,
    queryFn: async () => {
      const id = staffId as string;
      const [l, o, p] = await Promise.all([
        supabase.from("staff_commissions_ledger").select("*").eq("staff_user_id", id).order("created_at", { ascending: false }).limit(LEDGER_LIMIT),
        supabase.from("staff_commission_overrides").select("*").eq("staff_user_id", id),
        supabase.from("staff_commission_payouts").select("*").eq("staff_user_id", id).order("created_at", { ascending: false }),
      ]);
      if (l.error) throw l.error; if (o.error) throw o.error; if (p.error) throw p.error;
      return { ledger: (l.data ?? []) as Ledger[], overrides: (o.data ?? []) as Override[], payouts: (p.data ?? []) as Payout[] };
    },
  });
}

const PAYOUT_STATUS: Record<string, { tone: "good" | "warn" | "bad" | "neutral"; label: string }> = {
  paid: { tone: "good", label: "Pago" }, pending: { tone: "warn", label: "Pedido" }, rejected: { tone: "neutral", label: "Recusado" },
};

/**
 * Ficha da comissão de uma conta. Os números vêm da lista (relida a cada mudança); antes de pagar, o saldo é lido
 * de novo para a tela dizer o valor certo. Toda escrita passa por função do servidor com senha recente e auditoria
 * (`admin_decide_commission_payout`, `admin_create_commission_payout`, `admin_set_commission_override`,
 * `admin_remove_commission_override`); o gatilho do banco também confere o saldo.
 */
export function CommissionSheet({ row, profiles, onClose }: { row: CommissionRow | null; profiles: Tables<"profiles">[]; onClose: () => void }) {
  const r = useLastValue(row);
  const shell = useAdminShell();
  const qc = useQueryClient();
  const detail = useDetail(row?.user_id ?? null);
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false);

  const assignments = useAssignments(r?.role === "manager");
  const portfolio = useMemo(() => (assignments.data?.rows ?? []).filter((a) => a.manager_user_id === r?.user_id), [assignments.data, r?.user_id]);
  const overrides = detail.data?.overrides ?? [];
  const { nameOf } = usePeople(profiles, useMemo(() => [...portfolio.map((a) => a.seller_user_id), ...overrides.map((o) => o.seller_user_id)], [portfolio, overrides]));

  if (!r) return null;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: commissionsKey });
    void qc.invalidateQueries({ queryKey: commissionDetailKey(r.user_id) });
  };
  const guarded = async (key: string, job: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(key);
    try { await job(); } finally { running.current = false; setBusy(null); }
  };

  const markPaid = async (p: Payout) => {
    if (running.current) return;
    running.current = true; setBusy(`check:${p.id}`);
    let fresh: Awaited<ReturnType<typeof freshCommissionBalance>> | null = null;
    try { fresh = await freshCommissionBalance(r.user_id); } catch (e) { toast.error(staffServerError(e, "Não foi possível conferir o saldo. Tente de novo.")); }
    finally { running.current = false; setBusy(null); }
    if (!fresh) return;
    if (Number(p.amount) > fresh.balance) {
      toast.error(`O saldo de ${r.name} agora é ${money(fresh.balance)}: não cobre este pedido de ${money(p.amount)}. Recuse o pedido ou espere novas comissões.`);
      refresh();
      return;
    }
    sensitive.confirm(`Marcar como pago ${money(p.amount)} para ${r.name}. O saldo cai de ${money(fresh.balance)} para ${money(fresh.balance - Number(p.amount))} e isso não dá para desfazer aqui.`, () => guarded(`paid:${p.id}`, async () => {
      // o servidor confere o saldo de novo, debita o extrato e audita (`commission_payout_paid`)
      const { error } = await supabase.rpc("admin_decide_commission_payout" as never, { _id: p.id, _outcome: "paid", _note: null } as never);
      if (error) { toast.error(staffServerError(error)); refresh(); return; }
      toast.success("Pagamento marcado como pago.");
      refresh();
    }));
  };

  const reject = async (p: Payout) => {
    if (running.current) return;
    const reason = await askReason({
      title: `Recusar o pedido de ${money(p.amount)}?`, description: `${r.name} vê o motivo e o valor volta a ficar livre para pedir.`,
      label: "Motivo", minLength: 5, maxLength: 200, confirmLabel: "Recusar pedido", tone: "danger",
    });
    if (!reason) return;
    sensitive.confirm(`Recusar o pedido de ${money(p.amount)} de ${r.name}.`, () => guarded(`rej:${p.id}`, async () => {
      // o servidor junta o motivo à observação do gerente e audita (`commission_payout_rejected`)
      const { error } = await supabase.rpc("admin_decide_commission_payout" as never, { _id: p.id, _outcome: "rejected", _note: reason } as never);
      if (error) { toast.error(staffServerError(error)); refresh(); return; }
      toast.success("Pedido recusado.");
      refresh();
    }));
  };

  const removeOverride = async (o: Override) => {
    if (running.current) return;
    const reason = await askReason({
      title: `Tirar a exceção de ${nameOf(o.seller_user_id)}?`, description: `As próximas vendas desse seller voltam a pagar ${pctText(r.pct)} da taxa.`,
      label: "Motivo (fica na auditoria)", minLength: 5, maxLength: 500, confirmLabel: "Tirar exceção", tone: "danger",
    });
    if (!reason) return;
    sensitive.confirm(`Tirar a exceção de ${nameOf(o.seller_user_id)} na comissão de ${r.name}.`, () => guarded(`ov:${o.id}`, async () => {
      const { error } = await supabase.rpc("admin_remove_commission_override" as never, { _id: o.id, _reason: reason } as never);
      if (error) { toast.error(staffServerError(error)); refresh(); return; }
      toast.success("Exceção removida.");
      refresh();
    }));
  };

  const pending = (detail.data?.payouts ?? []).filter((p) => p.status === "pending");
  const history = (detail.data?.payouts ?? []).filter((p) => p.status !== "pending");
  const ledger = detail.data?.ledger ?? [];
  const free = freeBalance(r.balance, r.pendingAmount);
  const isManager = r.role === "manager";

  return (
    <>
      <DetailSheet open={!!row} onClose={onClose} wide title={r.name} subtitle={r.email || (isManager ? "Gerente" : "Funcionário")}
        badge={r.pendingCount > 0 ? { tone: "warn", label: r.pendingCount === 1 ? "Pediu pagamento" : `${r.pendingCount} pedidos de pagamento` } : null}
        footer={<AdminButton variant="primary" icon={Banknote} disabled={!!busy || free <= 0} onClick={() => setRegistering(true)}>Registrar pagamento</AdminButton>}>
        <div className="au-sheet-hero">
          <div><p>A pagar</p><b>{money(r.balance)}</b></div>
          <p>{r.pendingAmount > 0 ? `${money(r.pendingAmount)} em pedidos; ${money(Math.max(free, 0))} livres` : r.lastPaidAt ? `Último pagamento em ${when(r.lastPaidAt)}` : "Nunca pago"}</p>
        </div>
        {!isManager && <div style={{ paddingTop: 16 }}><Notice tone="info">Funcionário não ganha comissão. Esta conta aparece só para acertar o que ficou de antes.</Notice></div>}
        <SheetSection title="Resumo">
          <InfoList items={[
            { label: "Gerado", value: money(r.accrued) },
            { label: "Estornos", value: r.clawbacks > 0 ? `-${money(r.clawbacks)}` : money(0), tone: r.clawbacks > 0 ? "bad" : undefined },
            { label: "Ajustes", value: money(r.adjustments), hidden: r.adjustments === 0 },
            { label: "Pago", value: money(r.paid) },
            { label: "Comissão", value: `${pctText(r.pct)} da taxa de cada venda`, hidden: !isManager },
          ]} />
          {isManager && shell.navigate && <p className="ae-hint" style={{ marginTop: 8 }}>A porcentagem muda na ficha do gerente. <button type="button" className="au-link" onClick={() => shell.navigate?.("managers")}>Abrir Gerentes</button></p>}
        </SheetSection>

        {detail.isPending ? <SheetSection><SkeletonRows rows={4} label="Carregando pagamentos e extrato" /></SheetSection>
          : detail.isError ? <SheetSection><ErrorState title="Não foi possível carregar pagamentos e extrato desta conta." text={staffServerError(detail.error, "Tente de novo em instantes.")} onRetry={() => void detail.refetch()} retrying={detail.isFetching} /></SheetSection>
            : <>
              <SheetSection title="Pedidos de pagamento" description={pending.length ? "O gerente pediu pelo painel da equipe. Pague por fora e marque aqui." : undefined}>
                {pending.length === 0 ? <p className="ae-hint">Nenhum pedido esperando.</p> : (
                  <ul className="ae-list" aria-label="Pedidos de pagamento">
                    {pending.map((p) => (
                      <li key={p.id} data-wrap="true">
                        <div className="ae-list-main"><b>{money(p.amount)}{p.method ? `, ${p.method}` : ""}</b><span>{when(p.created_at)}{p.notes ? `. ${p.notes}` : ""}</span></div>
                        <div className="ae-list-side">
                          <AdminButton size="sm" variant="quiet" disabled={!!busy} busy={busy === `rej:${p.id}`} onClick={() => void reject(p)}>Recusar</AdminButton>
                          <AdminButton size="sm" disabled={!!busy} busy={busy === `check:${p.id}` || busy === `paid:${p.id}`} onClick={() => void markPaid(p)}>Marcar pago</AdminButton>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </SheetSection>

              <SheetSection title="Extrato" description={ledger.length >= LEDGER_LIMIT ? `As ${LEDGER_LIMIT} movimentações mais recentes. Os totais acima contam todo o histórico.` : undefined}>
                {ledger.length === 0 ? <EmptyState icon={Receipt} title="Sem movimentações" text="Comissões, estornos e pagamentos aparecem aqui." /> : (
                  <ul className="ae-list" aria-label="Extrato da comissão">
                    {ledger.map((e) => {
                      const k = ledgerKind(e.type);
                      const amt = Number(e.amount);
                      const old = e.created_at < new Date(FEE_BASE_SINCE).toISOString();
                      const sub = k === "payout" ? (e.description && e.description !== "Pagamento de comissão" ? e.description : "") : k === "adjustment" ? (e.description || "Ajuste manual")
                        : old ? `Lançamento de antes de 14/12/2026: base ${money(e.base_amount)}, ${pctText(Number(e.pct))}` : `Taxa da venda ${money(e.base_amount)}, ${pctText(Number(e.pct))}`;
                      return (
                        <li key={e.id}>
                          <div className="ae-list-main"><b>{LEDGER_LABEL[k]}</b><span>{when(e.created_at)}{sub ? `. ${sub}` : ""}</span></div>
                          <span className="ae-list-amount" data-tone={amt > 0 ? "good" : amt < 0 && k !== "payout" ? "bad" : undefined}>{money(amt)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </SheetSection>

              {history.length > 0 && (
                <SheetSection title="Pagamentos">
                  <ul className="ae-list" aria-label="Pagamentos feitos e recusados">
                    {history.map((p) => {
                      const st = PAYOUT_STATUS[p.status] ?? { tone: "neutral" as const, label: p.status };
                      return (
                        <li key={p.id}>
                          <div className="ae-list-main"><b>{money(p.amount)}{p.method ? `, ${p.method}` : ""}</b><span>{when(p.processed_at ?? p.created_at)}{p.notes ? `. ${p.notes}` : ""}</span></div>
                          <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                        </li>
                      );
                    })}
                  </ul>
                </SheetSection>
              )}

              {isManager && (
                <SheetSection title="Exceções por seller" description="Uma porcentagem diferente para um seller da carteira. Vale para as próximas vendas.">
                  <OverrideForm staffId={r.user_id} portfolio={portfolio.map((a) => a.seller_user_id)} taken={overrides.map((o) => o.seller_user_id)} nameOf={nameOf}
                    loading={assignments.isPending} failed={assignments.isError} busy={!!busy} onDone={refresh}
                    askReason={askReason} confirmPassword={sensitive.confirm} staffName={r.name} />
                  {overrides.length > 0 && (
                    <ul className="ae-list" aria-label="Exceções por seller" style={{ marginTop: 8 }}>
                      {overrides.map((o) => (
                        <li key={o.id}>
                          <div className="ae-list-main"><b>{nameOf(o.seller_user_id)}</b><span>{pctText(Number(o.pct))} da taxa{portfolio.some((a) => a.seller_user_id === o.seller_user_id) ? "" : ". Fora da carteira: não vale"}</span></div>
                          <AdminButton size="sm" variant="quiet" disabled={!!busy} busy={busy === `ov:${o.id}`} onClick={() => void removeOverride(o)} aria-label={`Tirar a exceção de ${nameOf(o.seller_user_id)}`}>Tirar</AdminButton>
                        </li>
                      ))}
                    </ul>
                  )}
                </SheetSection>
              )}
            </>}
      </DetailSheet>
      <RegisterPayoutDialog open={registering} row={r} onClose={() => setRegistering(false)} onDone={refresh} />
      {sensitive.dialog}{reasonDialog}
    </>
  );
}

function OverrideForm({ staffId, portfolio, taken, nameOf, loading, failed, busy, onDone, askReason, confirmPassword, staffName }: {
  staffId: string; portfolio: string[]; taken: string[]; nameOf: (id: string) => string; loading: boolean; failed: boolean; busy: boolean; onDone: () => void;
  askReason: (o: ReasonOptions) => Promise<string | null>; confirmPassword: (description: string, action: () => Promise<void>) => void; staffName: string;
}) {
  const [seller, setSeller] = useState("");
  const [pct, setPct] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const options = portfolio.filter((id) => !taken.includes(id));
  if (loading) return <p className="ae-hint">Carregando a carteira…</p>;
  if (failed) return <p className="ae-error" role="alert">Não foi possível carregar a carteira deste gerente.</p>;
  if (portfolio.length === 0) return <p className="ae-hint">A carteira está vazia: exceção só vale para seller da carteira.</p>;

  const add = async () => {
    if (saving) return;
    const v = parsePercent(pct);
    if (!seller) { setError("Escolha o seller."); return; }
    if (v === null || v > STAFF_COMMISSION_MAX) { setError(`Informe de 0 a ${STAFF_COMMISSION_MAX}%, com até 2 casas.`); return; }
    setError(null);
    const who = nameOf(seller);
    const reason = await askReason({
      title: `Comissão de ${pctText(v)} para as vendas de ${who}?`, description: `Vale para as próximas vendas desse seller na carteira de ${staffName}.`,
      label: "Motivo (fica na auditoria)", minLength: 5, maxLength: 500, confirmLabel: "Continuar", tone: "default",
    });
    if (!reason) return;
    confirmPassword(`Dar ${pctText(v)} de comissão a ${staffName} nas vendas de ${who}.`, async () => {
      setSaving(true);
      const { error: e } = await supabase.rpc("admin_set_commission_override" as never, { _staff: staffId, _seller: seller, _pct: v, _reason: reason } as never);
      setSaving(false);
      if (e) { setError(staffServerError(e)); return; }
      toast.success("Exceção adicionada.");
      setSeller(""); setPct("");
      onDone();
    });
  };

  return (
    <div className="ae-stack">
      <div className="ae-grid" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) auto", alignItems: "end" }}>
        <div className="ae-field">
          <span className="ae-label">Seller</span>
          <Select value={seller} onValueChange={setSeller}>
            <SelectTrigger aria-label="Seller da exceção" className="au-select" style={{ width: "100%" }}><SelectValue placeholder={options.length ? "Escolher seller da carteira" : "Todos já têm exceção"} /></SelectTrigger>
            <SelectContent collisionPadding={16}>{options.map((id) => <SelectItem key={id} value={id}>{nameOf(id)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="ae-field">
          <label htmlFor={`ov-pct-${staffId}`}>Comissão</label>
          <div className="ae-affix" data-side="end"><input id={`ov-pct-${staffId}`} className="au-input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="0" /><span aria-hidden>%</span></div>
        </div>
        <AdminButton icon={Percent} busy={saving} disabled={busy || options.length === 0} onClick={() => void add()}>Adicionar</AdminButton>
      </div>
      {error && <p className="ae-error" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Registrar um pagamento feito por fora: cria o pagamento e já o marca como pago (o débito no extrato nasce na
 * troca para "pago", gatilho `apply_commission_payout`). Uma senha só. O valor é conferido com o saldo lido agora.
 */
export function RegisterPayoutDialog({ open, row, onClose, onDone }: { open: boolean; row: CommissionRow; onClose: () => void; onDone: () => void }) {
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("Pix");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) { setWasOpen(open); if (open) { setAmount(""); setMethod("Pix"); setNotes(""); setError(null); setBusy(false); } }

  const submit = async () => {
    if (running.current) return;
    const v = parseAmount(amount);
    if (v === null || v <= 0) { setError("Informe o valor em reais maior que zero, com até 2 casas (por exemplo 150,00)."); return; }
    running.current = true; setBusy(true); setError(null);
    let fresh;
    try { fresh = await freshCommissionBalance(row.user_id); } catch (e) { setError(staffServerError(e, "Não foi possível conferir o saldo. Tente de novo.")); running.current = false; setBusy(false); return; }
    running.current = false; setBusy(false);
    if (v > fresh.free) {
      setError(fresh.pending > 0 ? `Só ${money(Math.max(fresh.free, 0))} estão livres: ${money(fresh.pending)} já estão em pedidos pendentes. Pague o pedido pela lista.` : `O valor passa do saldo a pagar (${money(fresh.balance)}).`);
      return;
    }
    sensitive.confirm(`Registrar ${money(v)} pagos a ${row.name} por ${method.trim() || "Pix"}. O saldo cai de ${money(fresh.balance)} para ${money(fresh.balance - v)} e isso não dá para desfazer aqui.`, async () => {
      if (running.current) return;
      running.current = true; setBusy(true);
      try {
        // cria o pagamento e já o marca como pago, as duas pelo servidor (saldo conferido e auditoria em cada uma)
        const ins = await supabase.rpc("admin_create_commission_payout" as never, { _staff: row.user_id, _amount: v, _method: method.trim() || "Pix", _notes: notes.trim() || null } as never);
        const id = (ins.data as { id?: string } | null)?.id;
        if (ins.error || !id) { setError(staffServerError(ins.error)); return; }
        const upd = await supabase.rpc("admin_decide_commission_payout" as never, { _id: id, _outcome: "paid", _note: null } as never);
        onDone();
        if (upd.error) { setError(`O pagamento ficou registrado como pedido, mas não foi marcado como pago: ${staffServerError(upd.error)} Marque pela lista de pedidos.`); return; }
        toast.success(`${money(v)} registrados como pagos.`);
        onClose();
      } finally { running.current = false; setBusy(false); }
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
        <DialogContent className={dialogBox("md")}>
          <DialogHead icon={<Banknote className="h-5 w-5" />} title="Registrar pagamento" subtitle={`Pagamento feito por fora para ${row.name}. Saldo a pagar: ${money(row.balance)}.`} />
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <DialogBody>
              <div className="ae-stack">
                <div className="ae-grid" data-cols="2">
                  <div className="ae-field">
                    <label htmlFor="payout-amount">Valor (R$)</label>
                    <div className="ae-affix" data-side="start"><input id="payout-amount" className="au-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" /><span aria-hidden>R$</span></div>
                  </div>
                  <div className="ae-field">
                    <label htmlFor="payout-method">Como pagou</label>
                    <input id="payout-method" className="au-input" value={method} maxLength={40} onChange={(e) => setMethod(e.target.value)} />
                  </div>
                </div>
                <div className="ae-field">
                  <label htmlFor="payout-notes">Observação</label>
                  <input id="payout-notes" className="au-input" value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} placeholder="Código do Pix, comprovante" />
                  <p className="ae-hint">O gerente vê o pagamento e a observação no painel dele.</p>
                </div>
              </div>
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              <AdminButton disabled={busy} onClick={onClose}>Cancelar</AdminButton>
              <AdminButton type="submit" variant="primary" busy={busy}>Registrar pagamento</AdminButton>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {sensitive.dialog}
    </>
  );
}
