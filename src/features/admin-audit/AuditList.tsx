import { IdentityCell, StatusBadge, type Column } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { actionLabel, actorName, agoLabel, dayLabel, hintText, roleLabel, sourceLabel, targetLine, type AuditItem } from "./auditModel";

export const auditRowLabel = (r: AuditItem) => `Abrir registro: ${actionLabel(r.action, r.entity_type)}, ${actorName(r.actor)}`;
export const auditRowKey = (r: AuditItem) => `${r.source}:${r.id}`;

/** Ficha do celular: sensível, origem e quando, numa linha só. */
export function auditCardMeta(r: AuditItem) {
  return <>
    {r.sensitive && <StatusBadge tone="warn">Sensível</StatusBadge>}
    {r.source !== "admin" && <span>{sourceLabel(r.source)}</span>}
    <span>{actorName(r.actor)}</span>
  </>;
}

/** Colunas da auditoria: a linha inteira abre a ficha, sem ação escrita (a tela só lê). */
export const auditColumns: Column<AuditItem>[] = [
  {
    key: "what", header: "O que aconteceu",
    cell: (r) => {
      const hint = hintText(r);
      return (
        <span style={{ display: "block", minWidth: 0 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <span className="sis-title">{actionLabel(r.action, r.entity_type)}</span>
            {r.sensitive && <StatusBadge tone="warn" className="sis-hide-cards">Sensível</StatusBadge>}
          </span>
          {hint && <span className="sis-sub" title={hint}>{hint}</span>}
        </span>
      );
    },
  },
  { key: "target", header: "Em quê", cell: (r) => { const t = targetLine(r); return <IdentityCell primary={<span style={{ fontWeight: 500 }} title={t.title}>{t.title}</span>} secondary={t.sub ?? undefined} />; } },
  { key: "who", header: "Quem fez", card: "hide", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: r.actor.id && r.actor.name ? 500 : 400, color: r.actor.id && r.actor.name ? undefined : "var(--au-soft)" }}>{actorName(r.actor)}</span>} secondary={r.source === "admin" ? roleLabel(r.actor.role) : `${roleLabel(r.actor.role)}, ${sourceLabel(r.source).toLowerCase()}`} /> },
  { key: "at", header: "Quando", align: "end", tabular: true, card: "aside", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 400 }} title={fmtDateTime(r.at)}>{agoLabel(r.at)}</span>} secondary={dayLabel(r.at)} /> },
];
