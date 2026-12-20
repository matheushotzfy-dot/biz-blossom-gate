import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Copy, Layers, PauseCircle, PlayCircle, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, count, money, useLastValue,
  type InfoItem, type RowMenuItem,
} from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { HistoryLog, SheetList, SheetRow } from "@/features/admin-crescimento/parts";
import { dayOf, kitTone, niceError, plural } from "@/features/admin-crescimento/shared";
import {
  CANCEL_PRESETS, HOLD_PRESETS, cycleStatus, cyclesLabel, historyLabel, intervalLabel, methodLabel, nextChargeLabel, parsePlanDetail, parseSubDetail, planState,
  subActionCopy, subStatus, type HistoryRow, type PlanDetail, type PlanItem, type SubAction, type SubDetail, type SubItem,
} from "./subscriptionsModel";

const logOf = (rows: HistoryRow[]) => rows.map((h) => ({ id: h.id, title: historyLabel(h.action), created_at: h.created_at, admin_name: h.admin_name, reason: h.reason }));

/* ───────── ação: cancelar assinatura, pausar ou liberar plano ───────── */

interface ActionTarget { action: SubAction; id: string; subject: string; context: string }

function SubActionDialog({ target, onClose }: { target: ActionTarget | null; onClose: () => void }) {
  const qc = useQueryClient();
  const t = useLastValue(target);
  const copy = t ? subActionCopy(t.action) : null;
  const Icon = t?.action === "cancel" ? Ban : t?.action === "hold" ? PauseCircle : PlayCircle;
  return (
    <ReasonDialog open={!!target} onClose={onClose} icon={<Icon className="h-5 w-5" />}
      title={copy ? `${copy.label}?` : ""} subtitle={t ? `${t.subject}, ${t.context}` : undefined}
      confirmLabel={copy?.label ?? ""} danger={!!copy?.danger} reason="required"
      presets={t?.action === "cancel" ? CANCEL_PRESETS : t?.action === "hold" ? HOLD_PRESETS : []}
      confirmText={copy && t ? `${copy.label}: ${t.subject}, ${t.context}. ${copy.effect}` : ""}
      onSubmit={async (reason) => {
        if (!t || !copy) return;
        const { error } = t.action === "cancel"
          ? await supabase.rpc("admin_cancel_subscription" as never, { _id: t.id, _reason: reason } as never)
          : await supabase.rpc("admin_set_plan_hold" as never, { _plan_id: t.id, _hold: t.action === "hold", _reason: reason } as never);
        if (error) throw error;
        toast.success(copy.done);
        void qc.invalidateQueries({ queryKey: ["admin-subscriptions"] });
        void qc.invalidateQueries({ queryKey: ["admin-subscription-plans"] });
        void qc.invalidateQueries({ queryKey: ["admin-subscription-detail"] });
        void qc.invalidateQueries({ queryKey: ["admin-subscription-plan-detail"] });
      }}>
      {copy && <p className="cr-effect">{copy.effect}</p>}
    </ReasonDialog>
  );
}

/* ───────── ficha da assinatura ───────── */

