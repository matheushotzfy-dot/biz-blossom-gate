import "./crescimento.css";
import type { ReactNode } from "react";
import { StatusBadge, type Tone } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";

/** Situação na tabela: a etiqueta e, embaixo, uma linha curta (motivo, alerta). */
export function StateCell({ tone, label, note, noteTone }: { tone: Tone; label: string; note?: ReactNode; noteTone?: "warn" | "bad" }) {
  return (
    <span className="cr-state">
      <StatusBadge tone={tone}>{label}</StatusBadge>
      {note && <small data-tone={noteTone} title={typeof note === "string" ? note : undefined}>{note}</small>}
    </span>
  );
}

/** Número de tabela à direita, com uma linha de apoio embaixo. */
export function NumCell({ value, sub, tone, subTone }: { value: ReactNode; sub?: ReactNode; tone?: "warn" | "soft"; subTone?: "warn" }) {
  return <span className="cr-num"><b data-tone={tone}>{value}</b>{sub && <small data-tone={subTone}>{sub}</small>}</span>;
}

/** Uma linha das listas da ficha. Com `onOpen` a parte principal vira botão (abre outra ficha). */
export function SheetRow({ title, sub, note, noteTone, side, onOpen, openLabel, tools }: {
  title: ReactNode; sub?: ReactNode; note?: ReactNode; noteTone?: "warn"; side?: ReactNode;
  onOpen?: () => void; openLabel?: string; tools?: ReactNode;
}) {
  const main = (
    <>
      <span className="cr-list-main">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
        {note && <em data-tone={noteTone}>{note}</em>}
      </span>
      {side && <span className="cr-list-side">{side}</span>}
    </>
  );
  return (
    <li>
      {onOpen ? <button type="button" className="cr-list-btn" aria-label={openLabel} onClick={onOpen}>{main}</button> : main}
      {tools}
    </li>
  );
}

export function SheetList({ children, label }: { children: ReactNode; label?: string }) {
  return <ul className="cr-list" aria-label={label}>{children}</ul>;
}

export interface LogItem { id: string; title: string; created_at: string; admin_name: string | null; reason: string | null }

/** Histórico da equipe: o que foi feito, quando, por quem e o motivo. */
export function HistoryLog({ items, empty }: { items: LogItem[]; empty: string }) {
  if (items.length === 0) return <p className="cr-none">{empty}</p>;
  return (
    <ol className="cr-log">
      {items.map((h) => (
        <li key={h.id}>
          <b>{h.title}</b>
          <span>{fmtDateTime(h.created_at)}{h.admin_name ? `, ${h.admin_name}` : ""}</span>
          {h.reason && <p>{h.reason}</p>}
        </li>
      ))}
    </ol>
  );
}
