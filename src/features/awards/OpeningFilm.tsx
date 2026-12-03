import { useEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { Volume2, VolumeX } from "lucide-react";
import type { AwardItem } from "./awards-data";
import { rememberSound, soundWanted, startScore, type ScoreCues, type ScoreHandle } from "./filmScore";
import "./film.css";

/**
 * Abertura das premiações: um filme curto em tela cheia, com som.
 *   1. intro   o corredor ainda escuro, só as luzes de pista ao fundo, e "Vemprapay apresenta";
 *   2. fly     a câmera avança pelo corredor; cada peça acende quando ela chega perto (uma batida para cada);
 *   3. hero    a câmera freia diante da peça maior, que acende com raios de luz;
 *   4. title   um clarão e o título em metal dourado, com quantas peças a conta já tem;
 *   5. reveal  as barras de cinema saem e a sala aparece por baixo.
 * O corredor é 3D de verdade (CSS com perspectiva): cada peça está a uma distância e a câmera é o mundo andando.
 * Toca uma vez por sessão (quem decide é a página), nunca com movimento reduzido; "Pular abertura" e Esc encerram na hora.
 * Três cuidados de quem já quebrou a cara aqui (detalhes no film.css): nada no corredor é girado (tudo fica de frente
 * para a câmera), nenhuma camada 100% opaca fica por cima dele e as imagens não levam `filter`.
 */
export type FilmScene = "intro" | "fly" | "hero" | "title" | "reveal";

const INTRO = 2.0;
/** Tempo entre uma peça e a seguinte no corredor. */
const GAP = 0.64;
const APPROACH = 1.6;
const HERO_HOLD = 1.9;
const TITLE = 3.0;
const REVEAL = 1.0;
/** Distâncias em px do mundo 3D: entre as peças, até a primeira, a que distância da câmera cada uma acende. */
const STEP = 1000;
const FIRST_Z = 1500;
const LIGHT_AT = 1250;
/** A peça maior fica um pouco além do fim do corredor, e a câmera para logo antes dela. */
const HERO_GAP = 700;
const HERO_STOP = 70;
/** Em que ponto da chegada a peça maior acende (0 a 1). */
const HERO_LIGHT = 0.72;

export interface FilmPlan {
  /** Início de cada cena, em segundos. */
  at: Record<FilmScene, number>;
  end: number;
  /** Quando cada peça do corredor acende. */
  hits: number[];
  /** Quando a peça maior acende. */
  hero: number;
  /** Até onde a câmera anda no corredor e onde ela para (px). */
  flyTo: number;
  stopAt: number;
  heroZ: number;
}

/** O roteiro do filme para `sides` peças no corredor (a peça do fim não entra nessa conta). */
export function filmPlan(sides: number): FilmPlan {
  const n = Math.min(Math.max(Math.floor(sides), 0), 8);
  const speed = STEP / GAP;
  const fly = INTRO;
  const hero = fly + n * GAP;
  const title = hero + APPROACH + HERO_HOLD;
  const reveal = title + TITLE;
  const heroZ = FIRST_Z + n * STEP + HERO_GAP;
  return {
    at: { intro: 0, fly, hero, title, reveal },
    end: reveal + REVEAL,
    hits: Array.from({ length: n }, (_, i) => fly + (FIRST_Z + i * STEP - LIGHT_AT) / speed),
    hero: hero + APPROACH * HERO_LIGHT,
    flyTo: n * STEP,
    stopAt: heroZ - HERO_STOP,
    heroZ,
  };
}

export const cuesOf = (plan: FilmPlan): ScoreCues => ({ hits: plan.hits, approach: plan.at.hero, hero: plan.hero, title: plan.at.title, end: plan.end });

/** A linha de baixo do título: só afirma o que a conta tem de fato. */
export function filmTagline(total: number, unlocked: number | null): string {
  if (unlocked === null || total === 0) return "Cada marco de faturamento vira uma peça.";
  if (unlocked >= total) return `As ${total} peças já são suas.`;
  if (unlocked === 0) return `${total} peças esperando pelo seu faturamento.`;
  return unlocked === 1 ? `1 de ${total} peças já é sua.` : `${unlocked} de ${total} peças já são suas.`;
}

/** Números "aleatórios" sempre iguais, para a poeira do corredor não mudar de lugar a cada renderização. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Ember { x: number; y: number; r: number; vy: number; sway: number; phase: number; gold: boolean; life: number }

/** Fagulhas subindo: quase nenhuma no corredor, muitas na chegada. Canvas na resolução da tela (até 2x). */
function Embers({ level }: { level: MutableRefObject<number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0, eased = 0;
    const embers: Ember[] = [];
    const spawn = (): Ember => ({ x: w * (0.5 + (Math.random() - 0.5) * 0.9), y: h * (0.62 + Math.random() * 0.3), r: 0.7 + Math.random() * 1.8, vy: 0.6 + Math.random() * 2.2, sway: 0.2 + Math.random() * 1.1, phase: Math.random() * 6.28, gold: Math.random() < 0.7, life: 1 });
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      eased += (level.current - eased) * 0.05;
      const want = Math.round(eased * 160);
      while (embers.length < want) embers.push(spawn());
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      for (let i = embers.length - 1; i >= 0; i -= 1) {
        const e = embers[i];
        e.y -= e.vy * (0.6 + eased);
        e.x += Math.sin(t / 700 + e.phase) * e.sway;
        e.life -= 0.006;
        if (e.y < -10 || e.life <= 0) { if (embers.length > want) embers.splice(i, 1); else Object.assign(e, spawn()); continue; }
        const a = Math.min(1, e.life * 2) * (0.55 + 0.45 * Math.sin(t / 160 + e.phase));
        const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, e.r * 4);
        g.addColorStop(0, e.gold ? `hsla(44, 100%, 80%, ${a})` : `hsla(152, 90%, 76%, ${a})`);
        g.addColorStop(1, e.gold ? "hsla(36, 100%, 50%, 0)" : "hsla(156, 90%, 45%, 0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r * 4, 0, 6.2832); ctx.fill();
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); };
  }, [level]);
  return <canvas ref={ref} className="hw-embers" aria-hidden />;
}

