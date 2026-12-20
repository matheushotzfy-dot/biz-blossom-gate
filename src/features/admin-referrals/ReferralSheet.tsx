import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, BadgeCheck, Banknote, Mail, UserRound, XCircle, type LucideIcon } from "lucide-react";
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
import { dayOf, isBefore, kitTone, niceError, plural } from "@/features/admin-crescimento/shared";
import { OUTCOME, accountLabel, historyLabel, nextOutcomes, parseRefDetail, refStatus, type Outcome, type RefDetail, type RefItem } from "./referralsModel";

/* ───────── ação: qualificar, registrar pagamento, recusar ou cancelar ───────── */

export interface ReferralAction { id: string; outcome: Outcome; referred_email: string; referrer_name: string; reward: number }

const ICON: Record<Outcome, LucideIcon> = { qualified: BadgeCheck, paid: Banknote, rejected: XCircle, cancelled: Ban };
const OUTCOME_DONE: Record<Outcome, string> = {
  qualified: "Indicação qualificada. O seller foi avisado.",
  paid: "Pagamento registrado. O seller foi avisado.",
  rejected: "Indicação recusada. O seller foi avisado.",
  cancelled: "Indicação cancelada. O seller foi avisado.",
};

/** Um diálogo para as quatro saídas: motivo, senha de novo e auditoria. A lista (Registrar pagamento) e a ficha usam o mesmo. */
export function ReferralActionDialog({ target, onClose }: { target: ReferralAction | null; onClose: () => void }) {
  const qc = useQueryClient();
  const t = useLastValue(target);
  const copy = t ? OUTCOME[t.outcome] : null;
  const Icon = t ? ICON[t.outcome] : BadgeCheck;
  return (
    <ReasonDialog open={!!target} onClose={onClose} icon={<Icon className="h-5 w-5" />}
      title={copy ? `${copy.title}?` : ""} subtitle={t ? `${t.referred_email}, ${money(t.reward)}` : undefined}
      confirmLabel={copy?.cta ?? ""} danger={t?.outcome === "rejected" || t?.outcome === "cancelled"} reason="required" presets={copy?.presets ?? []}
      confirmText={copy && t ? `${copy.title}: ${t.referred_email}, indicado por ${t.referrer_name}. ${copy.effect}` : ""}
      onSubmit={async (reason) => {
        if (!t) return;
        const { error } = await supabase.rpc("admin_set_referral_status" as never, { _id: t.id, _status: t.outcome, _reason: reason } as never);
        if (error) throw error;
        toast.success(OUTCOME_DONE[t.outcome]);
        void qc.invalidateQueries({ queryKey: ["admin-referrals"] });
        void qc.invalidateQueries({ queryKey: ["admin-referral-detail"] });
      }}>
      {copy && <p className="cr-effect">{copy.effect} {copy.hint}</p>}
    </ReasonDialog>
  );
}

/* ───────── ficha da indicação ───────── */

/** Uma indicação: recompensa, quem indicou, quem foi indicado, sinais de alerta e as ações da equipe. */
export function ReferralSheet({ item, onClose }: { item: RefItem | null; onClose: () => void }) {
  const seed = useLastValue(item);
  const id = seed?.id ?? null;
  const [action, setAction] = useState<ReferralAction | null>(null);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["admin-referral-detail", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_referral_detail" as never, { _id: id } as never);
      if (error) throw error;
      return parseRefDetail(data);
    },
  });
  if (!seed || !id) return null;
  const d = q.data && q.data.referral.id === id ? q.data : null;
  const status = d?.referral.status ?? seed.status;
  const st = refStatus(status);
  const outcomes = d ? nextOutcomes(d.referral.status) : [];
  const open = (o: Outcome) => d && setAction({ id, outcome: o, referred_email: d.referral.referred_email, referrer_name: d.referrer.name, reward: d.referral.reward_amount });
  const primary = outcomes.find((o) => o === "qualified" || o === "paid") ?? null;
  const blocked = primary === "qualified" && (!d?.referred || d.referred.same_as_referrer);

  const menu: RowMenuItem[] = [
    ...(d ? [{ label: "Abrir a ficha de quem indicou", icon: UserRound, onSelect: () => setSellerOf(d.referrer.user_id) }] : []),
    ...(d?.referred ? [{ label: "Abrir a ficha do indicado", icon: UserRound, onSelect: () => setSellerOf(d.referred!.user_id) }] : []),
    { label: "Copiar e-mail do indicado", icon: Mail, onSelect: () => { void copyText(d?.referral.referred_email ?? seed.referred_email, "E-mail copiado"); } },
    ...outcomes.filter((o) => o === "rejected" || o === "cancelled").map((o, i) => ({ label: OUTCOME[o].cta, icon: ICON[o], danger: true, separatorBefore: i === 0, onSelect: () => open(o) })),
  ];

  return (
    <>
      <DetailSheet open={!!item} onClose={onClose} title={d?.referral.referred_email ?? seed.referred_email}
        subtitle={`Indicada por ${d?.referrer.name ?? seed.referrer_name} em ${dayOf(d?.referral.created_at ?? seed.created_at)}`}
        badge={{ tone: kitTone(st.tone), label: st.label }} menu={<RowMenu items={menu} label="Mais ações da indicação" />}
        footer={primary ? <AdminButton variant="primary" icon={ICON[primary]} disabled={blocked} onClick={() => open(primary)}>{OUTCOME[primary].cta}</AdminButton> : undefined}>
        {q.isError && !d ? (
          <div className="cr-gap"><ErrorState title="Não foi possível abrir esta indicação." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cr-gap"><SkeletonRows rows={6} label="Carregando a indicação" /></div>
        ) : <DetailView d={d} onSeller={setSellerOf} />}
      </DetailSheet>
      <ReferralActionDialog target={action} onClose={() => setAction(null)} />
      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
    </>
  );
}

