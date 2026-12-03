import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Clock3, CornerDownLeft, LoaderCircle, Package, Receipt, Search, X, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { cn, deriveTransactionStatus, formatCurrency } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { dialogBox } from "@/components/seller-ui/form";
import { txStatusMeta, whenLabel } from "@/components/seller-ui/txMeta";
import { SEARCH_PAGES, filterPages, normalizeText, productStatusLabel, sanitizeTerm } from "./globalSearch";

interface Item {
  id: string;
  title: string;
  desc?: string;
  /** Valor à direita (preço ou valor da venda). */
  meta?: string;
  href: string;
  icon: LucideIcon;
}
interface Group { label: string; items: Item[] }

const REMOTE_MIN_CHARS = 2;
const REMOTE_LIMIT = 5;
const PAGES_WHEN_TYPING = 5;
const LIST_ID = "global-search-list";
const RECENT_KEY = "vp-search-recent";
const RECENT_MAX = 4;

/** As últimas páginas abertas pela busca neste aparelho (só o endereço; o resto vem do menu). */
function readRecent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, RECENT_MAX) : []; } catch { return []; }
}
function pushRecent(href: string) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([href, ...readRecent().filter((h) => h !== href)].slice(0, RECENT_MAX))); } catch { /* sem armazenamento: sem recentes */ }
}

/** Destaca no texto o trecho que a pessoa digitou (sem ligar para acento ou maiúscula). */
function Marked({ text, query }: { text: string; query: string }) {
  const q = normalizeText(query);
  const at = q.length >= 2 ? normalizeText(text).indexOf(q) : -1;
  // A posição só vale se tirar os acentos não mudou o tamanho do texto.
  if (at < 0 || normalizeText(text).length !== text.trim().length) return <>{text}</>;
  const start = at + (text.length - text.trimStart().length);
  return <>{text.slice(0, start)}<mark className="rounded-[4px] bg-primary/20 px-px text-inherit">{text.slice(start, start + q.length)}</mark>{text.slice(start + q.length)}</>;
}

/**
 * Busca global (Ctrl-K). Páginas respondem na hora (vêm do menu do painel); produtos e vendas
 * são buscados no servidor a partir de 2 letras, só os do próprio seller.
 */