const EMBERS: Record<FilmScene, number> = { intro: 0, fly: 0.06, hero: 0.1, title: 0.85, reveal: 0.25 };
const sec = (seconds: number) => `${seconds.toFixed(3)}s`;
const px = (n: number) => `${Math.round(n)}px`;

/** As medidas do palco saem da tela de quem abre: em telas estreitas o corredor fecha e as peças encolhem. */
function stageSize() {
  const w = typeof window === "undefined" ? 1440 : window.innerWidth;
  const h = typeof window === "undefined" ? 900 : window.innerHeight;
  const k = Math.min(Math.max(w / 1440, 0.5), 1.15);
  return { k, floor: Math.min(h * 0.27, 250), side: 440 * k, art: Math.max(400 * k, 220), star: Math.min(Math.max(580 * k, 280), h * 0.62), head: Math.max(h * 0.46, 300) };
}

export interface OpeningFilmProps {
  awards: AwardItem[];
  /** Quantas peças a conta já conquistou; null enquanto o faturamento não chegou (ou falhou). */
  unlocked: number | null;
  /** A cena final começou: a página já pode acender a sala por baixo. */
  onReveal: () => void;
  onFinish: () => void;
}

export function OpeningFilm({ awards, unlocked, onReveal, onFinish }: OpeningFilmProps) {
  // O elenco fica fixo desde o primeiro quadro: se a lista mudar no meio, o corredor não se rearruma.
  const cast = useRef(awards.filter((a) => a.image).slice(0, 9)).current;
  const sides = cast.slice(0, -1);
  const star = cast[cast.length - 1] as AwardItem | undefined;
  const plan = useMemo(() => filmPlan(sides.length), [sides.length]);
  const size = useRef(stageSize()).current;
  const [scene, setScene] = useState<FilmScene>("intro");
  const [sound, setSound] = useState(false);
  const level = useRef(EMBERS.intro);
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const born = useRef(0);
  const started = useRef(false);
  const alive = useRef(true);
  const score = useRef<ScoreHandle | null>(null);
  const finish = useRef(onFinish); finish.current = onFinish;
  const reveal = useRef(onReveal); reveal.current = onReveal;

  const end = () => {
    if (done.current) return;
    done.current = true;
    score.current?.stop(); score.current = null;
    reveal.current(); finish.current();
  };

  const play = async (remember: boolean) => {
    const handle = await startScore(cuesOf(plan), () => (started.current ? (performance.now() - born.current) / 1000 : 0));
    if (!handle) return;
    if (done.current || !alive.current || score.current) { handle.stop(); return; }
    score.current = handle;
    setSound(true);
    if (remember) rememberSound(true);
  };

  useEffect(() => {
    alive.current = true;
    const timers: number[] = [];
    // O relógio do roteiro começa junto com a animação do corredor. O navegador só dá a partida nela depois de
    // preparar as imagens, e sem esperar por isso as cenas e o som correriam na frente das luzes.
    const begin = (elapsedMs: number) => {
      if (done.current || started.current || !alive.current) return;
      started.current = true;
      born.current = performance.now() - elapsedMs;
      const after = (seconds: number, run: () => void) => { timers.push(window.setTimeout(run, Math.max(seconds * 1000 - elapsedMs, 0))); };
      (["fly", "hero", "title", "reveal"] as const).forEach((name) => after(plan.at[name], () => {
        level.current = EMBERS[name];
        setScene(name);
        if (name === "reveal") reveal.current();
      }));
      // As fagulhas sobem no instante em que a peça maior acende, não quando a câmera começa a frear.
      after(plan.hero, () => { level.current = 1; });
      after(plan.end, end);
      if (soundWanted()) void play(false);
    };
    const anim = world.current?.getAnimations?.()[0];
    if (anim && anim.pending) {
      void anim.ready.then(() => begin(Number(anim.currentTime) || 0), () => begin(0));
      timers.push(window.setTimeout(() => begin(0), 1500));
    } else begin(Number(anim?.currentTime) || 0);

    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(); } };
    window.addEventListener("keydown", onKey, true);
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    root.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
      started.current = false;
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener("keydown", onKey, true);
      html.style.overflow = before;
      score.current?.stop(); score.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSound = () => {
    if (score.current) { score.current.stop(); score.current = null; setSound(false); rememberSound(false); return; }
    void play(true);
  };

  // O corredor: travessas de luz no chão, lâmpadas de pista, portais e poeira parada no ar (é por eles que se sente a velocidade).
  const set = useMemo(() => {
    const length = plan.heroZ + 500;
    const rand = seeded(7);
    return {
      length,
      ties: Array.from({ length: Math.ceil(length / 250) }, (_, i) => -(i * 250)),
      lamps: Array.from({ length: Math.ceil(length / 250) }, (_, i) => -(100 + i * 250)),
      // Um portal entre uma peça e a seguinte, e nenhum depois da última: a peça maior fica sozinha no fim.
      gates: Array.from({ length: Math.max(Math.round((plan.heroZ - HERO_GAP - FIRST_Z) / STEP) + 1, 1) }, (_, i) => -(FIRST_Z - STEP / 2 + i * STEP)),
      motes: Array.from({ length: 46 }, () => ({ x: (rand() - 0.5) * 2.4, y: -rand() * 1.5 + 0.2, z: -rand() * length, s: 2 + rand() * 3 })),
    };
  }, [plan.heroZ]);

  const vars = {
    "--floor": px(size.floor), "--head": px(size.head), "--art": px(size.art), "--star": px(size.star), "--lane": px(size.side * 1.75),
    "--fly-s": sec(plan.at.fly), "--fly-d": sec(Math.max(plan.at.hero - plan.at.fly, 0.001)), "--fly-to": px(plan.flyTo),
    "--ap-s": sec(plan.at.hero), "--ap-d": sec(APPROACH), "--ap-to": px(plan.stopAt),
    "--hero-t": sec(plan.hero), "--yaw": sec(GAP * 2),
  } as CSSProperties;

  return createPortal(
    <div ref={root} tabIndex={-1} className="hw-film" data-scene={scene} role="dialog" aria-modal="true" aria-label="Abertura das premiações" style={vars}>
      <div className="hw-camera" aria-hidden>
        <div className="hw-drift">
          <div ref={world} className="hw-world">
            {set.ties.map((z) => <span key={z} className="hw-tie" style={{ "--z": px(z) } as CSSProperties} />)}
            {set.lamps.map((z) => [-1, 1].map((side) => (
              <span key={`${z}${side}`} className="hw-lamp" style={{ "--x": px(side * size.side * 1.75), "--z": px(z) } as CSSProperties} />
            )))}
            {set.gates.map((z) => <span key={z} className="hw-gate" style={{ "--z": px(z) } as CSSProperties} />)}
            {set.motes.map((m, i) => (
              <span key={i} className="hw-mote" style={{ "--x": px(m.x * size.side), "--y": px(m.y * size.floor), "--z": px(m.z), "--s": px(m.s) } as CSSProperties} />
            ))}
            {sides.map((a, i) => (
              <div
                key={a.id}
                className="hw-stand"
                style={{ "--x": px((i % 2 === 0 ? -1 : 1) * size.side), "--z": px(-(FIRST_Z + i * STEP)), "--t": sec(plan.hits[i]), "--glow": a.glow } as CSSProperties}
              >
                <span className="hw-beam" />
                <span className="hw-pool" />
                <img className="hw-mirror" src={a.image ?? undefined} alt="" draggable={false} />
                <img className="hw-art" src={a.image ?? undefined} alt="" draggable={false} />
                <p className="hw-tag"><b>{a.label}</b><span>{a.title}</span></p>
              </div>
            ))}
            {star && (
              <div className="hw-stand hw-star" style={{ "--x": "0px", "--z": px(-plan.heroZ), "--t": sec(plan.hero), "--glow": star.glow } as CSSProperties}>
                <span className="hw-rays" />
                <span className="hw-halo" />
                <span className="hw-beam" />
                <span className="hw-pool" />
                <img className="hw-mirror" src={star.image ?? undefined} alt="" draggable={false} />
                <img className="hw-art" src={star.image ?? undefined} alt="" draggable={false} />
                <span className="hw-flare" />
              </div>
            )}
          </div>
        </div>
      </div>
      <span className="hw-haze" aria-hidden />
      <span className="hw-flash" aria-hidden />
      <Embers level={level} />

      {scene === "intro" && (
        <div className="hw-card hw-intro">
          <p>Vemprapay apresenta</p>
          <span className="hw-streak" aria-hidden />
        </div>
      )}
      {scene === "hero" && star && (
        <div className="hw-card hw-name" style={{ "--glow": star.glow, "--t": sec(plan.hero - plan.at.hero + 0.25) } as CSSProperties}>
          <p><b>{star.title}</b><span>{star.label} em vendas</span></p>
        </div>
      )}
      {(scene === "title" || scene === "reveal") && (
        <div className="hw-card hw-title">
          <span className="hw-burst" aria-hidden />
          <span className="hw-rule" aria-hidden />
          <h2>Premiações</h2>
          <span className="hw-rule" aria-hidden />
          <p>{filmTagline(cast.length, unlocked)}</p>
        </div>
      )}

      <span className="hw-bar hw-bar-t" aria-hidden />
      <span className="hw-bar hw-bar-b" aria-hidden />
      <span className="hw-vignette" aria-hidden />
      <span className="hw-grain" aria-hidden />
      <span className="sr-only" role="status">Abertura das premiações em andamento.</span>
      <button type="button" className="hw-btn hw-sound" onClick={toggleSound} aria-pressed={sound}>
        {sound ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}{sound ? "Som ligado" : "Ligar o som"}
      </button>
      <button type="button" className="hw-btn hw-skip" onClick={end}>Pular abertura</button>
    </div>,
    document.body,
  );
}
