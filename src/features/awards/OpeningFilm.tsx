import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AwardItem } from "./awards-data";

/**
 * Abertura das premiações: um filme curto em tela cheia, em cinco cenas.
 *   1. ignite   a tela escura, "Vemprapay apresenta" e um risco de luz que se abre;
 *   2. mark     o monograma desenhado em luz, com a câmera chegando perto;
 *   3. montage  as peças em cortes rápidos, da primeira à maior;
 *   4. title    o título e quantas peças a conta já tem;
 *   5. reveal   as barras de cinema saem e a sala aparece.
 * Toca uma vez por sessão (quem decide é a página), nunca com movimento reduzido, e "Pular" ou Esc encerram na hora.
 * Não tem som. A poeira é um canvas na resolução da tela (até 2x); o resto é CSS.
 */
export type FilmScene = "ignite" | "mark" | "montage" | "title" | "reveal";

/** Duração de cada cena, em ms. A montagem depende de quantas peças existem. */
export function filmPlan(pieces: number): { scene: FilmScene; ms: number }[] {
  const cuts = Math.min(Math.max(pieces, 0), 9);
  return [
    { scene: "ignite", ms: 1700 },
    { scene: "mark", ms: 2200 },
    { scene: "montage", ms: cuts > 0 ? (cuts - 1) * CUT_MS + LAST_CUT_MS : 0 },
    { scene: "title", ms: 2500 },
    { scene: "reveal", ms: 900 },
  ];
}
export const CUT_MS = 440;
export const LAST_CUT_MS = 1150;

/** A linha de baixo do título: só afirma o que a conta tem de fato. */
export function filmTagline(total: number, unlocked: number | null): string {
  if (unlocked === null || total === 0) return "Cada marco de faturamento vira uma peça.";
  if (unlocked >= total) return `As ${total} peças já são suas.`;
  if (unlocked === 0) return `${total} peças esperando pelo seu faturamento.`;
  return unlocked === 1 ? `1 de ${total} peças já é sua.` : `${unlocked} de ${total} peças já são suas.`;
}

interface Star { x: number; y: number; z: number; px: number; py: number; tint: number }

/** Poeira vindo na direção da câmera. A velocidade muda com a cena (ref, para não reiniciar o desenho). */
function Warp({ speed }: { speed: React.MutableRefObject<number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0, eased = 0.002;
    const make = (): Star => ({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 2, z: 0.15 + Math.random() * 0.85, px: NaN, py: NaN, tint: Math.random() });
    const stars: Star[] = Array.from({ length: 320 }, make);
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    const frame = () => {
      raf = requestAnimationFrame(frame);
      eased += (speed.current - eased) * 0.06;
      ctx.clearRect(0, 0, w, h);
      const f = Math.max(w, h) * 0.62;
      for (const s of stars) {
        s.z -= eased;
        if (s.z <= 0.02) { Object.assign(s, make(), { z: 1 }); }
        const sx = w / 2 + (s.x / s.z) * f, sy = h / 2 + (s.y / s.z) * f;
        if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) { Object.assign(s, make(), { z: 1 }); continue; }
        const a = Math.min(1, (1 - s.z) * 1.5) * (0.35 + s.tint * 0.5);
        const size = (1 - s.z) * 2.1 + 0.3;
        ctx.strokeStyle = s.tint > 0.72 ? `hsla(150, 30%, 96%, ${a})` : `hsla(156, 82%, ${58 + s.tint * 16}%, ${a})`;
        ctx.lineWidth = size;
        ctx.lineCap = "round";
        ctx.beginPath();
        // Devagar é um ponto; rápido vira um risco, do lugar do quadro anterior até o de agora.
        if (Number.isNaN(s.px) || eased < 0.006) ctx.moveTo(sx, sy); else ctx.moveTo(s.px, s.py);
        ctx.lineTo(sx + 0.01, sy + 0.01);
        ctx.stroke();
        s.px = sx; s.py = sy;
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); };
  }, [speed]);
  return <canvas ref={ref} className="kn-warp" aria-hidden />;
}

const SPEED: Record<FilmScene, number> = { ignite: 0.0016, mark: 0.006, montage: 0.03, title: 0.0035, reveal: 0.05 };

/** O rótulo gigante atrás de cada peça na montagem: "R$ 100K" vira "100K". */
const bigLabel = (label: string) => label.replace(/^R\$\s*/i, "");