export function GlobalSearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [products, setProducts] = useState<Item[]>([]);
  const [sales, setSales] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [remoteFailed, setRemoteFailed] = useState(false);

  const term = sanitizeTerm(query);
  const typing = query.trim().length > 0;
  const remoteActive = term.length >= REMOTE_MIN_CHARS;

  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (!open) { setQuery(""); setSelected(0); } else setRecent(readRecent());
  }, [open]);

  useEffect(() => {
    if (!open || !user?.id || !remoteActive) {
      requestRef.current += 1;
      setProducts([]); setSales([]); setLoading(false); setRemoteFailed(false);
      return;
    }
    const id = ++requestRef.current;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const pattern = `%${term}%`;
        const [prod, tx] = await Promise.all([
          supabase.from("products").select("id, name, price, status").eq("user_id", user.id).is("deleted_at", null).ilike("name", pattern).order("created_at", { ascending: false }).limit(REMOTE_LIMIT),
          supabase.from("transactions").select("id, customer_name, customer_email, amount, status, payment_method, created_at, pix_expires_at").eq("user_id", user.id).or(`customer_name.ilike.${pattern},customer_email.ilike.${pattern}`).order("created_at", { ascending: false }).limit(REMOTE_LIMIT),
        ]);
        if (id !== requestRef.current) return;

        setProducts((prod.data ?? []).map((p) => ({
          id: `product:${p.id}`,
          title: p.name,
          desc: productStatusLabel(p.status) || undefined,
          meta: formatCurrency(Number(p.price)),
          href: `/vendas/produtos?q=${encodeURIComponent(p.name)}`,
          icon: Package,
        })));
        setSales((tx.data ?? []).map((t) => {
          const who = t.customer_name || t.customer_email || "Venda sem identificação";
          const status = txStatusMeta(deriveTransactionStatus(t)).label;
          return {
            id: `sale:${t.id}`,
            title: who,
            desc: [t.customer_name ? t.customer_email : null, status, whenLabel(t.created_at)].filter(Boolean).join(" · "),
            meta: formatCurrency(Number(t.amount)),
            href: `/vendas?search=${encodeURIComponent(t.customer_email || t.customer_name || "")}`,
            icon: Receipt,
          };
        }));
        setRemoteFailed(!!prod.error || !!tx.error);
      } catch {
        if (id !== requestRef.current) return;
        setProducts([]); setSales([]); setRemoteFailed(true);
      } finally {
        if (id === requestRef.current) setLoading(false);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, user?.id, remoteActive, term]);

  const groups = useMemo<Group[]>(() => {
    const asItem = (p: (typeof SEARCH_PAGES)[number], prefix = ""): Item => ({ id: prefix + p.id, title: p.title, desc: p.desc, href: p.href, icon: p.icon });
    if (!typing) {
      const bySection = new Map<string, Item[]>();
      for (const p of SEARCH_PAGES) {
        const list = bySection.get(p.section) ?? [];
        list.push(asItem(p));
        bySection.set(p.section, list);
      }
      const last = recent.map((href) => SEARCH_PAGES.find((p) => p.href === href)).filter((p): p is (typeof SEARCH_PAGES)[number] => !!p);
      return [
        ...(last.length > 0 ? [{ label: "Abertas há pouco", items: last.map((p) => ({ ...asItem(p, "recent:"), icon: Clock3 })) }] : []),
        ...[...bySection].map(([label, items]) => ({ label, items })),
      ];
    }
    const pages = filterPages(SEARCH_PAGES, query, PAGES_WHEN_TYPING).map((p) => asItem(p));
    // Com duas letras ou mais dá para levar o termo direto para as listas, que têm filtros e todas as páginas de resultado.
    const everywhere: Item[] = remoteActive ? [
      { id: "all:sales", title: `Procurar “${term}” em todas as vendas`, href: `/vendas?search=${encodeURIComponent(term)}`, icon: Receipt },
      { id: "all:products", title: `Procurar “${term}” nos produtos`, href: `/vendas/produtos?q=${encodeURIComponent(term)}`, icon: Package },
    ] : [];
    return [
      { label: "Páginas", items: pages },
      { label: "Produtos", items: products },
      { label: "Vendas", items: sales },
      { label: "Ir para a lista", items: everywhere },
    ].filter((g) => g.items.length > 0);
  }, [typing, query, products, sales, recent, remoteActive, term]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = flat.length === 0 ? -1 : Math.min(selected, flat.length - 1);

  useEffect(() => {
    if (active < 0) return;
    if (active === 0) { listRef.current?.scrollTo?.({ top: 0 }); return; }
    document.getElementById(`global-search-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const go = useCallback((href: string) => {
    if (SEARCH_PAGES.some((p) => p.href === href)) pushRecent(href);
    onOpenChange(false);
    navigate(href);
  }, [navigate, onOpenChange]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" && flat.length > 0) { e.preventDefault(); setSelected((active + 1) % flat.length); }
    else if (e.key === "ArrowUp" && flat.length > 0) { e.preventDefault(); setSelected((active - 1 + flat.length) % flat.length); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); go(flat[active].href); }
  };

  const found = groups.filter((g) => g.label !== "Ir para a lista").reduce((n, g) => n + g.items.length, 0);
  const waiting = loading && remoteActive && found === 0;
  const empty = typing && found === 0 && !loading;
  let index = -1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={dialogBox("lg", "vp-search h-[min(560px,84dvh)] [&>button]:hidden")}
        onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus(); }}
      >
        <DialogTitle className="sr-only">Busca</DialogTitle>
        <DialogDescription className="sr-only">Procure páginas, produtos e vendas. Use as setas para escolher e Enter para abrir.</DialogDescription>

        <label className="flex h-[66px] shrink-0 items-center gap-3.5 border-b border-border pl-6 pr-4">
          <span className="sr-only">Buscar páginas, produtos e vendas</span>
          {loading
            ? <LoaderCircle aria-hidden className="h-5 w-5 shrink-0 animate-spin text-primary" />
            : <Search aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />}
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={LIST_ID}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `global-search-opt-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
            onKeyDown={onKeyDown}
            placeholder="Buscar páginas, produtos e vendas"
            className="vp-search-input"
          />
          {query ? (
            <button type="button" onClick={() => { setQuery(""); setSelected(0); inputRef.current?.focus(); }} aria-label="Limpar busca" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              <X className="h-[18px] w-[18px]" />
            </button>
          ) : (
            <button type="button" onClick={() => onOpenChange(false)} aria-label="Fechar busca" className="vp-search-key shrink-0">Esc</button>
          )}
        </label>

        <div ref={listRef} id={LIST_ID} role="listbox" aria-label="Resultados" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-2.5 [scrollbar-width:thin]">
          {empty && (
            <div className="px-3.5 pb-1 pt-5">
              <p className="text-[15px] font-bold text-foreground">Nada encontrado para “{query.trim()}”</p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-muted-foreground">Procure pelo nome de um produto, pelo nome ou e-mail de um cliente, ou por uma página, como saques ou cupons.</p>
            </div>
          )}

          {waiting && (
            <div aria-hidden className="space-y-1.5 px-1 pt-4">
              {[0, 1, 2].map((n) => <div key={n} className="vp-skel h-[48px] rounded-[14px]" />)}
            </div>
          )}

          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label}>
              <p className="px-3.5 pb-1.5 pt-4 text-[12.5px] font-semibold text-muted-foreground">{g.label}</p>
              {g.items.map((item) => {
                index += 1;
                const i = index;
                const on = i === active;
                const Icon = item.icon;
                const jump = item.id.startsWith("all:");
                return (
                  <button
                    key={item.id}
                    id={`global-search-opt-${i}`}
                    type="button"
                    role="option"
                    aria-selected={on}
                    aria-label={[item.title, item.desc, item.meta].filter(Boolean).join(", ")}
                    tabIndex={-1}
                    onClick={() => go(item.href)}
                    onMouseMove={() => { if (!on) setSelected(i); }}
                    className="vp-search-row"
                  >
                    <span className="vp-menu-chip"><Icon aria-hidden strokeWidth={2.1} /></span>
                    <span className="flex min-w-0 flex-1 items-baseline gap-2.5">
                      <span className="truncate text-[14.5px] font-semibold tracking-[-0.005em] text-foreground">{jump ? item.title : <Marked text={item.title} query={query} />}</span>
                      {item.desc && <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{item.desc}</span>}
                    </span>
                    {item.meta && <span className="shrink-0 text-[13.5px] font-bold tabular-nums text-foreground">{item.meta}</span>}
                    {jump
                      ? <ArrowRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                      : <CornerDownLeft aria-hidden className={cn("hidden h-4 w-4 shrink-0 text-muted-foreground transition-opacity sm:block", on ? "opacity-100" : "opacity-0")} />}
                  </button>
                );
              })}
            </div>
          ))}

          {remoteFailed && remoteActive && !loading && (
            <p role="status" className="mx-2.5 mt-3 rounded-[14px] bg-warning/15 px-4 py-3 text-[13px] font-medium leading-snug text-foreground">
              Não deu para buscar produtos e vendas agora. As páginas continuam funcionando.
            </p>
          )}
        </div>

        <p role="status" aria-live="polite" className="sr-only">
          {typing && !loading ? (found === 0 ? "Nenhum resultado" : `${found} ${found === 1 ? "resultado" : "resultados"}`) : ""}
        </p>

        <div className="hidden h-[46px] shrink-0 items-center gap-5 border-t border-border px-5 text-[12.5px] text-muted-foreground sm:flex">
          <Hint keys={["↑", "↓"]} label="escolher" />
          <Hint keys={["Enter"]} label="abrir" />
          <span className="ml-auto">{typing ? "Produtos e vendas da sua conta" : "Digite para achar produtos e vendas"}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Hint({ keys, label }: { keys: string[]; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      {keys.map((k) => (
        <kbd key={k} className="vp-search-key">{k}</kbd>
      ))}
      <span>{label}</span>
    </span>
  );
}
