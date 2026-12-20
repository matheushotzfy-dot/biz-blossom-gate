import { IdentityCell, MoneyCell, StatusBadge, count, money, type Column } from "@/features/admin-ui";
import { NumCell, StateCell } from "@/features/admin-crescimento/parts";
import { dayOf, kitTone, plural } from "@/features/admin-crescimento/shared";
import { cyclesLabel, intervalLabel, methodLabel, nextChargeLabel, planState, subStatus, type PlanItem, type SubItem } from "./subscriptionsModel";

const subscriber = (s: Pick<SubItem, "subscriber_name" | "subscriber_email">) => s.subscriber_name ?? s.subscriber_email;

/* ───────── assinaturas ───────── */

export const subColumns: Column<SubItem>[] = [
  { key: "who", header: "Assinante", cell: (s) => <span className="cr-narrow"><IdentityCell primary={subscriber(s)} secondary={s.subscriber_name ? s.subscriber_email : "Sem nome informado"} /></span> },
  { key: "plan", header: "Plano e seller", cell: (s) => <span className="cr-narrow"><IdentityCell primary={<span style={{ fontWeight: 500 }}>{s.plan_name}</span>} secondary={s.seller_name} /></span> },
  {
    key: "state", header: "Situação", card: "hide", cell: (s) => {
      const st = subStatus(s.status);
      const held = s.plan_held && s.status !== "canceled";
      return <StateCell tone={kitTone(st.tone)} label={st.label} note={held ? "Plano pausado pela equipe" : cyclesLabel(s.completed_cycles, s.max_cycles)} noteTone={held ? "warn" : undefined} />;
    },
  },
  { key: "next", header: "Próxima cobrança", tabular: true, cell: (s) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{nextChargeLabel(s)}</span>} secondary={`${methodLabel(s.billing_method)}, ${s.last_payment_at ? `último pago em ${dayOf(s.last_payment_at)}` : "nenhum pagamento"}`} /> },
  { key: "price", header: "Valor", align: "end", card: "aside", cell: (s) => <MoneyCell value={money(s.plan_price)} sub={intervalLabel(s.plan_interval, s.plan_interval_count)} tone={s.status === "canceled" ? "soft" : undefined} /> },
];

export function subCardMeta(s: SubItem) {
  const st = subStatus(s.status);
  return <><StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>{s.plan_held && s.status !== "canceled" && <span style={{ color: "var(--au-warn)", fontWeight: 600 }}>Plano pausado pela equipe</span>}</>;
}

export const subRowLabel = (s: SubItem) => `Abrir assinatura de ${subscriber(s)}`;

/* ───────── planos ───────── */

export const planColumns: Column<PlanItem>[] = [
  { key: "plan", header: "Plano", cell: (p) => <IdentityCell primary={p.name} secondary={p.seller_name} /> },
  {
    key: "state", header: "Situação", card: "hide", cell: (p) => {
      const st = planState(p);
      const note = p.hold_reason ? `Motivo: ${p.hold_reason}` : p.product_name ? `Produto ${p.product_name}${p.product_deleted ? " (apagado)" : ""}` : p.product_deleted ? "Produto apagado" : "Sem produto ligado";
      return <StateCell tone={kitTone(st.tone)} label={st.label} note={note} />;
    },
  },
  { key: "price", header: "Valor", align: "end", cell: (p) => <NumCell value={money(p.price)} sub={`${intervalLabel(p.interval, p.interval_count)}${p.trial_days > 0 ? `, ${plural(p.trial_days, "dia", "dias")} de teste` : ""}`} /> },
  { key: "subs", header: "Assinantes", align: "end", cell: (p) => <NumCell value={count(p.subs)} sub={p.late > 0 ? `${plural(p.active, "ativa", "ativas")}, ${plural(p.late, "atrasada", "atrasadas")}` : plural(p.active, "ativa", "ativas")} subTone={p.late > 0 ? "warn" : undefined} /> },
  { key: "monthly", header: "Receita estimada", align: "end", card: "aside", cell: (p) => <MoneyCell value={money(p.monthly)} sub="por mês" tone={p.monthly > 0 ? undefined : "soft"} /> },
];

export function planCardMeta(p: PlanItem) {
  const st = planState(p);
  return <><StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge><span>{money(p.price)} {intervalLabel(p.interval, p.interval_count)}</span></>;
}

export const planRowLabel = (p: PlanItem) => `Abrir plano ${p.name}`;
