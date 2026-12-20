import "./admin.css";
import { Children, isValidElement, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronDown, Loader2, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PeriodPicker } from "@/components/PeriodPicker";
import { PERIOD_PRESETS, matchPreset, periodLabel, todayInSaoPaulo } from "@/components/period/periodMeta";
import { useMinWidth } from "@/hooks/useMinWidth";
import { supabase } from "@/integrations/supabase/client";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { SELLER_SEARCH_MIN, parseSellers, type SellerHit } from "@/features/admin-referrals/referralsModel";
import { DATE_PRESETS, matchDatePreset, presetRange } from "@/pages/admin/adminNav";
import { count as fmtCount, type Tone } from "./base";

/* ───────────── Faixa de números ───────────── */

export interface StatProps {
  label: string;
  value: ReactNode;
  /** Uma linha de apoio (de onde vem o número, o que entra na conta). */
  hint?: ReactNode;
  /** Cor só quando sinaliza. Total comum é tinta (`neutral`). */
  tone?: Tone;
  /** Vira um botão: use para filtrar a lista ou levar à tela onde o número nasce. */
  onClick?: () => void;
  /** Nome do botão para leitor de tela ("Abrir Saques"). */
  actionLabel?: string;
}

export function Stat({ label, value, hint, tone = "neutral", onClick, actionLabel }: StatProps) {
  const body = (
    <>
      <span className="au-stat-label">{(tone === "warn" || tone === "bad") && <i aria-hidden />}{label}</span>
      <span className="au-stat-value">{value}</span>
      {hint && <span className="au-stat-hint">{hint}</span>}
    </>
  );
  if (onClick) return <button type="button" className="au-stat" data-tone={tone} onClick={onClick} title={actionLabel}>{body}</button>;
  return <div className="au-stat" data-tone={tone}>{body}</div>;
}

/** Até 4 números (no máximo 6) numa caixa só, divididos por fio. Dois por linha no celular. */
export function StatRow({ cols = 4, label, children }: { cols?: 2 | 3 | 4 | 5 | 6; label?: string; children: ReactNode }) {
  return <div className="au-stats" data-cols={cols} role="group" aria-label={label ?? "Números do período"}>{children}</div>;
}

/* ───────────── Abas de visão ───────────── */

export interface ViewTab<T extends string> { value: T; label: string; count?: number | null }

/** Trocar de visão dentro da página: abas sublinhadas, fio verde na ativa e a contagem ao lado. */
export function ViewTabs<T extends string>({ value, onChange, tabs, label, panelId }: {
  value: T; onChange: (value: T) => void; tabs: ViewTab<T>[]; label: string;
  /** `id` do elemento que muda com a aba (recebe `role="tabpanel"` de quem usa). */
  panelId?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const move = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const target = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : move ? (index + move + tabs.length) % tabs.length : -1;
    if (target < 0) return;
    e.preventDefault();
    onChange(tabs[target].value);
    refs.current[target]?.focus();
  };
  return (
    <div className="au-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, i) => {
        const selected = tab.value === value;
        return (
          <button key={tab.value} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" className="au-tab" aria-selected={selected} aria-controls={panelId}
            tabIndex={selected ? 0 : -1} onClick={() => onChange(tab.value)} onKeyDown={(e) => onKey(e, i)}>
            {tab.label}
            {tab.count !== undefined && tab.count !== null && <>{" "}<span className="au-tab-count">{fmtCount(tab.count)}</span></>}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────── Barra de filtros ───────────── */

/** Busca à esquerda, seletores ao lado; à direita (`end`) a contagem de resultados e as ações secundárias. */
export function Toolbar({ children, end, label = "Filtros" }: { children: ReactNode; end?: ReactNode; label?: string }) {
  // A busca fica fora da linha dos filtros: no celular ela ocupa a largura toda e só os seletores deslizam de lado
  // (dentro da linha que desliza ela tinha largura fixa e cortava o texto de exemplo). No computador o grupo dos
  // filtros é `display: contents`, então a barra continua uma linha só.
  const items = Children.toArray(children);
  const search = items.filter((c) => isValidElement(c) && c.type === SearchInput);
  const filters = items.filter((c) => !(isValidElement(c) && c.type === SearchInput));
  return (
    <div className="au-toolbar" role="group" aria-label={label}>
      <div className="au-toolbar-main">
        {search}
        {filters.length > 0 && <div className="au-toolbar-filters">{filters}</div>}
      </div>
      {end && <div className="au-toolbar-end">{end}</div>}
    </div>
  );
}

export function ResultCount({ children }: { children: ReactNode }) {
  return <span className="au-toolbar-count" aria-live="polite">{children}</span>;
}

export function SearchInput({ value, onChange, placeholder, label, onSubmit }: {
  value: string; onChange: (value: string) => void; placeholder: string;
  /** Nome do campo para leitor de tela ("Buscar transação"). */
  label: string;
  onSubmit?: () => void;
}) {
  return (
    <span className="au-search">
      <Search aria-hidden />
      <input className="au-input" type="search" inputMode="search" autoComplete="off" spellCheck={false} aria-label={label} placeholder={placeholder} value={value}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && onSubmit) { e.preventDefault(); onSubmit(); } if (e.key === "Escape" && value) { e.stopPropagation(); onChange(""); } }} />
      {value && <button type="button" className="au-search-clear" aria-label="Limpar busca" onClick={() => onChange("")}><X aria-hidden /></button>}
    </span>
  );
}

