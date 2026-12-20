import "@/features/admin-corridas/corridas.css";
import { IdentityCell, MoneyCell, StatusBadge, count, money, type Column } from "@/features/admin-ui";
import { phaseLine, phaseOf, plural, raceTag, stamp, type RaceItem } from "./raceModel";

/** Colunas da lista de corridas. `now` vem do relógio da tela: a etiqueta e a fase viram sozinhas. */
export function raceColumns(now: number): Column<RaceItem>[] {
  return [
    { key: "race", header: "Corrida", cell: (r) => <span className="co-cell"><IdentityCell primary={r.title} secondary={phaseLine(r, now)} /></span> },
    {
      key: "period", header: "Período", tabular: true,
      cell: (r) => <span className="co-cell"><b style={{ fontWeight: 500 }}>{stamp(r.starts_at)}</b><small>até {stamp(r.ends_at)}</small></span>,
    },
    { key: "state", header: "Situação", card: "hide", cell: (r) => { const t = raceTag(r, now); return <StatusBadge tone={t.tone}>{t.label}</StatusBadge>; } },
    { key: "prizes", header: "Prêmios", align: "end", tabular: true, cell: (r) => count(r.prizes) },
    {
      key: "people", header: "Participantes", align: "end",
      cell: (r) => (
        <span className="co-num">
          <b>{count(r.participants)}</b>
          {r.fictional > 0 && <small data-tone="warn">{plural(r.fictional, "sem conta", "sem conta")}</small>}
        </span>
      ),
    },
    { key: "revenue", header: "Faturamento", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.revenue_cents / 100)} sub={plural(r.sales, "venda paga", "vendas pagas")} /> },
  ];
}

export function raceCardMeta(r: RaceItem, now: number) {
  const t = raceTag(r, now);
  return <StatusBadge tone={t.tone}>{t.label}</StatusBadge>;
}

export const raceRowLabel = (r: RaceItem) => `Abrir a corrida ${r.title}`;

/** A corrida que os sellers veem e que pede atenção: já terminou e continua no ar, ou tem gente sem conta no ranking. */
export const raceRowTone = (r: RaceItem, now: number) => (r.is_live && (phaseOf(r, now) === "ended" || r.fictional > 0) ? "warn" as const : undefined);
