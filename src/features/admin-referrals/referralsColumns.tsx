import { IdentityCell, MoneyCell, StatusBadge, money, type Column } from "@/features/admin-ui";
import { StateCell } from "@/features/admin-crescimento/parts";
import { dayOf, kitTone } from "@/features/admin-crescimento/shared";
import { referredNote, refStatus, type RefItem } from "./referralsModel";

const rewardNote = (r: RefItem) => (r.status === "paid" ? (r.paid_at ? `Paga em ${dayOf(r.paid_at)}` : "Paga") : r.status === "qualified" ? "A pagar" : r.status === "pending" ? "Prevista" : "Sem pagamento");

/** Colunas da lista de indicações. A ação da linha (Registrar pagamento) entra pela tela, que tem o diálogo. */
export function referralColumns(action?: Column<RefItem>): Column<RefItem>[] {
  const cols: Column<RefItem>[] = [
    {
      key: "referred", header: "Indicado", cell: (r) => {
        const note = referredNote(r);
        return <span className="cr-narrow"><IdentityCell primary={r.referred_email} secondary={note.tone === "warning" ? <span style={{ color: "var(--au-warn)", fontWeight: 600 }}>{note.text}</span> : note.text} /></span>;
      },
    },
    { key: "referrer", header: "Quem indicou", cell: (r) => <span className="cr-narrow"><IdentityCell primary={<span style={{ fontWeight: 500 }}>{r.referrer_name}</span>} secondary={r.referrer_email ?? "Sem e-mail"} /></span> },
    { key: "state", header: "Situação", card: "hide", cell: (r) => { const st = refStatus(r.status); return <StateCell tone={kitTone(st.tone)} label={st.label} note={`Indicada em ${dayOf(r.created_at)}`} />; } },
    { key: "reward", header: "Recompensa", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.reward_amount)} sub={rewardNote(r)} tone={r.status === "rejected" || r.status === "cancelled" ? "soft" : undefined} /> },
  ];
  return action ? [...cols, action] : cols;
}

export function referralCardMeta(r: RefItem) {
  const st = refStatus(r.status);
  return <><StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge><span>Indicada em {dayOf(r.created_at)}</span></>;
}

export const referralRowLabel = (r: RefItem) => `Abrir indicação de ${r.referred_email}`;

/** Indicação que pede atenção antes de qualificar: a conta do indicado já existia. */
export const referralRowTone = (r: RefItem) => (r.account_before && (r.status === "pending" || r.status === "qualified") ? "warn" as const : undefined);
