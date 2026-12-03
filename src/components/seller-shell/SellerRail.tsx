import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronRight, Pin, PinOff } from "lucide-react";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { prefetchRoute } from "@/lib/routePrefetch";
import { useSupportUnread } from "@/hooks/useSupportUnread";
import { cn } from "@/lib/utils";
import { SELLER_EXTRA, SELLER_NAV, isSectionActive } from "./navConfig";

const PIN_KEY = "vp-rail-pinned";
/** O menu vem fixado; quem soltar fica com ele recolhido neste aparelho. */
export function railPinned(): boolean {
  try { return localStorage.getItem(PIN_KEY) !== "0"; } catch { return true; }
}

/** Quanto o mouse precisa ficar em cima para abrir, e quanto tempo o menu espera depois que ele sai. */
const OPEN_MS = 70;
const CLOSE_MS = 260;

/**
 * Navegação lateral do painel (desktop), na identidade do cadastro.
 * A seção ativa vira um mini-logo (quadrado verde, ícone branco) e abre seus atalhos.
 * Clicar na seção aberta recolhe os atalhos (sem sair da página); clicar de novo abre. Ir para outra seção
 * (pelo menu ou por um botão de página) abre a de destino e fecha a anterior.
 *
 * O menu pode ficar fixado (como sempre foi) ou solto. Solto, ele vira uma faixa só com os ícones e a página ganha
 * a largura; passar o mouse (ou chegar nele pelo teclado, ou tocar) abre o menu inteiro POR CIMA da página, sem
 * empurrar nada. Os ícones ficam exatamente no mesmo lugar nos dois estados: só os nomes aparecem e somem.
 */
