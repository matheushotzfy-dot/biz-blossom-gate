import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "framer-motion";
import { Check, ChevronLeft, ChevronRight, CircleHelp, Flag, Gift, Package, Play, Share2, Target, Truck, X } from "lucide-react";
import { Link } from "react-router-dom";
import { PieceArt } from "./PieceArt";
import type { AwardItem } from "./awards-data";
import { CLAIM_STEPS, PACE_WINDOW_DAYS, claimHeadline, claimStepIndex, dailyTarget, formatBRL, goalPercent, maskedBRL, paceEstimate, paceWhen, railFraction, spokenBRL, type PieceState } from "./awardMeta";

/**
 * A sala das premiações, dentro do popup de tela cheia: uma vitrine, sempre escura.
 * No meio a peça escolhida, grande, em cima de um mostrador desenhado no piso que acende até onde o faturamento chegou;
 * à esquerda o que ela é (nome, o que a pessoa recebe), à direita o caminho até ela (quanto falta, o ritmo, o plano por dia,
 * ou o botão de resgatar); embaixo a prateleira com todas as peças e a linha do faturamento.
 * As regras (situação da peça, valores, travas de resgate) vêm prontas da página.
 */
export interface HallProps {
  awards: AwardItem[];
  index: number;
  onSelect: (index: number) => void;
  revenue: number;
  revenueKnown: boolean;
  /** Líquido aprovado nos últimos 30 dias, para a estimativa de ritmo; nulo quando não deu para ler. */
  recent?: number | null;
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

function stateChip(state: PieceState, isNext: boolean) {
  const label = stateLabel(state);
  if (state.kind === "sealed" && isNext) return <Chip tone="glow"><Target aria-hidden />Sua próxima peça</Chip>;
  switch (state.kind) {
    case "ready": return <Chip tone="glow"><Gift aria-hidden />{label}</Chip>;
    case "active": return <Chip tone="glow"><Truck aria-hidden />{label}</Chip>;
    case "delivered": return <Chip tone="glow"><Check aria-hidden />{label}</Chip>;
    case "cancelled": return <Chip tone="dim">{label}</Chip>;
    default: return <Chip tone="dim"><Target aria-hidden />{label}</Chip>;
  }
}

/*
 * O mostrador do piso. As medidas estão na "régua" da arte (largura 1000, altura 911,7 = 781 x 712): o centro fica
 * onde a base do pedestal encosta no chão e a elipse tem o mesmo achatamento do pedestal, um pouco maior que ele.
 * Só a metade da frente mede: 0% na ponta esquerda, 100% na direita. A metade de trás some atrás da peça.
 */
const DIAL = { w: 1000, h: 911.7, cx: 500, cy: 766, rx: 560, ry: 158.5, ticks: 40 } as const;
/** Os riscos saem um pouco mais "em pé" do que a perspectiva pediria (0,5 em vez de 0,28): na frente eles sumiriam. */
const DIAL_LIFT = 0.5;
/** A caixa do desenho, na mesma régua; o CSS (.gl-dial) posiciona com estas mesmas medidas. */
export const DIAL_BOX = { x: -120, y: 592, w: 1240, h: 384 } as const;

/** Ponto do mostrador para uma fração do caminho (0 a 1), `out` unidades para fora da elipse. */
export function dialPoint(fraction: number, out = 0): { x: number; y: number } {
  const t = Math.min(Math.max(fraction, 0), 1) * Math.PI;
  return { x: DIAL.cx - (DIAL.rx + out) * Math.cos(t), y: DIAL.cy + (DIAL.ry + out * DIAL_LIFT) * Math.sin(t) };
}

/** Posição de um ponto do mostrador em porcentagem da caixa do desenho (para o que é HTML por cima do SVG). */
const boxSpot = (pt: { x: number; y: number }) => ({ left: `${((pt.x - DIAL_BOX.x) / DIAL_BOX.w) * 100}%`, top: `${((pt.y - DIAL_BOX.y) / DIAL_BOX.h) * 100}%` });

/** O anel inteiro do mostrador, por baixo da peça: a metade de trás some atrás do pedestal e dá a profundidade. */
function DialRing() {
  return (
    <svg className="gl-dial-back" viewBox={`${DIAL_BOX.x} ${DIAL_BOX.y} ${DIAL_BOX.w} ${DIAL_BOX.h}`} preserveAspectRatio="none" aria-hidden focusable="false">
      <ellipse className="gl-dial-ring" cx={DIAL.cx} cy={DIAL.cy} rx={DIAL.rx} ry={DIAL.ry} />
    </svg>
  );
}

/** A escala da frente: é a barra de progresso da peça (quando o faturamento foi conferido); sem ele, é só o desenho do piso. */
function Dial({ pct, known, title, lit }: { pct: number; known: boolean; title: string; /** Falso enquanto a sala ainda não acendeu: a escala espera apagada. */ lit: boolean }) {
  const on = known && lit;
  const f = on ? pct / 100 : 0;
  const start = dialPoint(0), end = dialPoint(1);
  return (
    <div
      className="gl-dial"
      data-full={on && pct >= 100 ? "" : undefined}
      {...(known ? { role: "progressbar", "aria-label": `Progresso até ${title}`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct } : { "aria-hidden": true })}
    >
      <svg viewBox={`${DIAL_BOX.x} ${DIAL_BOX.y} ${DIAL_BOX.w} ${DIAL_BOX.h}`} preserveAspectRatio="none" aria-hidden focusable="false">
        {Array.from({ length: DIAL.ticks + 1 }, (_, i) => {
          const at = i / DIAL.ticks;
          const major = i % 10 === 0;
          const p1 = dialPoint(at, 12), p2 = dialPoint(at, major ? 56 : 34);
          return <line key={i} className="gl-dial-tick" data-major={major ? "" : undefined} data-on={on && at <= f + 1e-9 ? "" : undefined} style={{ ["--i" as string]: i }} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} />;
        })}
        <path className="gl-dial-arc" pathLength={100} d={`M ${start.x} ${start.y} A ${DIAL.rx} ${DIAL.ry} 0 0 0 ${end.x} ${end.y}`} style={{ strokeDasharray: `${on ? pct : 0} 100` }} />
      </svg>
      {on && (
        <>
          <span key={`h${pct}`} className="gl-dial-head" style={boxSpot(dialPoint(f))} aria-hidden />
          <span key={`t${pct}`} className="gl-dial-tag vp-num" style={boxSpot(dialPoint(Math.min(Math.max(f, 0.1), 0.9), 96))} aria-hidden>{pct}%</span>
        </>
      )}
    </div>
  );
}