export interface OpeningFilmProps {
  awards: AwardItem[];
  /** Quantas peças a conta já conquistou; null enquanto o faturamento não chegou (ou falhou). */
  unlocked: number | null;
  /** A cena final começou: a página já pode acender a sala por baixo. */
  onReveal: () => void;
  onFinish: () => void;
}

export function OpeningFilm({ awards, unlocked, onReveal, onFinish }: OpeningFilmProps) {
  // As peças da montagem ficam fixas desde o primeiro quadro: se a lista mudar no meio, os cortes não pulam.
  const cast = useRef(awards.filter((a) => a.image).slice(0, 9)).current;
  const plan = useMemo(() => filmPlan(cast.length).filter((p) => p.ms > 0), [cast.length]);
  const [step, setStep] = useState(0);
  const [cut, setCut] = useState(0);
  const scene = plan[step].scene;
  const speed = useRef(SPEED.ignite);
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const finish = useRef(onFinish); finish.current = onFinish;
  const reveal = useRef(onReveal); reveal.current = onReveal;

  const end = () => { if (!done.current) { done.current = true; reveal.current(); finish.current(); } };

  useEffect(() => {
    speed.current = SPEED[scene];
    if (scene === "reveal") reveal.current();
    const t = window.setTimeout(() => { if (step + 1 < plan.length) setStep(step + 1); else end(); }, plan[step].ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Cortes da montagem: um por peça, o último dura mais.
  useEffect(() => {
    if (scene !== "montage") return;
    setCut(0);
    const timers = cast.slice(1).map((_, i) => window.setTimeout(() => setCut(i + 1), (i + 1) * CUT_MS));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [scene, cast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); end(); } };
    window.addEventListener("keydown", onKey);
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    root.current?.focus({ preventScroll: true });
    return () => { window.removeEventListener("keydown", onKey); html.style.overflow = before; };
  }, []);

  const piece = cast[Math.min(cut, cast.length - 1)];
  const last = cut === cast.length - 1;

  return createPortal(
    <div ref={root} tabIndex={-1} className="kn-film" data-scene={scene} role="dialog" aria-modal="true" aria-label="Abertura das premiações">
      <Warp speed={speed} />
      {/* As artes entram no cache enquanto as duas primeiras cenas passam. */}
      <div hidden>{cast.map((a) => <img key={a.id} src={a.image ?? undefined} alt="" />)}</div>

      {scene === "ignite" && (
        <div className="kn-shot kn-ignite">
          <span className="kn-streak" aria-hidden />
          <p>Vemprapay apresenta</p>
        </div>
      )}

      {scene === "mark" && (
        <div className="kn-shot kn-mark">
          <span className="kn-streak" aria-hidden />
          <svg viewBox="0 0 240 240" aria-hidden>
            <defs>
              <linearGradient id="kn-mark-g" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="hsl(150 90% 78%)" />
                <stop offset="1" stopColor="hsl(158 100% 36%)" />
              </linearGradient>
              <filter id="kn-mark-glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="9" result="b" />
                <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <path className="kn-mark-ghost" d="M52 44 L120 190 L188 44" pathLength={1} />
            <path className="kn-mark-line" d="M52 44 L120 190 L188 44" pathLength={1} stroke="url(#kn-mark-g)" filter="url(#kn-mark-glow)" />
          </svg>
        </div>
      )}

      {scene === "montage" && piece && (
        <div className="kn-shot kn-montage" key={piece.id} data-last={last ? "" : undefined} data-side={cut % 2 === 0 ? "l" : "r"} style={{ ["--glow" as string]: piece.glow }}>
          <span className="kn-flash" aria-hidden />
          <span className="kn-aura" aria-hidden />
          <span className="kn-big" aria-hidden>{bigLabel(piece.label)}</span>
          <span className="kn-streak" aria-hidden />
          <img src={piece.image ?? undefined} alt="" draggable={false} />
          <p><b>{piece.title}</b><span>{piece.label} em vendas</span></p>
        </div>
      )}

      {(scene === "title" || scene === "reveal") && (
        <div className="kn-shot kn-title">
          <span className="kn-streak" aria-hidden />
          <h2>Premiações</h2>
          <p>{filmTagline(cast.length, unlocked)}</p>
        </div>
      )}

      <span className="kn-bar kn-bar-t" aria-hidden />
      <span className="kn-bar kn-bar-b" aria-hidden />
      <span className="kn-film-grain" aria-hidden />
      <span className="sr-only" role="status">Abertura das premiações em andamento.</span>
      <button type="button" className="kn-skip" onClick={end}>Pular abertura</button>
    </div>,
    document.body,
  );
}