export function SubscriptionSheet({ id, seed, onClose, onOpenPlan }: { id: string | null; seed: SubItem | null; onClose: () => void; onOpenPlan: (planId: string) => void }) {
  const openId = useLastValue(id);
  const lastSeed = useLastValue(seed);
  const [action, setAction] = useState<ActionTarget | null>(null);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["admin-subscription-detail", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_subscription_detail" as never, { _id: openId } as never);
      if (error) throw error;
      return parseSubDetail(data);
    },
  });
  if (!openId) return null;
  const d = q.data && q.data.subscription.id === openId ? q.data : null;
  const head = lastSeed && lastSeed.id === openId ? lastSeed : null;
  const status = d?.subscription.status ?? head?.status ?? "";
  const st = status ? subStatus(status) : null;
  const who = d ? d.subscription.subscriber_name ?? d.subscription.subscriber_email : head ? head.subscriber_name ?? head.subscriber_email : "Assinatura";
  const planLine = d ? `${d.plan.name}, ${money(d.plan.price)} ${intervalLabel(d.plan.interval, d.plan.interval_count)}` : head ? `${head.plan_name}, ${money(head.plan_price)} ${intervalLabel(head.plan_interval, head.plan_interval_count)}` : "Carregando";

  const menu: RowMenuItem[] = d ? [
    { label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => setSellerOf(d.seller.user_id) },
    { label: "Copiar código da assinatura", icon: Copy, onSelect: () => { void copyText(openId, "Código copiado"); } },
    ...(d.subscription.status !== "canceled" ? [{ label: "Cancelar assinatura", icon: Ban, danger: true, separatorBefore: true,
      onSelect: () => setAction({ action: "cancel", id: openId, subject: who, context: `no plano ${d.plan.name}` }) }] : []),
  ] : [];

  return (
    <>
      <DetailSheet open={!!id} onClose={onClose} wide title={who} subtitle={planLine} badge={st ? { tone: kitTone(st.tone), label: st.label } : null}
        menu={menu.length ? <RowMenu items={menu} label="Mais ações da assinatura" /> : null}
        footer={d ? <AdminButton icon={Layers} onClick={() => onOpenPlan(d.plan.id)}>Abrir o plano</AdminButton> : undefined}>
        {q.isError && !d ? (
          <div className="cr-gap"><ErrorState title="Não foi possível abrir esta assinatura." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cr-gap"><SkeletonRows rows={6} label="Carregando a assinatura" /></div>
        ) : <SubDetailView d={d} onSeller={() => setSellerOf(d.seller.user_id)} />}
      </DetailSheet>
      <SubActionDialog target={action} onClose={() => setAction(null)} />
      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
    </>
  );
}

function SubDetailView({ d, onSeller }: { d: SubDetail; onSeller: () => void }) {
  const s = d.subscription, x = d.stats;
  const canceled = s.status === "canceled";
  const notices: JSX.Element[] = [];
  if (d.plan.hold_at && !canceled) notices.push(<Notice key="held" tone="bad" details={d.plan.hold_reason ? <>Motivo: {d.plan.hold_reason}</> : undefined}>O plano está pausado pela equipe desde {fmtDateTime(d.plan.hold_at)}.</Notice>);
  if (s.cancel_at_period_end && !canceled) notices.push(<Notice key="end" tone="warn">Cancelamento agendado: termina {s.current_period_end ? `em ${dayOf(s.current_period_end)}` : "no fim do período"} e não renova.</Notice>);

  const totals: InfoItem[] = [
    { label: "Progresso", value: cyclesLabel(s.completed_cycles, s.max_cycles), hidden: !s.max_cycles },
    { label: "Por mês, estimado", value: money(x.monthly) },
    { label: "Atrasadas", value: count(x.overdue), tone: x.overdue > 0 ? "warn" : undefined },
    { label: "Falharam", value: count(x.failed), tone: x.failed > 0 ? "bad" : undefined },
  ];
  const info: InfoItem[] = [
    { label: "Assinante", value: s.subscriber_name ? `${s.subscriber_name}${s.has_account ? "" : ", sem conta no site"}` : s.has_account ? "Sem nome informado" : "Sem conta no site" },
    { label: "E-mail", value: s.subscriber_email, copy: s.subscriber_email },
    { label: "Pagamento", value: methodLabel(s.billing_method) },
    { label: "Próxima cobrança", value: nextChargeLabel({ status: s.status, next_charge_at: s.next_charge_at, cancel_at_period_end: s.cancel_at_period_end, current_period_end: s.current_period_end }) },
    { label: "Período atual", value: s.current_period_start && s.current_period_end ? `${dayOf(s.current_period_start)} a ${dayOf(s.current_period_end)}` : "—" },
    { label: "Fim do teste", value: s.trial_end ? dayOf(s.trial_end) : "Sem período de teste" },
    { label: "Assinou em", value: fmtDateTime(s.created_at) },
    { label: "Cancelada em", value: fmtDateTime(s.canceled_at), hidden: !s.canceled_at },
    { label: "Plano", value: `${d.plan.name}${d.plan.product_name ? `, produto ${d.plan.product_name}` : ""}` },
  ];
  const seller: InfoItem[] = [
    { label: "Seller", value: d.seller.name },
    { label: "E-mail", value: d.seller.email, copy: d.seller.email, hidden: !d.seller.email },
  ];

  return (
    <>
      <div className="au-sheet-hero">
        <div><p>Recebido</p><b>{money(x.paid_amount)}</b></div>
        <p>{plural(x.paid, "cobrança paga", "cobranças pagas")}</p>
      </div>
      {notices.length > 0 && <div className="cr-stack cr-gap">{notices}</div>}

      <SheetSection title="Cobranças" description={x.cycles > 36 ? "As 36 mais recentes." : undefined}>
        <InfoList items={totals} />
        {d.cycles.length === 0 ? <p className="cr-meta">Nenhuma cobrança gerada para esta assinatura.</p> : (
          <SheetList label="Cobranças da assinatura">
            {d.cycles.map((c) => {
              const cs = cycleStatus(c.status);
              return (
                <SheetRow key={c.id} title={`Cobrança ${count(c.cycle_number)}`}
                  sub={`Vence em ${dayOf(c.due_at)}${c.paid_at ? `, paga em ${dayOf(c.paid_at)}` : ""}${c.attempt_count > 0 ? `, ${plural(c.attempt_count, "tentativa", "tentativas")}` : ""}`}
                  side={<><StatusBadge tone={kitTone(cs.tone)}>{cs.label}</StatusBadge><span>{money(c.amount)}</span></>} />
              );
            })}
          </SheetList>
        )}
      </SheetSection>

      <SheetSection title="Assinatura"><InfoList items={info} /></SheetSection>
      <SheetSection title="Seller">
        <InfoList items={seller} />
        <div className="cr-shortcuts"><AdminButton size="sm" icon={UserRound} onClick={onSeller}>Abrir a ficha do seller</AdminButton></div>
      </SheetSection>
      <SheetSection title="Histórico da equipe"><HistoryLog items={logOf(d.history)} empty="Nenhuma ação da equipe registrada nesta assinatura." /></SheetSection>
    </>
  );
}

