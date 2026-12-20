import { AdminButton, IdentityCell, StatusBadge, type Column } from "@/features/admin-ui";
import { Clamp } from "@/features/admin-sistema/parts";
import { agoLabel, areaInfo, dayLabel, errorBadge, kindLabel, timesLabel, userLabel, type ErrItem } from "./errorsModel";

/** Resumo curto da mensagem para nomes de botão ("Abrir erro TypeError: Cannot read…"). */
const short = (m: string) => (m.length > 60 ? `${m.slice(0, 60)}…` : m || "sem mensagem");

export const errorRowLabel = (r: ErrItem) => `Abrir erro ${short(r.message)}`;

/** Ficha do celular: situação, vezes e quando, numa linha só. */
export function errorCardMeta(r: ErrItem) {
  const b = errorBadge(r.resolved);
  return <><StatusBadge tone={b.tone}>{b.label}</StatusBadge><span>{timesLabel(r.occurrences)}</span><span>{agoLabel(r.last_seen_at)}</span></>;
}

/** Erro que se repetiu muito e segue aberto ganha o fio âmbar. */
export const errorRowTone = (r: ErrItem) => (!r.resolved && r.occurrences >= 10 ? "warn" as const : undefined);

/**
 * Colunas da lista de erros. A ação escrita é a principal do item: "Resolver" no aberto, "Reabrir" no resolvido.
 * `busyId` liga o girador só na linha que está sendo mudada.
 */
export function errorColumns({ onToggle, busyId }: { onToggle: (r: ErrItem) => void; busyId: string | null }): Column<ErrItem>[] {
  return [
    {
      key: "what", header: "Erro",
      cell: (r) => (
        <span style={{ display: "block", minWidth: 0 }}>
          <Clamp title={r.message} strong>{r.message || "Erro sem mensagem"}</Clamp>
          <span className="sis-sub">{kindLabel(r.context, r.error_type)}, {timesLabel(r.occurrences)}</span>
        </span>
      ),
    },
    { key: "where", header: "Onde", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{areaInfo(r.area).label}</span>} secondary={r.route ?? "Página não registrada"} /> },
    {
      key: "who", header: "Quem viu",
      cell: (r) => <IdentityCell primary={<span style={{ fontWeight: r.user_id ? 500 : 400, color: r.user_id ? undefined : "var(--au-soft)" }}>{userLabel(r)}</span>} secondary={r.user_name && r.user_email ? r.user_email : undefined} />,
    },
    { key: "seen", header: "Último registro", tabular: true, card: "hide", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 400 }}>{agoLabel(r.last_seen_at)}</span>} secondary={`Desde ${dayLabel(r.created_at)}`} /> },
    { key: "status", header: "Situação", card: "hide", cell: (r) => { const b = errorBadge(r.resolved); return <StatusBadge tone={b.tone}>{b.label}</StatusBadge>; } },
    {
      key: "act", header: "", align: "end",
      cell: (r) => (
        <AdminButton size="sm" busy={busyId === r.id} disabled={!!busyId} onClick={() => onToggle(r)}
          aria-label={r.resolved ? `Reabrir o erro ${short(r.message)}` : `Resolver o erro ${short(r.message)}`}>
          {r.resolved ? "Reabrir" : "Resolver"}
        </AdminButton>
      ),
    },
  ];
}