export interface FilterOption<T extends string> { value: T; label: string }

/** Seletor compacto da barra. A primeira opção é a "sem filtro" ("Todos os métodos"). */
export function FilterSelect<T extends string>({ value, onChange, options, label, width }: {
  value: T; onChange: (value: T) => void; options: FilterOption<T>[]; label: string; width?: number;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger aria-label={label} className="au-select" data-set={options[0] && value !== options[0].value ? "true" : undefined} style={width ? { width } : undefined}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent collisionPadding={16}>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export interface SegmentOption<T extends string> { value: T; label: string; count?: number | string | null; /** Nome falado, quando difere do rótulo. */ name?: string }

/** Grupo de segmentos (uma escolha): no máximo um por barra, para situação. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: SegmentOption<T>[]; label?: string }) {
  return (
    <div className="au-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="au-seg-btn" aria-pressed={value === o.value} aria-label={o.name} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && o.count !== null && o.count !== "" && <>{" "}<span className="au-seg-count">{o.count}</span></>}
        </button>
      ))}
    </div>
  );
}

/* ───────────── Seller como filtro (busca no servidor) ───────────── */

/** Filtro por seller: busca por nome ou e-mail no servidor (`admin_search_sellers`), nunca numa lista já carregada. */
export function SellerFilter({ value, onChange }: { value: SellerHit | null; onChange: (seller: SellerHit | null) => void }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const listId = useId();
  const debounced = useDebouncedValue(term.trim());
  const ready = debounced.length >= SELLER_SEARCH_MIN;
  const q = useQuery({
    queryKey: ["admin-seller-search", debounced],
    enabled: open && ready,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_search_sellers" as never, { _query: debounced } as never);
      if (error) throw error;
      return parseSellers(data);
    },
  });
  const hits = q.data ?? [];
  const pick = (seller: SellerHit | null) => { onChange(seller); setOpen(false); setTerm(""); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="au-select" data-set={value ? "true" : undefined} aria-label={value ? `Seller: ${value.name}. Trocar` : "Filtrar por seller"}>
          <span>{value ? value.name : "Todos os sellers"}</span>
          <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={16} className="au-inbox">
        <span className="au-search" style={{ maxWidth: "none", minWidth: 0 }}>
          <Search aria-hidden />
          <input className="au-input" autoFocus autoComplete="off" spellCheck={false} role="combobox" aria-expanded={hits.length > 0} aria-controls={listId} aria-label="Buscar seller por nome ou e-mail"
            placeholder="Nome ou e-mail" value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { e.preventDefault(); pick(hits[0]); } }} />
        </span>
        <div id={listId} role="listbox" aria-label="Sellers encontrados" style={{ marginTop: 6 }}>
          {value && <button type="button" role="option" aria-selected={false} className="au-inbox-row" onClick={() => pick(null)}><span>Todos os sellers</span></button>}
          {!ready && <p className="au-inbox-none">Digite pelo menos {SELLER_SEARCH_MIN} letras.</p>}
          {ready && q.isFetching && <p className="au-inbox-none"><Loader2 className="au-spin mr-1.5 inline h-3.5 w-3.5" aria-hidden />Procurando</p>}
          {ready && q.isError && !q.isFetching && <p role="alert" className="au-inbox-none">Não foi possível buscar. <button type="button" className="au-link" onClick={() => void q.refetch()}>Tentar de novo</button></p>}
          {ready && !q.isFetching && !q.isError && q.data && hits.length === 0 && <p className="au-inbox-none">Nenhuma conta com "{debounced}".</p>}
          {hits.map((s) => (
            <button key={s.user_id} type="button" role="option" aria-selected={value?.user_id === s.user_id} className="au-inbox-row" onClick={() => pick(s)}>
              <span>{s.name}{s.email && <small>{s.email}</small>}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/* ───────────── Período ───────────── */

export interface AdminRange { from: Date; to: Date }

const LONG_LABEL: Record<string, string> = { today: "Hoje", yesterday: "Ontem", "7d": "7 dias", "14d": "14 dias", "30d": "30 dias", "40d": "40 dias", "90d": "90 dias", "180d": "180 dias", "365d": "1 ano" };

/** Nome do período: o do atalho quando o intervalo bate com um (do admin ou do seletor), senão as datas. */
export function rangeLabel(range: AdminRange, today: Date = todayInSaoPaulo()): string {
  const own = matchDatePreset(range, today);
  if (own) return LONG_LABEL[own];
  const picker = matchPreset(range.from, range.to, today);
  if (picker) return PERIOD_PRESETS.find((p) => p.id === picker)?.label ?? picker;
  return periodLabel({ presetId: null, from: range.from, to: range.to }, today);
}

/**
 * Período do cabeçalho: um botão com o período atual que abre o `PeriodPicker` (o mesmo do painel do seller:
 * atalhos, calendário, datas digitáveis, folha de baixo no celular). `compact={false}` em tela larga mostra os
 * atalhos em linha (só o painel da equipe usa).
 */
export function PeriodControl({ range, onChange, compact }: { range: AdminRange; onChange: (range: AdminRange) => void; compact?: boolean }) {
  const wide = useMinWidth(1280);
  const [open, setOpen] = useState(false);
  const today = todayInSaoPaulo();
  const active = matchDatePreset(range, today);
  const label = rangeLabel(range, today);
  const picker = (trigger: ReactNode) => (
    <PeriodPicker open={open} onOpenChange={setOpen} value={{ presetId: null, from: range.from, to: range.to }} onChange={(v) => onChange({ from: v.from, to: v.to })} align="end" side="bottom" trigger={trigger} />
  );
  if (!wide || compact) {
    return picker(
      <button type="button" className="au-btn au-period-btn" aria-label={`Período: ${label}. Escolher outro`}>
        <CalendarDays aria-hidden />
        <span>{label}</span>
        <ChevronDown aria-hidden style={{ width: 14, height: 14, opacity: .6 }} />
      </button>,
    );
  }
  return (
    <div role="group" aria-label="Período" className="au-period">
      {DATE_PRESETS.map((p) => (
        <button key={p.id} type="button" aria-pressed={active === p.id} onClick={() => onChange(presetRange(p.id, today))}>{p.label}</button>
      ))}
      {picker(
        <button type="button" aria-label={active ? "Escolher período personalizado" : `Período: ${label}. Escolher outro`} title="Período personalizado" data-on={active ? undefined : "true"}>
          <CalendarDays aria-hidden className="h-4 w-4" />
          {!active && <span className="whitespace-nowrap">{label}</span>}
        </button>,
      )}
    </div>
  );
}
