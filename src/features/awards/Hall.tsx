import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "framer-motion";
import { Check, ChevronLeft, ChevronRight, CircleHelp, Flag, Gift, Package, Play, Share2, Target, Truck, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Dust } from "./Dust";
import { PieceArt } from "./PieceArt";
import type { AwardItem } from "./awards-data";
import { claimHeadline, goalPercent, maskedBRL, railFraction, spokenBRL, type PieceState } from "./awardMeta";

/**
 * A sala das premiações, dentro do popup de tela cheia: um palco de cinema, sempre escuro.
 * À direita a peça escolhida, grande, debaixo do holofote; à esquerda o nome dela e o que fazer agora
 * (quanto falta, resgatar ou o andamento do pedido); embaixo a prateleira com todas as peças e a linha
 * acesa até onde o faturamento chegou. As regras (situação da peça, valores, travas de resgate) vêm prontas da página.
 */
export interface HallProps {
  awards: AwardItem[];
  index: number;
  onSelect: (index: number) => void;
  revenue: number;
  revenueKnown: boolean;
  claimsKnown: boolean;
  hidden: boolean;
  unlocked: number;
  states: PieceState[];
  /** A sala só acende depois que a abertura chega à cena final (ou de cara, sem abertura). */
  show: boolean;
  /** Quantos pedidos de resgate a conta tem (aparece no botão "Seus resgates"). */
  claimsCount: number;
  onClaim: (award: AwardItem) => void;
  onShare: (award: AwardItem, state: PieceState) => void;
  /** Abre os bastidores do popup: os resgates ou as regras. */
  onBackstage: (section: "resgates" | "regras") => void;
  onClose: () => void;
  /** "Rever abertura"; ausente quando não há como tocar. */
  onReplay?: () => void;
  /** Avisos da página (falha ao conferir, peça liberada), mostrados logo abaixo do topo. */
  notice?: ReactNode;
}

function Chip({ children, tone }: { children: ReactNode; tone: "glow" | "dim" }) {
  return <span className="gl-chip" data-tone={tone}>{children}</span>;
}

export function stateLabel(state: PieceState): string {
  switch (state.kind) {
    case "ready": return "Pronta para resgate";
    case "active": return "Resgate em andamento";
    case "delivered": return "Entregue";
    case "cancelled": return "Resgate cancelado";
    default: return "A conquistar";
  }
}

function stateChip(state: PieceState) {
  const label = stateLabel(state);
  switch (state.kind) {
    case "ready": return <Chip tone="glow"><Gift aria-hidden />{label}</Chip>;
    case "active": return <Chip tone="glow"><Truck aria-hidden />{label}</Chip>;
    case "delivered": return <Chip tone="glow"><Check aria-hidden />{label}</Chip>;
    case "cancelled": return <Chip tone="dim">{label}</Chip>;
    default: return <Chip tone="dim"><Target aria-hidden />{label}</Chip>;
  }
}

