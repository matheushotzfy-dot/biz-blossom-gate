import "./admin.css";
import type { MouseEvent, ReactNode } from "react";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AdminButton, ErrorState, SkeletonRows, count, type ErrorStateProps, type Tone } from "./base";

export interface Column<T> {
  key: string;
  /** Texto do cabeçalho. No celular vira o rótulo da linha na ficha; coluna de ações usa "". */
  header: string;
  /** Texto à esquerda (padrão); número e ações à direita (`end`). */
  align?: "start" | "end";
  width?: number | string;
  /** Algarismos tabulares e sem quebra (datas, códigos, contagens). */
  tabular?: boolean;
  /** Texto de apoio em cinza. */
  soft?: boolean;
  cell: (row: T, index: number) => ReactNode;
  /**
   * No celular (tabela vira ficha): `aside` põe a célula no canto de cima, à direita do título (o valor);
   * `hide` esconde (o que já está em `cardMeta`). Uma função decide por linha.
   */
  card?: "aside" | "hide" | ((row: T) => "aside" | "hide" | undefined);
}

export interface DataTableProps<T> {
  /** Nome da tabela para leitor de tela ("Transações do período"). */
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Clicar na linha abre o detalhe (ficha lateral). */
  onRowClick?: (row: T) => void;
  /** Nome do botão da linha para teclado e leitor de tela ("Abrir venda de Ana Souza"). Obrigatório com `onRowClick`. */
  rowLabel?: (row: T) => string;
  /** Marca a linha com um fio âmbar ou vermelho à esquerda quando ela pede atenção. */
  rowTone?: (row: T) => Extract<Tone, "warn" | "bad"> | undefined;
  loading?: boolean;
  error?: ErrorStateProps | null;
  /** O que mostrar sem linhas (um `EmptyState`). */
  empty?: ReactNode;
  /** Rodapé: `Pager`, "Mostrando X de Y" ou "Carregar mais". */
  footer?: ReactNode;
  /** Esmaece a lista enquanto a consulta nova não chega (filtro trocado). */
  stale?: boolean;
  /** Linha de apoio que só aparece na ficha do celular, embaixo do título (situação, método, data). */
  cardMeta?: (row: T) => ReactNode;
}

const fromControl = (e: MouseEvent) => !!(e.target as HTMLElement).closest("button:not(.au-row-open), a, input, select, textarea, label, [role='menuitem'], [role='menu']");

/**
 * Tabela padrão: cabeçalho discreto, linha de 52px, linha clicável. Abaixo de 1024px vira ficha sozinha
 * (`useTableCards`, já ligado na casca): a primeira coluna é o título da ficha.
 * A linha tem no máximo uma ação escrita e um `RowMenu` com o resto.
 */
export function DataTable<T>({ caption, columns, rows, rowKey, onRowClick, rowLabel, rowTone, loading, error, empty, footer, stale, cardMeta }: DataTableProps<T>) {
  const cardOf = (c: Column<T>, row: T) => (typeof c.card === "function" ? c.card(row) : c.card);
  const body = error ? <div className="au-table-state"><ErrorState {...error} /></div>
    : loading ? <SkeletonRows label={`Carregando ${caption.toLowerCase()}`} />
      : rows.length === 0 ? <div className="au-table-state">{empty}</div>
        : (
          <div className="au-table-scroll" aria-busy={stale || undefined} style={stale ? { opacity: .6 } : undefined}>
            <table className="au-table">
              <caption className="au-sr">{caption}</caption>
              <thead>
                <tr>{columns.map((c) => <th key={c.key} scope="col" data-align={c.align} style={c.width ? { width: c.width } : undefined}>{c.header}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={rowKey(row)} data-clickable={onRowClick ? "true" : undefined} data-tone={rowTone?.(row)}
                    onClick={onRowClick ? (e) => { if (!fromControl(e)) onRowClick(row); } : undefined}>
                    {columns.map((c, ci) => {
                      const content = ci === 0 && onRowClick
                        ? <button type="button" className="au-row-open" aria-label={rowLabel?.(row)} onClick={(e) => { e.stopPropagation(); onRowClick(row); }}>{c.cell(row, index)}</button>
                        : c.cell(row, index);
                      return (
                        <td key={c.key} data-align={c.align} data-tabular={c.tabular ? "true" : undefined} data-soft={c.soft ? "true" : undefined} data-card={cardOf(c, row)}>
                          {ci === 0 && cardMeta ? <div className="au-card-title">{content}<div className="au-card-meta">{cardMeta(row)}</div></div> : content}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
  return (
    <div className="au-table-wrap">
      {body}
      {footer && !error && !loading && rows.length > 0 && <div className="au-table-foot">{footer}</div>}
    </div>
  );
}

/** Quem é a linha: nome em cima, apoio (e-mail, código, produto) embaixo. */
export function IdentityCell({ primary, secondary }: { primary: ReactNode; secondary?: ReactNode }) {
  return (
    <span className="au-ident">
      <span className="au-ident-main">{primary}</span>
      {secondary && <span className="au-ident-sub">{secondary}</span>}
    </span>
  );
}

/** Dinheiro: à direita, algarismos tabulares, numa linha. `tone` só quando o valor é ganho, perda ou não conta. */
export function MoneyCell({ value, sub, tone }: { value: string; sub?: ReactNode; tone?: "good" | "bad" | "soft" }) {
  return <span className="au-money" data-tone={tone}><b>{value}</b>{sub && <small>{sub}</small>}</span>;
}

export interface RowMenuItem { label: string; onSelect: () => void; icon?: LucideIcon; danger?: boolean; disabled?: boolean; separatorBefore?: boolean }

/** Menu "Mais ações": tudo o que não é a ação principal da linha ou da ficha, cada item com nome. */
export function RowMenu({ items, label = "Mais ações" }: { items: RowMenuItem[]; label?: string }) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="au-btn" data-variant="quiet" data-size="sm" data-square="true" aria-label={label} title={label}><MoreHorizontal aria-hidden /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={16}>
        {items.map((item) => (
          <span key={item.label} style={{ display: "contents" }}>
            {item.separatorBefore && <DropdownMenuSeparator />}
            <DropdownMenuItem disabled={item.disabled} onSelect={item.onSelect} className={item.danger ? "text-destructive focus:text-destructive" : undefined}>
              {item.icon && <item.icon aria-hidden className="mr-2 h-4 w-4" />}{item.label}
            </DropdownMenuItem>
          </span>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Ações de uma linha: no máximo uma escrita (a principal daquele item) e o menu. */
export function RowActions({ children }: { children: ReactNode }) {
  return <span className="au-row-acts">{children}</span>;
}

export interface PagerProps {
  /** Página atual, começando em 1. */
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  busy?: boolean;
  /** Nome dos itens no plural, para o texto ("transações"). */
  noun?: string;
}

/** "1 a 25 de 130" e Anterior/Próxima. Some quando não há o que paginar. */
export function Pager({ page, pageSize, total, onPage, busy, noun }: PagerProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  if (total <= 0) return null;
  const from = (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);
  return (
    <nav className="au-pager" aria-label="Paginação">
      <span className="au-pager-text">{count(from)} a {count(to)} de {count(total)}{noun ? ` ${noun}` : ""}</span>
      {pages > 1 && (
        <span className="au-pager-acts">
          <AdminButton size="sm" disabled={current <= 1 || busy} onClick={() => onPage(current - 1)}>Anterior</AdminButton>
          <AdminButton size="sm" disabled={current >= pages || busy} onClick={() => onPage(current + 1)}>Próxima</AdminButton>
        </span>
      )}
    </nav>
  );
}
