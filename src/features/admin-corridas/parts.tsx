import "./corridas.css";
import type { ReactNode } from "react";
import { fmtDateTime } from "@/features/admin-finance/format";

/** Linha das listas da ficha (ranking, valores fixos, prêmios, quem bateu): o principal à esquerda, o valor e as ações à direita. */
export function ListRow({ lead, media, title, tags, sub, note, noteTone, side, tools }: {
  /** Posição ("1º"), em algarismos tabulares. */
  lead?: ReactNode;
  /** Miniatura (imagem do prêmio). */
  media?: ReactNode;
  title: ReactNode; tags?: ReactNode; sub?: ReactNode; note?: ReactNode; noteTone?: "warn";
  side?: ReactNode; tools?: ReactNode;
}) {
  return (
    <li className="co-row">
      {lead !== undefined && <span className="co-lead">{lead}</span>}
      {media}
      <span className="co-main">
        <span className="co-title"><b>{title}</b>{tags}</span>
        {sub && <span className="co-sub">{sub}</span>}
        {note && <em data-tone={noteTone}>{note}</em>}
      </span>
      {side && <span className="co-side">{side}</span>}
      {tools && <span className="co-tools">{tools}</span>}
    </li>
  );
}

export function List({ children, label, ordered }: { children: ReactNode; label: string; ordered?: boolean }) {
  const Tag = ordered ? "ol" : "ul";
  return <Tag className="co-list" aria-label={label}>{children}</Tag>;
}

/** Valor à direita com uma linha de apoio embaixo. */
export function SideValue({ value, sub }: { value: ReactNode; sub?: ReactNode }) {
  return <span className="co-value"><b>{value}</b>{sub && <small>{sub}</small>}</span>;
}

/** Texto curto de apoio de uma aba (uma linha). */
export function Lede({ children }: { children: ReactNode }) {
  return <p className="co-lede">{children}</p>;
}

/** Cabeçalho de uma aba da ficha: a frase de apoio à esquerda e a ação da aba à direita. */
export function PanelHead({ children, action }: { children?: ReactNode; action?: ReactNode }) {
  return <div className="co-panel-head">{children ? <p className="co-lede">{children}</p> : <span />}{action}</div>;
}

export interface LogItem { key: string; title: string; at: string; by: string | null; text: string | null }

/** Histórico da equipe: o que foi feito, quando, por quem e o detalhe. */
export function HistoryLog({ items, empty, label }: { items: LogItem[]; empty: string; label: string }) {
  if (items.length === 0) return <p className="co-none">{empty}</p>;
  return (
    <ol className="co-log" aria-label={label}>
      {items.map((h) => (
        <li key={h.key}>
          <b>{h.title}</b>
          <span>{fmtDateTime(h.at)}{h.by ? `, ${h.by}` : ""}</span>
          {h.text && <p>{h.text}</p>}
        </li>
      ))}
    </ol>
  );
}

/** Campo de valor em reais com o "R$" por dentro (Corridas e Metas usam o mesmo). */
export function MoneyField({ id, value, onChange, invalid, disabled }: { id: string; value: string; onChange: (v: string) => void; invalid?: boolean; disabled?: boolean }) {
  return (
    <div className="co-money">
      <span aria-hidden>R$</span>
      <input id={id} className="vp-field tabular-nums" style={{ paddingLeft: 48 }} inputMode="numeric" autoComplete="off" placeholder="0,00" disabled={disabled}
        value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid ? true : undefined} />
    </div>
  );
}
