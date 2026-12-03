import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "framer-motion";
import { Check, ChevronLeft, ChevronRight, Flag, Gift, Lock, Play, Share2, Truck } from "lucide-react";
import { Link } from "react-router-dom";
import { Dust } from "./Dust";
import { PieceArt } from "./PieceArt";
import type { AwardItem } from "./awards-data";
import { claimHeadline, goalFraction, goalPercent, maskedBRL, railFraction, spokenBRL, type PieceState } from "./awardMeta";

/**
 * A sala das premiações: um palco escuro (nos dois temas) com as peças lado a lado em profundidade.
 * A peça do meio é a escolhida; as vizinhas ficam menores e apagadas e levam a ela com um clique.
 * Embaixo, o que importa agora (quanto falta, resgatar ou o andamento do pedido), a trilha com todos os marcos
 * e os detalhes da peça. As regras (situação da peça, valores, travas de resgate) vêm prontas da página.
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
  onClaim: (award: AwardItem) => void;
  onShare: (award: AwardItem, state: PieceState) => void;
  onTrack: () => void;
  /** "Rever abertura"; ausente quando não há como tocar (movimento reduzido já é tratado pela página). */
  onReplay?: () => void;
}

function Chip({ children, tone }: { children: ReactNode; tone: "glow" | "dim" }) {
  return <span className="kn-chip" data-tone={tone}>{children}</span>;
}

export function stateLabel(state: PieceState): string {
  switch (state.kind) {
    case "ready": return "Pronta para resgate";
    case "active": return "Resgate em andamento";
    case "delivered": return "Entregue";
    case "cancelled": return "Resgate cancelado";
    default: return "Selada";
  }
}