function DetailView({ d, onSeller }: { d: RefDetail; onSeller: (id: string) => void }) {
  const r = d.referral, a = d.referrer, b = d.referred;
  const closed = r.status === "paid" || r.status === "rejected" || r.status === "cancelled";
  const accountBefore = !!b && isBefore(b.created_at, r.created_at);

  const notices: JSX.Element[] = [];
  if (r.status === "qualified") notices.push(<Notice key="owe" tone="warn">Falta pagar a recompensa de {money(r.reward_amount)}. Depois de pagar por fora, registre o pagamento aqui.</Notice>);
  if (!closed && b?.same_as_referrer) notices.push(<Notice key="same" tone="bad">O indicado é a mesma conta de quem indicou. O servidor não deixa qualificar.</Notice>);
  if (!closed && accountBefore && b) notices.push(<Notice key="before" tone="warn" details={<>A conta foi criada em {fmtDateTime(b.created_at)} e a indicação é de {fmtDateTime(r.created_at)}.</>}>A conta do indicado já existia antes desta indicação. Confira antes de qualificar.</Notice>);
  if (!closed && !b) notices.push(<Notice key="none" tone="info">O indicado ainda não tem conta. Só dá para qualificar depois que ele criar uma.</Notice>);

  const reward: InfoItem[] = [
    { label: "Indicada em", value: fmtDateTime(r.created_at) },
    { label: "Paga em", value: fmtDateTime(r.paid_at), hidden: !r.paid_at },
    { label: "Como é paga", value: "Por fora, por exemplo num Pix manual. Nada entra no saldo do seller." },
  ];
  const referrer: InfoItem[] = [
    { label: "Seller", value: a.name },
    { label: "E-mail", value: a.email, copy: a.email, hidden: !a.email },
    { label: "Conta criada em", value: fmtDateTime(a.created_at), hidden: !a.created_at },
    { label: "Situação da conta", value: accountLabel(a.account_status) },
    { label: "Indicações dele", value: `${plural(a.referrals, "indicação", "indicações")}, ${plural(a.paid, "paga", "pagas")}` },
    { label: "Recusadas ou canceladas", value: count(a.rejected) },
  ];
  const referred: InfoItem[] = b ? [
    { label: "Conta", value: b.name },
    { label: "E-mail", value: r.referred_email, copy: r.referred_email },
    { label: "Conta criada em", value: fmtDateTime(b.created_at), hidden: !b.created_at, tone: accountBefore && !closed ? "warn" : undefined },
    { label: "Último acesso", value: b.last_login_at ? fmtDateTime(b.last_login_at) : "Nunca entrou" },
    { label: "Vendas pagas", value: b.sales === 0 ? "Nenhuma venda ainda" : `${plural(b.sales, "venda", "vendas")}, ${money(b.volume)}` },
    { label: "Situação da conta", value: accountLabel(b.account_status) },
  ] : [
    { label: "E-mail", value: r.referred_email, copy: r.referred_email },
    { label: "Conta", value: "Ainda não criou conta" },
  ];

  return (
    <>
      <div className="au-sheet-hero">
        <div><p>Recompensa</p><b>{money(r.reward_amount)}</b></div>
        <p>{r.status === "paid" ? "Já paga" : r.status === "qualified" ? "A pagar" : r.status === "pending" ? "Prevista" : "Não vale mais"}</p>
      </div>
      {notices.length > 0 && <div className="cr-stack cr-gap">{notices}</div>}

      <SheetSection title="Recompensa"><InfoList items={reward} /></SheetSection>
      <SheetSection title="Quem indicou">
        <InfoList items={referrer} />
        <div className="cr-shortcuts"><AdminButton size="sm" icon={UserRound} onClick={() => onSeller(a.user_id)}>Abrir a ficha de quem indicou</AdminButton></div>
      </SheetSection>
      <SheetSection title="Indicado">
        <InfoList items={referred} />
        {b && <div className="cr-shortcuts"><AdminButton size="sm" icon={UserRound} onClick={() => onSeller(b.user_id)}>Abrir a ficha do indicado</AdminButton></div>}
      </SheetSection>
      {d.others.length > 0 && (
        <SheetSection title="Outras indicações para este e-mail">
          <SheetList label="Outras indicações para este e-mail">
            {d.others.map((o) => {
              const os = refStatus(o.status);
              return <SheetRow key={o.id} title={o.referrer_name} sub={dayOf(o.created_at)} side={<StatusBadge tone={kitTone(os.tone)}>{os.label}</StatusBadge>} />;
            })}
          </SheetList>
        </SheetSection>
      )}
      <SheetSection title="Histórico da equipe">
        <HistoryLog items={d.history.map((h) => ({ id: h.id, title: historyLabel(h.action), created_at: h.created_at, admin_name: h.admin_name, reason: h.reason }))} empty="Nenhuma ação da equipe registrada nesta indicação." />
      </SheetSection>
    </>
  );
}
