import "./admin.css";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Bell, ChevronRight, LogOut, Menu, Moon, Search, Sun, X, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { useMinWidth } from "@/hooks/useMinWidth";
import { holdHtmlClass } from "@/lib/htmlSkin";

export interface ShellNavItem { id: string; label: string; icon: LucideIcon }
export interface ShellNavSection { id: string; label: string; icon: LucideIcon; items: ShellNavItem[] }
export interface ShellSearchHit { id: string; label: string; section: string; icon: LucideIcon }
/** O que espera decisão: aparece como contagem no menu e como linha nos avisos. */
export interface ShellQueue { tabId: string; label: string; count: number; detail?: string }

export interface AdminShellProps {
  /** Etiqueta ao lado da marca ("admin", "equipe"). */
  tag: string;
  sections: ShellNavSection[];
  activeId: string;
  onNavigate: (id: string) => void;
  /** Busca de telas (por nome, seção e palavras-chave). */
  search: (query: string) => ShellSearchHit[];
  /** Atalhos da barra de baixo (abaixo de 1280px). O botão "Menu" entra sozinho. */
  tabbar: ShellNavItem[];
  queues: ShellQueue[];
  /** `false` enquanto as contagens não foram confirmadas (carregando ou falha): o aviso não diz "nada esperando". */
  queuesKnown: boolean;
  account: { name: string; email?: string | null };
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onLogout: () => void;
  /** Aviso fixo acima da página (falha de carga da casca). */
  notice?: ReactNode;
  scrollRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

const RECENT_KEY = "vp-admin-recent";
const readRecent = (): string[] => {
  try { const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(raw) ? raw.filter((x) => typeof x === "string").slice(0, 5) : []; } catch { return []; }
};
const isMac = () => typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || "");
const initialOf = (name: string) => (name.trim()[0] ?? "A").toUpperCase();
const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n.toLocaleString("pt-BR")} ${many}`);

/**
 * Casca do admin: menu lateral (marca, "Buscar tela", seções que abrem, contagens do que espera decisão e a conta no
 * pé) e a área de trabalho. Sem barra do topo: o cabeçalho é da página (`AdminPage`). Abaixo de 1280px o menu vira
 * gaveta e entra a barra de baixo. Serve o admin e pode servir o painel da equipe e o do sócio.
 */
export function AdminShell(p: AdminShellProps) {
  // A classe do <html> entra antes da primeira pintura: os tokens e os portais do admin dependem dela.
  useLayoutEffect(() => holdHtmlClass("vp-admin"), []);
  const desktop = useMinWidth(1280);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const searchRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const listId = useId();

  const activeSection = useMemo(() => p.sections.find((s) => s.items.some((i) => i.id === p.activeId)) ?? p.sections[0], [p.sections, p.activeId]);
  // Seções abertas: a da tela atual abre sozinha; as outras só abrem e fecham (navegar é clicar na tela).
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(activeSection ? [activeSection.id] : []));
  // Última tela aberta em cada seção: ao reabrir a seção, ela aparece marcada.
  const lastBySection = useRef<Record<string, string>>({});
  if (activeSection) lastBySection.current[activeSection.id] = p.activeId;
  const activeSectionId = activeSection?.id;
  useEffect(() => { if (activeSectionId) setOpenSections((prev) => (prev.has(activeSectionId) ? prev : new Set(prev).add(activeSectionId))); }, [activeSectionId]);
  useEffect(() => {
    setRecent((prev) => {
      const next = [p.activeId, ...prev.filter((id) => id !== p.activeId)].slice(0, 5);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* sem armazenamento: a lista vale só nesta visita */ }
      return next;
    });
  }, [p.activeId]);

  const countOf = useCallback((id: string) => p.queues.find((q) => q.tabId === id)?.count ?? 0, [p.queues]);
  const waiting = p.queues.filter((q) => q.count > 0);

  const go = (id: string) => { p.onNavigate(id); setMenuOpen(false); setQuery(""); setListOpen(false); searchRef.current?.blur(); };

  const allItems = useMemo(() => p.sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s.label }))), [p.sections]);
  const hits: ShellSearchHit[] = query.trim()
    ? p.search(query).slice(0, 8)
    : recent.filter((id) => id !== p.activeId).map((id) => allItems.find((i) => i.id === id)).filter((i): i is ShellSearchHit => !!i).slice(0, 4);
  const showList = listOpen && (query.trim().length > 0 || hits.length > 0);
  useEffect(() => { setCursor(0); }, [query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!window.matchMedia("(min-width: 1280px)").matches) setMenuOpen(true);
        window.setTimeout(() => { searchRef.current?.focus(); searchRef.current?.select(); }, 60);
      }
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Gaveta: abre com o foco no botão de fechar e devolve o foco a quem abriu.
  useEffect(() => {
    if (menuOpen) { wasOpen.current = true; closeRef.current?.focus(); }
    else if (wasOpen.current) { wasOpen.current = false; openerRef.current?.focus(); }
  }, [menuOpen]);
  useEffect(() => { if (desktop) setMenuOpen(false); }, [desktop]);

  const themeLabel = p.theme === "dark" ? "Claro" : "Escuro";
  const drawerHidden = !desktop && !menuOpen;

  return (
    <div className="au-root au-shell" data-menu={menuOpen ? "open" : undefined}>
      {menuOpen && <button type="button" className="au-scrim" aria-label="Fechar o menu" tabIndex={-1} onClick={() => setMenuOpen(false)} />}

      <div className="au-menu" id="au-menu" {...(drawerHidden ? ({ inert: "" } as object) : {})}>
        <div className="au-menu-head">
          <VenxpayLogo size={28} />
          <span className="au-wordmark">vempra<b>pay</b></span>
          <span className="au-menu-tag">{p.tag}</span>
          <button ref={closeRef} type="button" className="au-menu-close" aria-label="Fechar o menu" onClick={() => setMenuOpen(false)}><X aria-hidden className="h-5 w-5" /></button>
        </div>

        <div className="au-jump">
          <Search aria-hidden />
          <input ref={searchRef} className="au-jump-input" type="search" autoComplete="off" spellCheck={false} placeholder="Buscar tela" aria-label="Buscar tela do painel"
            role="combobox" aria-expanded={showList} aria-controls={listId} aria-activedescendant={showList && hits[cursor] ? `${listId}-${hits[cursor].id}` : undefined}
            value={query} onChange={(e) => { setQuery(e.target.value); setListOpen(true); }} onFocus={() => setListOpen(true)}
            onBlur={() => window.setTimeout(() => setListOpen(false), 140)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setListOpen(true); setCursor((c) => (hits.length ? (c + 1) % hits.length : 0)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => (hits.length ? (c - 1 + hits.length) % hits.length : 0)); }
              if (e.key === "Enter") { e.preventDefault(); const hit = hits[cursor] ?? hits[0]; if (hit) go(hit.id); }
              if (e.key === "Escape") { e.stopPropagation(); if (query) setQuery(""); else (e.target as HTMLInputElement).blur(); }
            }} />
          <kbd className="au-kbd" aria-hidden>{isMac() ? "⌘K" : "Ctrl K"}</kbd>
          {showList && (
            <div id={listId} role="listbox" aria-label={query.trim() ? "Telas encontradas" : "Telas abertas há pouco"} className="au-jump-list">
              {hits.length === 0 ? <p className="au-jump-none">Nenhuma tela com "{query.trim()}".</p> : hits.map((hit, i) => (
                <button key={hit.id} id={`${listId}-${hit.id}`} type="button" role="option" aria-selected={i === cursor} className="au-jump-hit" tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setCursor(i)} onClick={() => go(hit.id)}>
                  <hit.icon aria-hidden className="h-4 w-4 shrink-0 opacity-60" /><span>{hit.label}</span><small>{hit.section}</small>
                </button>
              ))}
            </div>
          )}
        </div>

        <nav className="au-nav" aria-label="Telas do painel">
          <ul>
            {p.sections.map((sec) => {
              const expanded = openSections.has(sec.id);
              const total = sec.items.reduce((n, i) => n + countOf(i.id), 0);
              return (
                <li key={sec.id} className="au-nav-sec">
                  <button type="button" className="au-nav-sec-btn" aria-expanded={expanded} aria-controls={`au-nav-${sec.id}`}
                    onClick={() => setOpenSections((prev) => { const next = new Set(prev); if (next.has(sec.id)) next.delete(sec.id); else next.add(sec.id); return next; })}>
                    <sec.icon aria-hidden strokeWidth={2} />
                    <span>{sec.label}</span>
                    {!expanded && total > 0 && <span className="au-nav-count" aria-label={`${plural(total, "item esperando", "itens esperando")} decisão`}>{total > 99 ? "99+" : total}</span>}
                    <ChevronRight aria-hidden className="au-nav-chev" />
                  </button>
                  {expanded && (
                    <ul id={`au-nav-${sec.id}`} className="au-nav-items">
                      {sec.items.map((item) => {
                        const current = item.id === p.activeId;
                        const n = countOf(item.id);
                        const last = !current && lastBySection.current[sec.id] === item.id;
                        return (
                          <li key={item.id}>
                            <button type="button" className="au-nav-item" aria-current={current ? "page" : undefined} data-last={last ? "true" : undefined} onClick={() => go(item.id)}>
                              <span>{item.label}</span>
                              {n > 0 && <span className="au-nav-count" aria-label={`${plural(n, "esperando", "esperando")} decisão`}>{n > 99 ? "99+" : n}</span>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="au-menu-foot">
          <div className="au-me">
            <span className="au-me-mark" aria-hidden>{initialOf(p.account.name)}</span>
            <span className="au-me-text"><b>{p.account.name}</b>{p.account.email && <span title={p.account.email}>{p.account.email}</span>}</span>
          </div>
          <div className="au-me-acts">
            <button type="button" className="au-me-act" onClick={p.onToggleTheme} aria-label={`Mudar para o tema ${themeLabel.toLowerCase()}`}>
              {p.theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}<span>{themeLabel}</span>
            </button>
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="au-me-act" aria-label={waiting.length ? `Avisos: ${plural(waiting.reduce((n, q) => n + q.count, 0), "item espera", "itens esperam")} decisão` : "Avisos"}>
                  <Bell aria-hidden /><span>Avisos</span>{waiting.length > 0 && <i aria-hidden />}
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" collisionPadding={12} className="au-inbox">
                <h3>Esperando decisão</h3>
                {!p.queuesKnown && waiting.length === 0 ? <p className="au-inbox-none">Ainda não deu para conferir as filas.</p>
                  : waiting.length === 0 ? <p className="au-inbox-none">Nada esperando decisão agora.</p>
                    : waiting.map((q) => (
                      <button key={q.tabId} type="button" className="au-inbox-row" onClick={() => go(q.tabId)}>
                        <span>{q.label}{q.detail && <small>{q.detail}</small>}</span>
                        <span className="au-nav-count">{q.count > 99 ? "99+" : q.count}</span>
                      </button>
                    ))}
              </PopoverContent>
            </Popover>
            <button type="button" className="au-me-act" onClick={p.onLogout} aria-label="Sair do painel"><LogOut aria-hidden /><span>Sair</span></button>
          </div>
        </div>
      </div>

      <main className="au-main">
        <div className="au-scroll" ref={p.scrollRef} data-admin-scroll>
          {p.notice && <div className="au-shell-notice">{p.notice}</div>}
          {p.children}
        </div>
        <nav className="au-tabbar" aria-label="Atalhos do painel">
          {p.tabbar.map((item) => {
            const active = item.id === p.activeId;
            const n = countOf(item.id);
            return (
              <button key={item.id} type="button" className="au-tabbar-item" aria-current={active ? "page" : undefined} data-active={active ? "true" : undefined} onClick={() => go(item.id)}>
                <item.icon aria-hidden strokeWidth={active ? 2.4 : 2} />
                <span>{item.label}</span>
                {n > 0 && <i aria-label={`${plural(n, "esperando", "esperando")} decisão`}>{n > 99 ? "99+" : n}</i>}
              </button>
            );
          })}
          <button ref={openerRef} type="button" className="au-tabbar-item" aria-label="Abrir o menu com todas as telas" aria-expanded={menuOpen} aria-controls="au-menu"
            data-active={!p.tabbar.some((i) => i.id === p.activeId) ? "true" : undefined} onClick={() => setMenuOpen(true)}>
            <Menu aria-hidden /><span>Menu</span>
          </button>
        </nav>
      </main>
    </div>
  );
}

/** Tela de espera e de falha antes de a casca abrir (uma só, no lugar das duas de antes). */
export function ShellGate({ title, text, busy, actions }: { title?: string; text?: string; busy?: boolean; actions?: ReactNode }) {
  return (
    <div className="au-root au-gate" role={busy ? "status" : "alert"}>
      <div className="au-gate-box">
        <VenxpayLogo size={40} />
        {title && <h1>{title}</h1>}
        {text && <p>{text}</p>}
        {actions && <div style={{ display: "flex", gap: 8, marginTop: 4 }}>{actions}</div>}
      </div>
    </div>
  );
}