function stateChip(state: PieceState) {
  const label = stateLabel(state);
  switch (state.kind) {
    case "ready": return <Chip tone="glow"><Gift aria-hidden />{label}</Chip>;
    case "active": return <Chip tone="glow"><Truck aria-hidden />{label}</Chip>;
    case "delivered": return <Chip tone="glow"><Check aria-hidden />{label}</Chip>;
    case "cancelled": return <Chip tone="dim">{label}</Chip>;
    default: return <Chip tone="dim"><Lock aria-hidden />{label}</Chip>;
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
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="vw-dim text-[13.5px] font-medium">Faltam</p>
            <p className="vw-ink vp-num kn-figure mt-1 truncate">{maskedBRL(missing, hidden)}</p>
          </div>
          <p className="vw-dim vp-num shrink-0 pb-1 text-[15px] font-semibold">{pct}%</p>
        </div>
        <div className="vw-meter mt-3.5" role="progressbar" aria-label={`Progresso até ${award.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <p className="vw-dim mt-2.5 text-[13px]">Você tem {maskedBRL(revenue, hidden)} de {maskedBRL(award.value, hidden)}.</p>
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

function trackCaption(state: PieceState, isNext: boolean, pct: number): string {
  if (state.kind === "sealed") return isNext && pct > 0 ? `${pct}% da meta` : "Selada";
  return state.kind === "ready" ? "Pronta" : state.kind === "active" ? "A caminho" : state.kind === "delivered" ? "Entregue" : "Cancelado";
}

/** A trilha: um ponto de partida e um por peça, com a linha acesa até onde o faturamento chegou. */
function Track({ awards, states, index, revenue, revenueKnown, hidden, onSelect }: Pick<HallProps, "awards" | "states" | "index" | "revenue" | "revenueKnown" | "hidden" | "onSelect">) {
  const n = awards.length;
  const scroller = useRef<HTMLDivElement>(null);
  const nodes = useRef<(HTMLButtonElement | null)[]>([]);
  const fill = revenueKnown ? railFraction(awards.map((a) => a.value), revenue) : 0;
  const nextId = awards.find((a) => revenue < a.value)?.id;
  const edge = `${(0.5 / (n + 1)) * 100}%`;

  // No celular a trilha rola de lado: mantém o marco escolhido à vista, sem mexer na rolagem da página.
  useEffect(() => {
    const box = scroller.current, el = nodes.current[index];
    if (!box || !el || box.scrollWidth <= box.clientWidth) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    const left = r.left - b.left + box.scrollLeft + r.width / 2 - box.clientWidth / 2;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ left: Math.max(left, 0), behavior: reduce ? "auto" : "smooth" });
  }, [index]);

  return (
    <nav className="kn-track" aria-label="Sua jornada">
      <div ref={scroller} className="kn-track-scroll scrollbar-none">
        <div className="kn-track-inner" style={{ minWidth: `${(n + 1) * 104}px` }}>
          <div className="kn-rail" aria-hidden style={{ left: edge, right: edge }}>
            <span className="kn-rail-fill" style={{ width: `${fill * 100}%` }} />
            {revenueKnown && (
              <span className="kn-rail-you" style={{ left: `${fill * 100}%` }}>
                <b className="vp-num">{maskedBRL(revenue, hidden)}</b>
              </span>
            )}
          </div>
          <ol style={{ gridTemplateColumns: `repeat(${n + 1}, minmax(0, 1fr))` }}>
            <li>
              <span className="kn-stop" data-on=""><Flag aria-hidden /></span>
              <span className="kn-stop-label">Início</span>
              <span className="kn-stop-note">Primeira venda</span>
            </li>
            {awards.map((a, i) => {
              const s = states[i];
              const cap = trackCaption(s, nextId === a.id, revenueKnown ? goalPercent(a.value, revenue) : 0);
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    ref={(el) => { nodes.current[i] = el; }}
                    className="kn-stop-btn"
                    onClick={() => onSelect(i)}
                    aria-current={i === index ? "true" : undefined}
                    aria-label={`${a.title}, ${a.label}. ${cap}`}
                    style={{ ["--glow" as string]: a.glow }}
                  >
                    <span className="kn-stop" data-on={s.unlocked ? "" : undefined}>{s.unlocked ? <Check aria-hidden strokeWidth={3.5} /> : null}</span>
                    <span className="kn-stop-label vp-num">{a.label}</span>
                    <span className="kn-stop-note" data-strong={s.kind === "ready" || s.kind === "active" ? "" : undefined}>{cap}</span>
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

/** Posição de cada peça em relação à escolhida, limitada a três para cada lado (além disso ela some). */
const slotPos = (i: number, index: number) => Math.max(-3, Math.min(3, i - index));

export function Hall(p: HallProps) {
  const reduce = useReducedMotion();
  const award = p.awards[p.index];
  const state = p.states[p.index];
  const sealed = state.kind === "sealed";
  const go = (delta: number) => { const i = p.index + delta; if (i >= 0 && i < p.awards.length) p.onSelect(i); };

  const onPanEnd = (_: unknown, info: PanInfo) => {
    if (Math.abs(info.offset.x) < 56 || Math.abs(info.offset.x) < Math.abs(info.offset.y) * 1.4) return;
    go(info.offset.x < 0 ? 1 : -1);
  };

  return (
    <section
      className="kn-hall"
      data-show={p.show ? "true" : "false"}
      aria-roledescription="carrossel"
      aria-label="Sala de conquistas"
      style={{ ["--glow" as string]: award.glow }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
        if (e.key === "ArrowLeft") go(-1);
        if (e.key === "ArrowRight") go(1);
      }}
    >
      {/* Luz da sala: cada peça traz a sua cor e a troca é um fade entre camadas. */}
      <AnimatePresence initial={false}>
        <motion.div
          key={award.id}
          aria-hidden
          className="kn-lights"
          style={{ ["--glow" as string]: award.glow }}
          initial={{ opacity: 0 }}
          animate={{ opacity: sealed ? 0.6 : 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.8 }}
        >
          <span className="kn-cone" />
          <span className="kn-ray" data-side="l" />
          <span className="kn-ray" data-side="r" />
          <span className="kn-floor" />
          <span className="kn-streak" />
        </motion.div>
      </AnimatePresence>
      <Dust glow={award.glow} active={p.show && !reduce} />

      <div className="kn-body">
        <header className="kn-top">
          <div className="min-w-0">
            <h1>Premiações</h1>
            <p className="vw-dim">{p.unlocked === 0 ? `${p.awards.length} peças para conquistar` : `${p.unlocked} de ${p.awards.length} peças conquistadas`}</p>
          </div>
          <dl className="kn-count">
            <dt className="vw-dim">Faturamento contado</dt>
            <dd className="vw-ink vp-num">{p.revenueKnown ? maskedBRL(p.revenue, p.hidden) : "Indisponível"}</dd>
          </dl>
          <div className="flex shrink-0 items-center gap-2">
            {p.onReplay && <button type="button" className="vw-ghost !h-10 !px-4 !text-[13.5px]" onClick={p.onReplay}><Play className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">Rever abertura</span><span className="sm:hidden">Abertura</span></button>}
            <button type="button" className="vw-orb !h-10 !w-10" onClick={() => p.onShare(award, state)} aria-label={state.unlocked ? "Compartilhar conquista" : "Compartilhar meta"}><Share2 className="h-4 w-4" /></button>
          </div>
        </header>

        <p className="sr-only" aria-live="polite">Peça {p.index + 1} de {p.awards.length}: {award.title}. {stateLabel(state)}.</p>

        <motion.div className="kn-reel" style={{ touchAction: "pan-y" }} onPanEnd={onPanEnd}>
          {p.awards.map((a, i) => {
            const pos = slotPos(i, p.index);
            const st = p.states[i];
            const isSealed = st.kind === "sealed";
            return (
              <div key={a.id} className="kn-slot" data-pos={pos} style={{ ["--glow" as string]: a.glow }}>
                <PieceArt award={a} sealed={isSealed} active={pos === 0} progress={isSealed && p.revenueKnown ? goalFraction(a.value, p.revenue) : 0} />
                {pos !== 0 && (
                  <button type="button" className="kn-slot-hit" tabIndex={Math.abs(pos) > 2 ? -1 : 0} aria-hidden={Math.abs(pos) > 2 ? true : undefined} aria-label={`Ver ${a.title}`} onClick={() => p.onSelect(i)} />
                )}
              </div>
            );
          })}
          <button type="button" className="vw-orb kn-arrow" data-side="l" aria-label="Peça anterior" disabled={p.index === 0} onClick={() => go(-1)}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" className="vw-orb kn-arrow" data-side="r" aria-label="Próxima peça" disabled={p.index === p.awards.length - 1} onClick={() => go(1)}><ChevronRight className="h-5 w-5" /></button>
        </motion.div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={award.id}
            className="kn-plate"
            initial={{ opacity: 0, y: reduce ? 0 : 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -8 }}
            transition={{ duration: reduce ? 0 : 0.28 }}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="vw-dim text-[13.5px] font-medium">Nível {award.roman}</span>
                {stateChip(state)}
              </div>
              <h2 className="vw-ink kn-title">{award.title}</h2>
              <p className="vw-dim mt-2 text-[15px]">{award.tier ? `${award.tier}, a` : "A"} partir de {spokenBRL(award.value)} em vendas</p>
            </div>
            <div className="kn-action">
              <Action
                award={award} state={state} revenue={p.revenue} revenueKnown={p.revenueKnown} claimsKnown={p.claimsKnown} hidden={p.hidden}
                onClaim={() => p.onClaim(award)} onTrack={p.onTrack}
              />
            </div>
          </motion.div>
        </AnimatePresence>

        <Track awards={p.awards} states={p.states} index={p.index} revenue={p.revenue} revenueKnown={p.revenueKnown} hidden={p.hidden} onSelect={p.onSelect} />

        {(award.description || award.rewards.length > 0 || award.phrase) && (
          <div className="kn-about">
            {award.description && (
              <div>
                <h3 className="vw-dim">A peça</h3>
                <p className="vw-ink">{award.description}</p>
              </div>
            )}
            {award.rewards.length > 0 && (
              <div>
                <h3 className="vw-dim">O que você recebe</h3>
                <ul>
                  {award.rewards.map((r) => (
                    <li key={r} className="vw-ink"><Check aria-hidden style={{ color: "hsl(var(--glow))" }} /><span>{r}</span></li>
                  ))}
                </ul>
              </div>
            )}
            {award.phrase && (
              <div>
                <h3 className="vw-dim">Em uma frase</h3>
                <p className="vw-ink kn-phrase">“{award.phrase}”</p>
              </div>
            )}
          </div>
        )}
      </div>

      <div aria-hidden className="vw-vignette" />
      <div aria-hidden className="vw-grain" />
    </section>
  );
}