export function SellerRail() {
  const { pathname, search } = useLocation();
  const here = pathname + search;
  const supportUnread = useSupportUnread();

  const activeId = SELLER_NAV.find((s) => isSectionActive(pathname, s))?.id ?? null;
  const [openId, setOpenId] = useState<string | null>(activeId);
  useEffect(() => { setOpenId(activeId); }, [activeId]);

  const [pinned, setPinned] = useState(railPinned);
  /** Aberto de passagem (mouse em cima, foco do teclado ou toque), quando o menu está solto. */
  const [peek, setPeek] = useState(false);
  const open = pinned || peek;

  const aside = useRef<HTMLElement>(null);
  const timer = useRef<number>();
  const hovering = useRef(false);
  const byTouch = useRef(false);
  const swallowClick = useRef(false);
  const peekRef = useRef(peek); peekRef.current = peek;

  /** Há uma abertura agendada. Fica separado do timer porque o mesmo timer também serve para fechar. */
  const opening = useRef(false);
  const later = (run: () => void, ms: number) => { window.clearTimeout(timer.current); opening.current = false; timer.current = window.setTimeout(run, ms); };
  const focusInside = () => {
    const el = document.activeElement;
    return !!el && !!aside.current?.contains(el) && (el as HTMLElement).matches?.(":focus-visible");
  };
  const closeSoon = () => later(() => { if (!hovering.current && !focusInside()) setPeek(false); }, CLOSE_MS);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    hovering.current = true;
    if (pinned || peekRef.current) { window.clearTimeout(timer.current); opening.current = false; return; }
    // Só abre se o mouse ficar: quem só atravessa a faixa não vê o menu piscar.
    if (opening.current) return;
    later(() => { opening.current = false; if (hovering.current) { byTouch.current = false; setPeek(true); } }, OPEN_MS);
    opening.current = true;
  };
  const onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    hovering.current = false;
    window.clearTimeout(timer.current); opening.current = false;
    if (!pinned) closeSoon();
  };
  // No toque não existe "passar o mouse": o primeiro toque na faixa só abre o menu.
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || pinned || peekRef.current) return;
    byTouch.current = true;
    swallowClick.current = true;
    setPeek(true);
  };

  // Solto e aberto: tocar fora, apertar Esc ou a janela perder o foco recolhe.
  useEffect(() => {
    if (pinned || !peek) return;
    const outside = (e: Event) => { if (!aside.current?.contains(e.target as Node)) { hovering.current = false; setPeek(false); } };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (aside.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      hovering.current = false;
      setPeek(false);
    };
    const onBlur = () => { hovering.current = false; setPeek(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [pinned, peek]);

  // No toque, escolher uma página fecha o menu (com o mouse ele fecha quando o mouse sai).
  useEffect(() => { if (byTouch.current) { byTouch.current = false; setPeek(false); } }, [here]);

  const togglePin = useCallback(() => {
    setPinned((was) => {
      const next = !was;
      try { localStorage.setItem(PIN_KEY, next ? "1" : "0"); } catch { /* sem armazenamento: vale só nesta visita */ }
      // Ao soltar, o menu continua aberto enquanto o mouse estiver nele e recolhe quando sair.
      if (!next) setPeek(true);
      return next;
    });
  }, []);

  return (
    <div className="vp-rail-slot" data-pinned={pinned} data-open={open}>
      <aside
        ref={aside}
        className="vp-rail"
        aria-label="Menu principal"
        data-open={open}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onPointerDown={onPointerDown}
        onClickCapture={(e) => { if (swallowClick.current) { swallowClick.current = false; e.preventDefault(); e.stopPropagation(); } }}
        onFocusCapture={(e) => { if (!pinned && (e.target as HTMLElement).matches?.(":focus-visible")) { window.clearTimeout(timer.current); opening.current = false; setPeek(true); } }}
        onBlurCapture={() => { if (!pinned) closeSoon(); }}
      >
        <div className="vp-rail-inner">
          <div className="flex h-[84px] shrink-0 items-center pl-5 pr-4">
            <Link to="/dashboard" className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label="Vemprapay — início">
              <VenxpayLogo size={36} />
              <span className="vp-rail-fade font-heading text-[21px] font-extrabold tracking-[-0.04em] text-foreground">
                vempra<span className="text-primary">pay</span>
              </span>
            </Link>
            <button
              type="button"
              onClick={togglePin}
              aria-pressed={pinned}
              aria-label={pinned ? "Soltar o menu" : "Fixar o menu aberto"}
              title={pinned ? "Soltar o menu: ele recolhe e abre ao passar o mouse" : "Fixar o menu aberto"}
              tabIndex={open ? 0 : -1}
              className="vp-rail-fade vp-rail-pin"
            >
              {pinned ? <PinOff className="h-[17px] w-[17px]" aria-hidden /> : <Pin className="h-[17px] w-[17px]" aria-hidden />}
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-3.5 pb-4 [scrollbar-width:none]" aria-label="Seções">
            <ul className="space-y-1">
              {SELLER_NAV.map((s) => {
                const active = isSectionActive(pathname, s);
                const expanded = !!s.links && openId === s.id;
                const chevron = s.links && <ChevronRight aria-hidden className={cn("vp-rail-fade h-4 w-4 opacity-40 transition-transform duration-200", expanded && "rotate-90 opacity-70")} />;
                const inner = (
                  <>
                    <span className="vp-nav-chip"><s.icon className="h-[18px] w-[18px]" strokeWidth={2.1} /></span>
                    <span className="vp-rail-fade flex-1 truncate">{s.label}</span>
                    {chevron}
                  </>
                );
                return (
                  <li key={s.id}>
                    {s.links && active ? (
                      <button type="button" data-active={active} aria-expanded={expanded} aria-controls={`nav-${s.id}`} onClick={() => setOpenId(expanded ? null : s.id)} className="vp-nav w-full text-left">
                        {inner}
                      </button>
                    ) : (
                      <Link to={s.url} data-active={active} aria-current={active ? "page" : undefined} onMouseEnter={() => prefetchRoute(s.url)} onClick={() => setOpenId(s.id)} className="vp-nav">
                        {inner}
                      </Link>
                    )}

                    {expanded && s.links && (
                      // A linha fica bem embaixo do ícone: com o menu recolhido, ela e os pontos continuam à vista
                      // (quantas páginas a seção tem e em qual a pessoa está) e nada muda de lugar ao abrir.
                      <ul id={`nav-${s.id}`} className="vp-rail-sub mb-2 ml-[23px] mt-1 space-y-0.5 border-l-2 border-border pl-4">
                        {s.links.map((l) => {
                          const current = here === l.url;
                          if (l.soon) {
                            return (
                              <li key={l.url} className="relative">
                                <span aria-hidden className="absolute left-[-21px] top-1/2 h-[7px] w-[7px] -translate-y-1/2 rounded-full bg-border ring-4 ring-card" />
                                <span aria-disabled="true" className="vp-rail-fade flex cursor-not-allowed items-center gap-2 py-1.5 pr-2 text-[13px] font-medium text-muted-foreground/60">
                                  {l.title}
                                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Em breve</span>
                                </span>
                              </li>
                            );
                          }
                          return (
                            <li key={l.url} className="relative">
                              <span aria-hidden className={cn("absolute left-[-21px] top-1/2 h-[7px] w-[7px] -translate-y-1/2 rounded-full ring-4 ring-card transition-colors", current ? "bg-primary" : "bg-border")} />
                              <Link
                                to={l.url}
                                onMouseEnter={() => prefetchRoute(l.url.split("?")[0])}
                                aria-current={current ? "page" : undefined}
                                className={cn(
                                  "vp-rail-fade block rounded-lg py-1.5 pr-2 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                  current ? "font-bold text-foreground" : "font-medium text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {l.title}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="my-4 h-px bg-border" />
            <ul className="space-y-0.5">
              {SELLER_EXTRA.map((i) => {
                const unread = i.url === "/suporte" ? supportUnread : 0;
                return (
                  <li key={i.url}>
                    <Link to={i.url} data-active={pathname.startsWith(i.url)} onMouseEnter={() => prefetchRoute(i.url)} className="vp-nav vp-nav-sm">
                      <span className="vp-nav-chip relative">
                        <i.icon className="h-[16px] w-[16px]" strokeWidth={2.1} />
                        {unread > 0 && <span aria-hidden className="vp-rail-dot" />}
                      </span>
                      <span className="vp-rail-fade flex-1">{i.label}</span>
                      {unread > 0 && (
                        <span aria-label={`${unread} ${unread === 1 ? "resposta nova" : "respostas novas"}`} className="vp-rail-fade grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold tabular-nums text-primary-foreground">{unread}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Em tela baixa o card some: com uma seção aberta ele cobriria Premiações/Minha conta/Suporte. */}
          <div className="vp-rail-fade shrink-0 p-3.5 pt-0 [@media(max-height:820px)]:hidden">
            <Link to="/vendas/link-pagamento" tabIndex={open ? 0 : -1} className="vp-promo group block p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card">
              <p className="font-heading text-[18px] font-extrabold leading-[1.15] tracking-[-0.03em]">Cobre em segundos.</p>
              <p className="mt-1.5 text-[13px] leading-snug text-white/80">Pix ou cartão, direto de um link.</p>
              <span className="mt-4 inline-flex h-9 items-center rounded-full bg-white px-4 text-[13px] font-bold text-[hsl(157_100%_21%)] transition-transform group-hover:-translate-y-0.5">
                Criar link de pagamento
              </span>
            </Link>
          </div>
        </div>
      </aside>
      <span aria-hidden className="vp-rail-shade" />
    </div>
  );
}
