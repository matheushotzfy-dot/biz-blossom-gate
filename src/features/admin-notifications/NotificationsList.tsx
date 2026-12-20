import { IdentityCell, StatusBadge, type Column } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { agoLabel } from "@/features/admin-errors/errorsModel";
import { ReadBar, TitledText, kitTone } from "@/features/admin-sistema/parts";
import { readPct, readText, recipientsLabel, typeInfo, type AvisoItem, type NotifItem } from "./notificationsModel";

const short = (t: string) => (t.length > 60 ? `${t.slice(0, 60)}…` : t || "sem título");

function TypeBadge({ type }: { type: string }) {
  const t = typeInfo(type);
  return <StatusBadge tone={kitTone(t.tone)}>{t.label}</StatusBadge>;
}

/* ───────── Avisos enviados (um lote por linha) ───────── */

export const avisoRowLabel = (a: AvisoItem) => `Abrir aviso ${short(a.title)}`;

export function avisoCardMeta(a: AvisoItem) {
  return <><TypeBadge type={a.type} /><span>{recipientsLabel(a)}</span><span>{agoLabel(a.sent_at)}</span></>;
}

export const avisoColumns: Column<AvisoItem>[] = [
  {
    key: "aviso", header: "Aviso",
    cell: (a) => <TitledText title={a.title} text={a.message} />,
  },
  { key: "type", header: "Tipo", card: "hide", cell: (a) => <TypeBadge type={a.type} /> },
  { key: "to", header: "Para quem", card: "hide", cell: (a) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{recipientsLabel(a)}</span>} secondary={a.recipients === 1 && a.one?.email ? a.one.email : undefined} /> },
  { key: "sent", header: "Enviado", tabular: true, card: "hide", cell: (a) => <IdentityCell primary={<span style={{ fontWeight: 400 }} title={fmtDateTime(a.sent_at)}>{agoLabel(a.sent_at)}</span>} secondary={a.sent_by_name ? `Por ${a.sent_by_name}` : undefined} /> },
  {
    key: "read", header: "Leitura", align: "end", card: "aside",
    cell: (a) => <ReadBar text={readText(a.read, a.recipients)} pct={readPct(a.read, a.recipients)} done={a.recipients > 0 && a.read >= a.recipients} />,
  },
];

/* ───────── Todas as notificações ───────── */

export const notifRowLabel = (n: NotifItem) => `Abrir notificação ${short(n.title)}`;
export const notifWho = (n: NotifItem) => (n.user_id ? (n.user_name ?? "Conta sem nome") : "Sem destinatário (registro antigo)");

export function notifCardMeta(n: NotifItem) {
  return <><TypeBadge type={n.type} /><span>{n.is_read ? "Lida" : "Não lida"}</span><span>{agoLabel(n.created_at)}</span></>;
}

export const notifColumns: Column<NotifItem>[] = [
  {
    key: "notif", header: "Notificação",
    cell: (n) => <TitledText title={n.title} text={n.message} />,
  },
  { key: "to", header: "Para", cell: (n) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{notifWho(n)}</span>} secondary={n.user_name ? n.user_email ?? undefined : undefined} /> },
  {
    key: "type", header: "Tipo", card: "hide",
    cell: (n) => <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }}><TypeBadge type={n.type} />{n.batch_id && <StatusBadge tone="info">Aviso da equipe</StatusBadge>}</span>,
  },
  { key: "read", header: "Situação", card: "hide", cell: (n) => <StatusBadge tone={n.is_read ? "neutral" : "warn"}>{n.is_read ? "Lida" : "Não lida"}</StatusBadge> },
  { key: "at", header: "Quando", align: "end", tabular: true, card: "aside", cell: (n) => <span title={fmtDateTime(n.created_at)}>{agoLabel(n.created_at)}</span> },
];