/* ───────── ficha do plano ───────── */

export function PlanSheet({ id, seed, onClose, onOpenSub }: { id: string | null; seed: PlanItem | null; onClose: () => void; onOpenSub: (subId: string) => void }) {
  const openId = useLastValue(id);
  const lastSeed = useLastValue(seed);
  const [action, setAction] = useState<ActionTarget | null>(null);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["admin-subscription-plan-detail", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_subscription_plan_detail" as never, { _id: openId } as never);
      if (error) throw error;
      return parsePlanDetail(data);
    },
  });
  if (!openId) return null;
  const d = q.data && q.data.plan.id === openId ? q.data : null;
  const head = lastSeed && lastSeed.id === openId ? lastSeed : null;
  const st = d ? planState({ is_active: d.plan.is_active, hold_at: d.plan.hold_at }) : head ? planState(head) : null;
  const name = d?.plan.name ?? head?.name ?? "Plano";
  const sellerName = d?.seller.name ?? head?.seller_name ?? "";
  const held = !!d?.plan.hold_at;

  const menu: RowMenuItem[] = d ? [
    { label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => setSellerOf(d.seller.user_id) },
    { label: "Copiar código do plano", icon: Copy, onSelect: () => { void copyText(openId, "Código copiado"); } },
  ] : [];
  const act = (a: SubAction) => setAction({ action: a, id: openId, subject: name, context: `de ${sellerName}` });

  return (
    <>
      <DetailSheet open={!!id} onClose={onClose} wide title={name}
        subtitle={d ? `${money(d.plan.price)} ${intervalLabel(d.plan.interval, d.plan.interval_count)}, ${d.seller.name}` : head ? `${money(head.price)} ${intervalLabel(head.interval, head.interval_count)}, ${head.seller_name}` : "Carregando"}
        badge={st ? { tone: kitTone(st.tone), label: st.label } : null}
        menu={menu.length ? <RowMenu items={menu} label="Mais ações do plano" /> : null}
        footer={d ? (held
          ? <AdminButton variant="primary" icon={PlayCircle} onClick={() => act("release")}>Liberar plano</AdminButton>
          : <AdminButton variant="danger" icon={PauseCircle} onClick={() => act("hold")}>Pausar plano</AdminButton>) : undefined}>
        {q.isError && !d ? (
          <div className="cr-gap"><ErrorState title="Não foi possível abrir este plano." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cr-gap"><SkeletonRows rows={6} label="Carregando o plano" /></div>
        ) : <PlanDetailView d={d} onOpenSub={onOpenSub} onSeller={() => setSellerOf(d.seller.user_id)} />}
      </DetailSheet>
      <SubActionDialog target={action} onClose={() => setAction(null)} />
      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
    </>
  );
}