/** O que importa agora para a peça escolhida: quanto falta, o botão de resgatar ou o andamento do pedido. */
function Action({ award, state, revenue, revenueKnown, claimsKnown, hidden, onClaim, onTrack }: {
  award: AwardItem; state: PieceState; revenue: number; revenueKnown: boolean; claimsKnown: boolean; hidden: boolean;
  onClaim: () => void; onTrack: () => void;
}) {
  const missing = Math.max(award.value - revenue, 0);
  const pct = goalPercent(award.value, revenue);
  const canClaim = state.kind === "ready" && revenueKnown && claimsKnown;
  const delivered = state.claim?.delivered_at ? new Date(state.claim.delivered_at).toLocaleDateString("pt-BR") : null;

  if (state.kind === "sealed") {
    if (!revenueKnown) return <p className="vw-dim text-[14px] leading-relaxed">Não foi possível conferir seu faturamento agora, então não dá para dizer quanto falta.</p>;
    return (
      <>
        {/* Ficha da meta: três linhas e uma régua com as marcas de 25, 50 e 75%. */}
        <dl className="gl-sheet">
          <div><dt>Meta desta peça</dt><dd className="vp-num">{maskedBRL(award.value, hidden)}</dd></div>
          <div><dt>Seu faturamento</dt><dd className="vp-num">{maskedBRL(revenue, hidden)}</dd></div>
          <div data-main><dt>Faltam</dt><dd className="vp-num gl-figure">{maskedBRL(missing, hidden)}</dd></div>
        </dl>
        <div className="gl-ruler" role="progressbar" aria-label={`Progresso até ${award.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span className="gl-ruler-fill" style={{ width: `${pct}%` }} />
          <i style={{ left: "25%" }} /><i style={{ left: "50%" }} /><i style={{ left: "75%" }} />
        </div>
        <p className="gl-ruler-note vp-num"><span>{pct}% do caminho</span><span>{maskedBRL(award.value, hidden)}</span></p>
      </>
    );
  }
  if (state.kind === "ready") {
    return (
      <>
        <p className="vw-ink text-[15px] font-medium leading-relaxed">
          {canClaim ? "Peça liberada. Informe o endereço de entrega para pedir a sua." : "Peça liberada, mas não conseguimos conferir seus dados agora. Tente de novo em instantes."}
        </p>
        <button type="button" className="vp-cta mt-4 w-full sm:w-auto" disabled={!canClaim} onClick={onClaim}><Gift className="h-[18px] w-[18px]" />Resgatar esta peça</button>
      </>
    );
  }
  if (state.kind === "cancelled") {
    return (
      <>
        <p className="vw-dim text-[14px] leading-relaxed">
          O resgate desta peça foi cancelado e não dá para pedir de novo pela plataforma. {state.claim?.admin_notes ? "Se algo não estiver certo, fale com o suporte para reabrir." : "Fale com o suporte para entender o motivo ou reabrir."}
        </p>
        {state.claim?.admin_notes && <p className="vw-ink mt-2 text-[14px] leading-relaxed">Motivo: {state.claim.admin_notes}</p>}
        <Link to="/suporte" className="vw-ghost mt-4">Falar com o suporte</Link>
      </>
    );
  }
  return (
    <>
      <p className="vw-ink text-[16px] font-semibold">{state.claim ? claimHeadline(state.claim) : stateLabel(state)}</p>
      <p className="vw-dim mt-1 text-[13.5px] leading-relaxed">
        {state.kind === "delivered" && delivered
          ? `Entregue em ${delivered}.`
          : state.claim?.tracking_code
            ? `Rastreio ${state.claim.tracking_carrier ? `${state.claim.tracking_carrier} ` : ""}${state.claim.tracking_code}.`
            : "Você acompanha cada etapa em Seus resgates."}
      </p>
      <button type="button" className="vw-ghost mt-4" onClick={onTrack}><Truck className="h-[18px] w-[18px]" />Acompanhar resgate</button>
    </>
  );
}

/** "R$ 442 mil", "R$ 9,9 mi": quanto falta, curto o bastante para caber embaixo da miniatura. */
export function shortMissing(value: number): string {
  if (value >= 1_000_000) return `R$ ${(Math.floor(value / 100_000) / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (value >= 1_000) return `R$ ${Math.ceil(value / 1_000).toLocaleString("pt-BR")} mil`;
  return `R$ ${Math.ceil(value).toLocaleString("pt-BR")}`;
}

function shelfCaption(state: PieceState, isNext: boolean, pct: number, missing: number | null): string {
  if (state.kind === "sealed") return isNext && pct > 0 ? `${pct}% da meta` : missing == null ? "A conquistar" : `Faltam ${shortMissing(missing)}`;
  return state.kind === "ready" ? "Pronta" : state.kind === "active" ? "A caminho" : state.kind === "delivered" ? "Entregue" : "Cancelado";
}

/**
 * Onde o faturamento cai na linha da prateleira (0 a 1 da largura). A linha sai da borda esquerda (primeira venda)
 * e cada peça fica no meio da sua coluna, então o primeiro trecho tem metade do tamanho dos outros.
 */
export function shelfX(fraction: number, pieces: number): number {
  if (pieces <= 0) return 0;
  const f = Math.min(Math.max(fraction, 0), 1);
  return f <= 1 / pieces ? f / 2 : (f * pieces - 0.5) / pieces;
}

/** A prateleira: todas as peças em miniatura, com a situação de cada uma e a linha acesa até o faturamento. */
function Shelf({ awards, states, index, revenue, revenueKnown, hidden, onSelect }: Pick<HallProps, "awards" | "states" | "index" | "revenue" | "revenueKnown" | "hidden" | "onSelect">) {
  const n = awards.length;
  const scroller = useRef<HTMLDivElement>(null);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const fill = revenueKnown ? shelfX(railFraction(awards.map((a) => a.value), revenue), n) : 0;
  const nextId = awards.find((a) => revenue < a.value)?.id;

  // Em tela estreita a prateleira rola de lado: mantém a peça escolhida à vista, sem mexer na rolagem do popup.
  useEffect(() => {
    const box = scroller.current, el = cells.current[index];
    if (!box || !el || box.scrollWidth <= box.clientWidth) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    const left = r.left - b.left + box.scrollLeft + r.width / 2 - box.clientWidth / 2;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ left: Math.max(left, 0), behavior: reduce ? "auto" : "smooth" });
  }, [index]);

  return (
    <nav className="gl-shelf" aria-label="Sua jornada">
      <div ref={scroller} className="gl-shelf-scroll scrollbar-none">
        <div className="gl-shelf-inner" style={{ minWidth: `${n * 116}px` }}>
          <div className="gl-rail" aria-hidden style={{ right: `${(0.5 / n) * 100}%` }}>
            <span className="gl-rail-fill" style={{ width: `${(fill / (1 - 0.5 / n)) * 100}%` }} />
            <span className="gl-rail-start"><Flag /></span>
            {revenueKnown && (
              <span className="gl-rail-you" style={{ left: `${(fill / (1 - 0.5 / n)) * 100}%` }}>
                <b className="vp-num">{maskedBRL(revenue, hidden)}</b>
              </span>
            )}
          </div>
          <ol style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {awards.map((a, i) => {
              const s = states[i];
              const cap = shelfCaption(s, nextId === a.id, revenueKnown ? goalPercent(a.value, revenue) : 0, revenueKnown && !hidden ? Math.max(a.value - revenue, 0) : null);
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    ref={(el) => { cells.current[i] = el; }}
                    className="gl-cell"
                    onClick={() => onSelect(i)}
                    aria-current={i === index ? "true" : undefined}
                    aria-label={`${a.title}, ${a.label}. ${cap}`}
                    data-on={s.unlocked ? "" : undefined}
                    style={{ ["--glow" as string]: a.glow }}
                  >
                    <span className="gl-dot" aria-hidden>{s.unlocked ? <Check strokeWidth={3.5} /> : null}</span>
                    <span className="gl-thumb" aria-hidden>
                      {a.image ? <img src={a.image} alt="" decoding="async" draggable={false} /> : <Package />}
                    </span>
                    <span className="gl-cell-label vp-num">{a.label}</span>
                    <span className="gl-cell-note" data-strong={s.kind === "ready" || s.kind === "active" ? "" : undefined}>{cap}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </nav>
  );
}

export function Hall(p: HallProps) {
  const reduce = useReducedMotion();
  const award = p.awards[p.index];
  const state = p.states[p.index];
  const sealed = state.kind === "sealed";
  // De que lado a peça nova entra: da direita ao avançar, da esquerda ao voltar.
  const last = useRef(p.index);
  const dir = p.index >= last.current ? 1 : -1;
  useEffect(() => { last.current = p.index; }, [p.index]);
  const go = (delta: number) => { const i = p.index + delta; if (i >= 0 && i < p.awards.length) p.onSelect(i); };

  // As setas do teclado trocam de peça com o foco em qualquer lugar do popup, menos quando outra coisa está por cima
  // (os bastidores, o diálogo de resgate, a abertura) ou quando a pessoa está digitando.
  const root = useRef<HTMLElement>(null);
  const step = useRef(go); step.current = go;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      if (el.closest("[inert]")) return;
      const active = document.activeElement;
      const home = el.closest('[role="dialog"]') ?? el;
      if (active && active !== document.body && !home.contains(active)) return;
      if (active instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
      step.current(e.key === "ArrowLeft" ? -1 : 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onPanEnd = (_: unknown, info: PanInfo) => {
    if (Math.abs(info.offset.x) < 56 || Math.abs(info.offset.x) < Math.abs(info.offset.y) * 1.4) return;
    go(info.offset.x < 0 ? 1 : -1);
  };

  return (
    <section
      ref={root}
      className="gl-hall"
      data-show={p.show ? "true" : "false"}
      aria-roledescription="carrossel"
      aria-label="Sala de conquistas"
      style={{ ["--glow" as string]: award.glow }}
    >
      {/* A cor da sala vem da peça escolhida; a troca é um fade entre camadas. */}
      <AnimatePresence initial={false}>
        <motion.div
          key={award.id}
          aria-hidden
          className="gl-wash"
          style={{ ["--glow" as string]: award.glow }}
          initial={{ opacity: 0 }}
          animate={{ opacity: sealed ? 0.9 : 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.9 }}
        />
      </AnimatePresence>
      <Dust glow={award.glow} active={p.show && !reduce} />

      <header className="gl-top">
        <div className="gl-brand">
          <h1 id="gl-heading">Premiações</h1>
          <p className="vw-dim">{p.unlocked === 0 ? `${p.awards.length} peças para conquistar` : `${p.unlocked} de ${p.awards.length} peças conquistadas`}</p>
          <span className="gl-steps" aria-hidden>{p.states.map((st, i) => <i key={i} data-on={st.unlocked ? "" : undefined} data-here={i === p.index ? "" : undefined} />)}</span>
        </div>
        <dl className="gl-count">
          <dt className="vw-dim">Faturamento contado</dt>
          <dd className="vw-ink vp-num">{p.revenueKnown ? maskedBRL(p.revenue, p.hidden) : "Indisponível"}</dd>
        </dl>
        <div className="gl-links scrollbar-none">
          <Link to="/premiacoes?tab=corrida" className="vw-ghost gl-tool"><Flag aria-hidden />Corrida de faturamento</Link>
          <button type="button" className="vw-ghost gl-tool" onClick={() => p.onBackstage("resgates")}>
            <Package aria-hidden />Seus resgates{p.claimsCount > 0 && <span className="gl-badge vp-num">{p.claimsCount}</span>}
          </button>
        </div>
        <div className="gl-tools">
          <button type="button" className="vw-orb" onClick={() => p.onBackstage("regras")} aria-label="Como funciona" title="Como funciona"><CircleHelp className="h-[18px] w-[18px]" /></button>
          {p.onReplay && <button type="button" className="vw-orb" onClick={p.onReplay} aria-label="Rever abertura" title="Rever abertura"><Play className="h-[17px] w-[17px]" /></button>}
          <button type="button" className="vw-orb" onClick={() => p.onShare(award, state)} aria-label={state.unlocked ? "Compartilhar conquista" : "Compartilhar meta"} title="Compartilhar"><Share2 className="h-[17px] w-[17px]" /></button>
          <button type="button" className="vw-orb gl-close" onClick={p.onClose} aria-label="Fechar premiações" title="Fechar"><X className="h-5 w-5" /></button>
        </div>
      </header>

      {p.notice && <div className="gl-notice">{p.notice}</div>}
      <p className="sr-only" aria-live="polite">Peça {p.index + 1} de {p.awards.length}: {award.title}. {stateLabel(state)}.</p>

      <div className="gl-main">
        <motion.div className="gl-show" style={{ touchAction: "pan-y" }} onPanEnd={onPanEnd}>
          <div className="gl-set">
            <div className="gl-lights" aria-hidden data-sealed={sealed}>
              <span className="gl-cone" />
              <span className="gl-shaft" data-side="l" />
              <span className="gl-shaft" data-side="r" />
              <span className="gl-halo" />
              <span className="gl-floor" />
              <span className="gl-streak" />
            </div>
            {/* A peça que sai e a que entra se cruzam no palco: uma recua, a outra chega do lado para onde a pessoa foi. */}
            <AnimatePresence initial={false} custom={dir}>
              <motion.div
                key={award.id}
                className="gl-piece"
                custom={dir}
                variants={{
                  enter: (d: number) => ({ opacity: 0, x: reduce ? 0 : d * 110, scale: reduce ? 1 : 1.14 }),
                  rest: { opacity: 1, x: 0, scale: 1 },
                  exit: (d: number) => ({ opacity: 0, x: reduce ? 0 : d * -80, scale: reduce ? 1 : 0.86 }),
                }}
                initial="enter"
                animate="rest"
                exit="exit"
                transition={{ duration: reduce ? 0 : 0.7, ease: [0.16, 1, 0.3, 1], opacity: { duration: reduce ? 0 : 0.32 } }}
              >
                <PieceArt award={award} sealed={sealed} />
              </motion.div>
            </AnimatePresence>
          </div>
          <button type="button" className="vw-orb gl-arrow" data-side="l" aria-label="Peça anterior" disabled={p.index === 0} onClick={() => go(-1)}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" className="vw-orb gl-arrow" data-side="r" aria-label="Próxima peça" disabled={p.index === p.awards.length - 1} onClick={() => go(1)}><ChevronRight className="h-5 w-5" /></button>
        </motion.div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={award.id}
            className="gl-copy"
            initial={{ opacity: 0, y: reduce ? 0 : 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -8 }}
            transition={{ duration: reduce ? 0 : 0.26 }}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="vw-dim text-[14px] font-medium">Nível {award.roman}</span>
              {stateChip(state)}
            </div>
            <h2 className="gl-title">{award.title}</h2>
            <p className="vw-dim gl-sub">{award.tier ? `${award.tier}, a` : "A"} partir de {spokenBRL(award.value)} em vendas</p>
            <div className="gl-action">
              <Action
                award={award} state={state} revenue={p.revenue} revenueKnown={p.revenueKnown} claimsKnown={p.claimsKnown} hidden={p.hidden}
                onClaim={() => p.onClaim(award)} onTrack={() => p.onBackstage("resgates")}
              />
            </div>
            {(award.description || award.rewards.length > 0) && (
              <div className="gl-about">
                {award.description && <p className="vw-dim">{award.description}</p>}
                {award.rewards.length > 0 && (
                  <ul aria-label="O que você recebe" className="gl-perks">
                    {award.rewards.map((r) => (
                      <li key={r} className="vw-ink"><Check aria-hidden /><span>{r}</span></li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {award.phrase && <p className="vw-ink gl-phrase">“{award.phrase}”</p>}
          </motion.div>
        </AnimatePresence>
      </div>

      <Shelf awards={p.awards} states={p.states} index={p.index} revenue={p.revenue} revenueKnown={p.revenueKnown} hidden={p.hidden} onSelect={p.onSelect} />

      <div aria-hidden className="gl-vignette" />
      <div aria-hidden className="vw-grain" />
    </section>
  );
}
