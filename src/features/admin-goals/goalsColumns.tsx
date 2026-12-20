import "@/features/admin-corridas/corridas.css";
import { IdentityCell, MoneyCell, StatusBadge, count, money, type Column } from "@/features/admin-ui";
import { goalTag, phaseLine, plural, stamp, type GoalItem } from "./goalsModel";

/** Colunas da lista de metas. `now` vem do relógio da tela. */
export function goalColumns(now: number): Column<GoalItem>[] {
  return [
    { key: "goal", header: "Meta", cell: (g) => <span className="co-cell"><IdentityCell primary={g.title} secondary={`Prêmio: ${g.reward_title}`} /></span> },
    { key: "target", header: "Valor", align: "end", card: "aside", cell: (g) => <MoneyCell value={money(g.target)} /> },
    {
      key: "period", header: "Período", tabular: true,
      cell: (g) => <span className="co-cell"><b style={{ fontWeight: 500 }}>{stamp(g.starts_at)}</b><small>até {stamp(g.ends_at)}</small></span>,
    },
    {
      key: "reached", header: "Bateram", align: "end",
      cell: (g) => (
        <span className="co-num">
          <b>{count(g.reached)}</b>
          {g.to_deliver > 0 ? <small data-tone="warn">{count(g.to_deliver)} a entregar</small> : g.awards.paid > 0 ? <small>{plural(g.awards.paid, "entregue", "entregues")}</small> : null}
        </span>
      ),
    },
    { key: "state", header: "Situação", card: "hide", cell: (g) => { const t = goalTag(g, now); return <StatusBadge tone={t.tone}>{t.label}</StatusBadge>; } },
  ];
}

export function goalCardMeta(g: GoalItem, now: number) {
  const t = goalTag(g, now);
  return <><StatusBadge tone={t.tone}>{t.label}</StatusBadge><span>{phaseLine(g, now)}</span></>;
}

export const goalRowLabel = (g: GoalItem) => `Abrir a meta ${g.title}`;
export const goalRowTone = (g: GoalItem) => (g.to_deliver > 0 ? "warn" as const : undefined);