function PlanDetailView({ d, onOpenSub, onSeller }: { d: PlanDetail; onOpenSub: (id: string) => void; onSeller: () => void }) {
  const x = d.stats;
  const totals: InfoItem[] = [
    { label: "Assinantes", value: `${count(x.subs)}${x.canceled > 0 ? `, ${plural(x.canceled, "cancelada", "canceladas")}` : ""}` },
    { label: "Ativas", value: `${count(x.active)}${x.trial > 0 ? `, mais ${count(x.trial)} em teste` : ""}` },
    { label: "Atrasadas", value: count(x.late), tone: x.late > 0 ? "warn" : undefined },
    { label: "Total pago", value: money(x.paid_amount) },
  ];
  const info: InfoItem[] = [
    { label: "Valor", value: `${money(d.plan.price)} ${intervalLabel(d.plan.interval, d.plan.interval_count)}` },
    { label: "Teste grátis", value: d.plan.trial_days > 0 ? plural(d.plan.trial_days, "dia", "dias") : "Sem teste" },
    { label: "Produto", value: d.product ? `${d.product.name}${d.product.deleted ? " (apagado)" : ""}` : "Sem produto ligado" },
    { label: "Criado em", value: fmtDateTime(d.plan.created_at) },
    { label: "Descrição", value: d.plan.description ?? "Sem descrição" },
    { label: "Seller", value: d.seller.name },
    { label: "E-mail do seller", value: d.seller.email, copy: d.seller.email, hidden: !d.seller.email },
  ];
  return (
    <>
      <div className="au-sheet-hero">
        <div><p>Receita estimada por mês</p><b>{money(x.monthly)}</b></div>
        <p>Pelo preço do plano, só assinaturas ativas</p>
      </div>
      {d.plan.hold_at && (
        <div className="cr-gap">
          <Notice tone="bad" details={d.plan.hold_reason ? <>Motivo: {d.plan.hold_reason}</> : undefined}>Pausado pela equipe desde {fmtDateTime(d.plan.hold_at)}. O seller não reativa nem apaga o plano.</Notice>
        </div>
      )}
      <SheetSection title="Assinantes" description={x.subs > d.subscriptions.length ? `As ${count(d.subscriptions.length)} mais recentes. Clique para abrir a assinatura.` : d.subscriptions.length > 0 ? "Clique para abrir a assinatura." : undefined}>
        <InfoList items={totals} />
        {d.subscriptions.length === 0 ? <p className="cr-meta">Ninguém assinou este plano ainda.</p> : (
          <SheetList label="Assinaturas do plano">
            {d.subscriptions.map((s) => {
              const ss = subStatus(s.status);
              const who = s.subscriber_name ?? s.subscriber_email;
              return (
                <SheetRow key={s.id} title={who} sub={`${s.subscriber_name ? `${s.subscriber_email}, ` : ""}assinou em ${dayOf(s.created_at)}`}
                  side={<><StatusBadge tone={kitTone(ss.tone)}>{ss.label}</StatusBadge><small>{cyclesLabel(s.completed_cycles, null)}</small></>}
                  onOpen={() => onOpenSub(s.id)} openLabel={`Abrir assinatura de ${who}`} />
              );
            })}
          </SheetList>
        )}
      </SheetSection>
      <SheetSection title="Plano">
        <InfoList items={info} />
        <div className="cr-shortcuts"><AdminButton size="sm" icon={UserRound} onClick={onSeller}>Abrir a ficha do seller</AdminButton></div>
      </SheetSection>
      <SheetSection title="Histórico da equipe"><HistoryLog items={logOf(d.history)} empty="Nenhuma ação da equipe registrada neste plano." /></SheetSection>
    </>
  );
}