/** Valor que não quebra de linha no meio ("R$ 100 mil" inteiro). */
const nb = (text: string) => text.replace(/ /g, "\u00a0");

const PLAN_DAYS = [30, 60, 90] as const;

/** O lado direito do palco: o caminho até a peça (quanto falta, o ritmo e o plano por dia), o resgate ou o andamento do pedido. */
function Goal({ award, state, revenue, revenueKnown, recent, claimsKnown, hidden, isNext, before, nextTitle, onClaim, onTrack, onNext }: {
  award: AwardItem; state: PieceState; revenue: number; revenueKnown: boolean; recent: number | null | undefined; claimsKnown: boolean; hidden: boolean;
  /** É a próxima peça da jornada (a que está em andamento). */
  isNext: boolean;
  /** Quantas peças ainda vêm antes desta. */
  before: number;
  nextTitle: string | null;
  onClaim: () => void; onTrack: () => void; onNext: () => void;
}) {
  const missing = Math.max(award.value - revenue, 0);
  const pct = goalPercent(award.value, revenue);
  const canClaim = state.kind === "ready" && revenueKnown && claimsKnown;
  const delivered = state.claim?.delivered_at ? new Date(state.claim.delivered_at).toLocaleDateString("pt-BR") : null;

  if (state.kind === "sealed") {
    if (!revenueKnown) return <p className="vw-dim text-[14px] leading-relaxed">Não foi possível conferir seu faturamento agora, então não dá para dizer quanto falta.</p>;
    const pace = paceEstimate(missing, recent);
    return (
      <>
        <div className="gl-need">
          <p className="gl-label">Faltam</p>
          <p className="gl-figure vp-num">{maskedBRL(missing, hidden)}</p>
          <p className="gl-way vp-num">{pct}% do caminho</p>
        </div>
        <dl className="gl-sheet">
          <div><dt>Meta desta peça</dt><dd className="vp-num">{maskedBRL(award.value, hidden)}</dd></div>
          <div><dt>Seu faturamento</dt><dd className="vp-num">{maskedBRL(revenue, hidden)}</dd></div>
        </dl>

        {pace ? (
          <div className="gl-pace">
            <p className="gl-label">No seu ritmo</p>
            <p className="gl-pace-when">Você chega nela {paceWhen(pace)}.</p>
            <p className="gl-fine vp-num">Estimativa pela média dos últimos {PACE_WINDOW_DAYS} dias{hidden ? "" : `, ${formatBRL(Math.round(pace.perDay))} por dia`}.</p>
          </div>
        ) : isNext && recent === 0 ? (
          <div className="gl-pace">
            <p className="gl-label">No seu ritmo</p>
            <p className="gl-fine">Sem venda aprovada nos últimos {PACE_WINDOW_DAYS} dias, então ainda não dá para estimar uma data.</p>
          </div>
        ) : null}

        {isNext && !hidden && (
          <div className="gl-plan" role="group" aria-labelledby="gl-plan-label">
            <p className="gl-label" id="gl-plan-label">Para chegar em</p>
            <dl>
              {PLAN_DAYS.map((d) => (
                <div key={d}><dt>{d} dias</dt><dd className="vp-num">{formatBRL(Math.ceil(dailyTarget(missing, d)))}<span> por dia</span></dd></div>
              ))}
            </dl>
          </div>
        )}
        {!isNext && before > 0 && (
          <div className="gl-ahead">
            <p className="gl-fine">{before === 1 ? "Antes dela vem 1 peça" : `Antes dela vêm ${before} peças`}{nextTitle ? `. A próxima da jornada: ${nextTitle}.` : "."}</p>
            <button type="button" className="vw-ghost" onClick={onNext}>Ver a próxima peça</button>
          </div>
        )}
      </>
    );
  }
  if (state.kind === "ready") {
    return (
      <>
        <p className="gl-figure gl-won">É sua.</p>
        <p className="vw-ink mt-3 text-[15.5px] font-medium leading-relaxed">
          {canClaim ? `Você passou de ${spokenBRL(award.value)} em vendas. Informe o endereço de entrega para pedir a sua.` : "Peça liberada, mas não conseguimos conferir seus dados agora. Tente de novo em instantes."}
        </p>
        <button type="button" className="vp-cta gl-claim mt-5" disabled={!canClaim} onClick={onClaim}><Gift className="h-[18px] w-[18px]" />Resgatar esta peça</button>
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
  const stepNow = state.claim ? claimStepIndex(state.claim.status) : 0;
  return (
    <>
      <p className="gl-status">{state.kind === "delivered" ? "Já está com você." : state.claim ? claimHeadline(state.claim) : stateLabel(state)}</p>
      {state.kind === "active" && (
        <ol className="gl-track" aria-label="Etapas do resgate">
          {CLAIM_STEPS.map((st, i) => (
            <li key={st.id} data-done={i <= stepNow ? "" : undefined} aria-current={i === stepNow ? "step" : undefined}>{st.label}</li>
          ))}
        </ol>
      )}
      <p className="vw-dim mt-3 text-[14.5px] leading-relaxed">
        {state.kind === "delivered" && delivered
          ? `Entregue em ${delivered}.`
          : state.claim?.tracking_code
            ? `Rastreio ${state.claim.tracking_carrier ? `${state.claim.tracking_carrier} ` : ""}${state.claim.tracking_code}.`
            : "Você acompanha cada etapa em Seus resgates."}
      </p>
      <button type="button" className="vw-ghost mt-5" onClick={onTrack}><Truck className="h-[18px] w-[18px]" />Acompanhar resgate</button>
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
  // Perto do ponto de uma peça o valor do faturamento cairia em cima do rótulo dela: o ponto fica, o valor some (ele está no topo).
  const crowded = awards.some((_, i) => Math.abs(fill - (i + 0.5) / n) < 0.05);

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
      <div className="gl-shelf-head" aria-hidden>
        <b>Sua jornada</b>
        <span className="vp-num">{revenueKnown ? `${maskedBRL(revenue, hidden)} em vendas` : "Faturamento indisponível"}</span>
      </div>
      <div ref={scroller} className="gl-shelf-scroll scrollbar-none">
        <div className="gl-shelf-inner" style={{ minWidth: `${n * 116}px` }}>
          <div className="gl-rail" aria-hidden style={{ right: `${(0.5 / n) * 100}%` }}>
            <span className="gl-rail-fill" style={{ width: `${(fill / (1 - 0.5 / n)) * 100}%` }} />
            <span className="gl-rail-start"><Flag /></span>
            {revenueKnown && (
              <span className="gl-rail-you" style={{ left: `${(fill / (1 - 0.5 / n)) * 100}%` }}>
                {!crowded && <b className="vp-num">{maskedBRL(revenue, hidden)}</b>}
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
                    <span className="gl-cell-note" data-strong={s.kind === "ready" || s.kind === "active" || nextId === a.id ? "" : undefined}>{cap}</span>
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

  // A próxima peça da jornada é a primeira que o faturamento ainda não alcançou; o plano por dia só aparece nela.
  const nextIndex = p.revenueKnown ? p.awards.findIndex((a) => p.revenue < a.value) : -1;
  const before = nextIndex >= 0 ? Math.max(p.index - nextIndex, 0) : 0;
  const pct = goalPercent(award.value, p.revenue);

  // O mostrador do piso acende um instante depois de a sala aparecer (na hora, com movimento reduzido).
  const [lit, setLit] = useState(() => p.show && !!reduce);
  useEffect(() => {
    if (!p.show) { setLit(false); return; }
    if (reduce) { setLit(true); return; }
    const id = window.setTimeout(() => setLit(true), 380);
    return () => window.clearTimeout(id);
  }, [p.show, reduce]);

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
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.9 }}
        />
      </AnimatePresence>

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
          <button type="button" className="vw-ghost gl-tool" onClick={() => p.onBackstage("regras")}><CircleHelp aria-hidden />Como funciona</button>
        </div>
        <div className="gl-tools">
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
            <div className="gl-lights" aria-hidden>
              <span className="gl-cone" />
              <span className="gl-halo" />
              <span className="gl-pool" />
              <DialRing />
            </div>
            {/* A peça que sai e a que entra se cruzam no palco: uma recua, a outra chega do lado para onde a pessoa foi. */}
            <AnimatePresence initial={false} custom={dir}>
              <motion.div
                key={award.id}
                className="gl-piece"
                custom={dir}
                variants={{
                  enter: (d: number) => ({ opacity: 0, x: reduce ? 0 : d * 110, scale: reduce ? 1 : 1.1 }),
                  rest: { opacity: 1, x: 0, scale: 1 },
                  exit: (d: number) => ({ opacity: 0, x: reduce ? 0 : d * -80, scale: reduce ? 1 : 0.88 }),
                }}
                initial="enter"
                animate="rest"
                exit="exit"
                transition={{ duration: reduce ? 0 : 0.7, ease: [0.16, 1, 0.3, 1], opacity: { duration: reduce ? 0 : 0.32 } }}
              >
                <PieceArt award={award} sealed={sealed} />
              </motion.div>
            </AnimatePresence>
            <Dial pct={pct} known={p.revenueKnown} title={award.title} lit={lit} />
          </div>
          <button type="button" className="vw-orb gl-arrow" data-side="l" aria-label="Peça anterior" disabled={p.index === 0} onClick={() => go(-1)}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" className="vw-orb gl-arrow" data-side="r" aria-label="Próxima peça" disabled={p.index === p.awards.length - 1} onClick={() => go(1)}><ChevronRight className="h-5 w-5" /></button>
        </motion.div>

        {/* O que a peça é. */}
        <div key={`id-${award.id}`} className="gl-id gl-swap">
          <p className="gl-kicker vw-dim vp-num">Peça {p.index + 1} de {p.awards.length}</p>
          <h2 className="gl-title">{award.title}</h2>
          <p className="vw-dim gl-sub">{award.tier ? `${award.tier}, a` : "A"} partir de {nb(spokenBRL(award.value))} em vendas</p>
        </div>

        {/* O que chega em casa. */}
        {(award.description || award.rewards.length > 0 || award.phrase) && (
          <div key={`about-${award.id}`} className="gl-about gl-swap">
            {award.description && <p className="vw-dim">{award.description}</p>}
            {award.rewards.length > 0 && (
              <>
                <p className="gl-label" id="gl-perks-label">O que você recebe</p>
                <ul aria-labelledby="gl-perks-label" className="gl-perks">
                  {award.rewards.map((r) => (
                    <li key={r} className="vw-ink"><Check aria-hidden /><span>{r}</span></li>
                  ))}
                </ul>
              </>
            )}
            {award.phrase && <p className="vw-ink gl-phrase">“{award.phrase}”</p>}
          </div>
        )}

        {/* O caminho até ela, ou o que fazer agora. */}
        <div key={`goal-${award.id}`} className="gl-goal gl-swap" data-kind={state.kind}>
          {stateChip(state, p.index === nextIndex)}
          <div className="gl-action">
            <Goal
              award={award} state={state} revenue={p.revenue} revenueKnown={p.revenueKnown} recent={p.recent} claimsKnown={p.claimsKnown} hidden={p.hidden}
              isNext={p.index === nextIndex} before={before} nextTitle={nextIndex >= 0 ? p.awards[nextIndex].title : null}
              onClaim={() => p.onClaim(award)} onTrack={() => p.onBackstage("resgates")} onNext={() => p.onSelect(nextIndex)}
            />
          </div>
        </div>
      </div>

      <Shelf awards={p.awards} states={p.states} index={p.index} revenue={p.revenue} revenueKnown={p.revenueKnown} hidden={p.hidden} onSelect={p.onSelect} />

      <div aria-hidden className="gl-vignette" />
    </section>
  );
}
