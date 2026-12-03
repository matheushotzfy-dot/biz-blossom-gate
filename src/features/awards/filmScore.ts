/**
 * A trilha da abertura das premiações, feita na hora com a Web Audio (nenhum arquivo de som):
 * um fundo contínuo que cresce, um sopro de ar que sobe durante o corredor, uma batida para cada peça que acende,
 * o metal grave na chegada à peça maior (em lá) e outro, mais aberto, no título (em ré, onde tudo resolve).
 * Funciona igual num AudioContext ao vivo e num OfflineAudioContext (é assim que a gravação de demonstração ganha som).
 */
export interface ScoreCues {
  /** Momento, em segundos, em que cada peça do corredor acende. */
  hits: number[];
  /** Começa a aproximação da peça maior. */
  approach: number;
  /** A peça maior acende (o golpe principal). */
  hero: number;
  /** Entra o título. */
  title: number;
  /** Fim do filme (a trilha some um pouco depois). */
  end: number;
}

const SOUND_KEY = "vp-awards-sound";

/** O som da abertura vem ligado; quem desligar fica com ele desligado neste aparelho. */
export function soundWanted(): boolean {
  try { return localStorage.getItem(SOUND_KEY) !== "off"; } catch { return true; }
}
export function rememberSound(on: boolean): void {
  try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* sem armazenamento: vale só nesta visita */ }
}

function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  for (let c = 0; c < 2; c += 1) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1;
  }
  return buf;
}

/** Resposta de sala grande, feita de ruído que decai: dá o tamanho de "cinema" a tudo o que passa por ela. */
function hallImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  for (let c = 0; c < 2; c += 1) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i += 1) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.6);
  }
  return buf;
}

function softClip(amount: number): Float32Array {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * amount); }
  return curve;
}

/**
 * Agenda a trilha inteira a partir de `ctx.currentTime` (ou de 0, num contexto offline).
 * `offset` pula o que já passou quando o som é ligado no meio do filme. Devolve o ganho geral, para silenciar ao pular.
 */
export function scheduleScore(ctx: BaseAudioContext, cues: ScoreCues, offset = 0): GainNode {
  const t0 = ctx.currentTime - offset;
  const at = (t: number) => Math.max(t0 + t, ctx.currentTime);
  const live = (t: number) => t >= offset - 0.05;

  const master = ctx.createGain();
  master.gain.value = 0.8;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10; limiter.knee.value = 8; limiter.ratio.value = 8; limiter.attack.value = 0.004; limiter.release.value = 0.2;
  master.connect(limiter).connect(ctx.destination);
  // Some no fim (e também se o filme for pulado, quando quem chama zera este ganho).
  master.gain.setValueAtTime(0.8, at(cues.end - 0.4));
  master.gain.linearRampToValueAtTime(0.0001, at(cues.end + 1.6));

  const reverb = ctx.createConvolver();
  reverb.buffer = hallImpulse(ctx, 3.2);
  const wet = ctx.createGain(); wet.gain.value = 0.42;
  reverb.connect(wet).connect(master);
  const dry = ctx.createGain(); dry.gain.value = 1;
  dry.connect(master);
  const send = (node: AudioNode, amount = 1) => { const g = ctx.createGain(); g.gain.value = amount; node.connect(dry); node.connect(g).connect(reverb); };

  const noise = noiseBuffer(ctx, 2);

  // ── Fundo contínuo em ré: um grave que cresce até a peça maior e, por cima, a quinta (ré e lá) bem baixinho,
  //    que é o que se ouve em caixa pequena de notebook e celular. Tudo o mais na trilha gira em torno dessas duas notas.
  {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(0));
    g.gain.exponentialRampToValueAtTime(0.03, at(1.6));
    g.gain.linearRampToValueAtTime(0.075, at(cues.hero));
    g.gain.linearRampToValueAtTime(0.04, at(cues.title + 0.8));
    g.gain.linearRampToValueAtTime(0.0001, at(cues.end + 1.2));
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 210;
    for (const f of [55, 73.42, 73.9]) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f;
      o.connect(lp); o.start(at(0)); o.stop(at(cues.end + 2));
    }
    lp.connect(g); send(g, 0.25);

    const pad = ctx.createGain();
    pad.gain.setValueAtTime(0.0001, at(0.2));
    pad.gain.exponentialRampToValueAtTime(0.016, at(2));
    pad.gain.linearRampToValueAtTime(0.034, at(cues.hero));
    pad.gain.linearRampToValueAtTime(0.02, at(cues.title + 1));
    pad.gain.linearRampToValueAtTime(0.0001, at(cues.end + 1.2));
    for (const [f, cents] of [[146.83, -6], [146.83, 7], [220, 4]] as const) {
      const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = f; o.detune.value = cents;
      o.connect(pad); o.start(at(0.2)); o.stop(at(cues.end + 2));
    }
    send(pad, 1.2);
  }

  // ── Ar que sobe durante o corredor e estoura na chegada.
  {
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(220, at(0.6));
    bp.frequency.exponentialRampToValueAtTime(900, at(cues.approach));
    bp.frequency.exponentialRampToValueAtTime(5200, at(cues.hero));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(0.6));
    g.gain.exponentialRampToValueAtTime(0.02, at(cues.approach));
    g.gain.exponentialRampToValueAtTime(0.2, at(cues.hero - 0.02));
    g.gain.exponentialRampToValueAtTime(0.0001, at(cues.hero + 0.12));
    src.connect(bp).connect(g); send(g, 0.6);
    src.start(at(0.6)); src.stop(at(cues.hero + 0.3));
  }

  // ── Uma batida para cada peça que acende: o corpo grave, um baque no médio (o que a caixa pequena reproduz)
  //    e um sino curto que sobe um tom a cada peça, até chegar no ré da peça maior.
  cues.hits.forEach((t, i) => {
    if (!live(t)) return;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(110, at(t)); o.frequency.exponentialRampToValueAtTime(40, at(t + 0.3));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(t)); g.gain.exponentialRampToValueAtTime(0.5, at(t + 0.012)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.6));
    o.connect(g); send(g, 0.4); o.start(at(t)); o.stop(at(t + 0.7));

    const thud = ctx.createBufferSource(); thud.buffer = noise;
    const tlp = ctx.createBiquadFilter(); tlp.type = "bandpass"; tlp.frequency.value = 320; tlp.Q.value = 0.8;
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.32, at(t)); tg.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.22));
    thud.connect(tlp).connect(tg); send(tg, 0.9); thud.start(at(t)); thud.stop(at(t + 0.3));

    const steps = cues.hits.length;
    const bell = ctx.createOscillator(); bell.type = "triangle"; bell.frequency.value = 1174.66 * Math.pow(2, (-2 * (steps - i)) / 12);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, at(t)); bg.gain.exponentialRampToValueAtTime(0.085, at(t + 0.01)); bg.gain.exponentialRampToValueAtTime(0.0001, at(t + 1.2));
    bell.connect(bg); send(bg, 1.4); bell.start(at(t)); bell.stop(at(t + 1.3));

    const click = ctx.createBufferSource(); click.buffer = noise;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 3800;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.09, at(t)); cg.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.08));
    click.connect(hp).connect(cg); send(cg, 0.8); click.start(at(t)); click.stop(at(t + 0.12));
  });

  // ── O metal grave: várias ondas dente de serra levemente desafinadas, saturadas, com o filtro abrindo e fechando.
  const brass = (t: number, root: number, level: number, length: number) => {
    if (!live(t)) return;
    const shaper = ctx.createWaveShaper(); shaper.curve = softClip(2.4);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(160, at(t)); lp.frequency.exponentialRampToValueAtTime(2100, at(t + 0.16)); lp.frequency.exponentialRampToValueAtTime(240, at(t + length));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(t)); g.gain.exponentialRampToValueAtTime(level, at(t + 0.06)); g.gain.setValueAtTime(level, at(t + 0.3)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + length));
    for (const [ratio, cents] of [[1, -9], [1, 8], [2, -5], [2, 6], [3, 0], [0.5, 0]] as const) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = root * ratio; o.detune.value = cents;
      const og = ctx.createGain(); og.gain.value = ratio === 0.5 ? 0.5 : ratio === 3 ? 0.12 : 0.26;
      o.connect(og).connect(shaper); o.start(at(t)); o.stop(at(t + length + 0.1));
    }
    shaper.connect(lp).connect(g); send(g, 0.9);
    // O soco de subgrave que acompanha.
    const sub = ctx.createOscillator(); sub.type = "sine";
    sub.frequency.setValueAtTime(root * 1.5, at(t)); sub.frequency.exponentialRampToValueAtTime(root * 0.5, at(t + 0.5));
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, at(t)); sg.gain.exponentialRampToValueAtTime(level * 1.5, at(t + 0.02)); sg.gain.exponentialRampToValueAtTime(0.0001, at(t + 1.3));
    sub.connect(sg).connect(dry); sub.start(at(t)); sub.stop(at(t + 1.4));
  };
  brass(cues.hero, 55, 0.3, 2.6);
  brass(cues.title, 73.42, 0.24, 3.2);

  // ── Brilho no título: um acorde aberto em sinos, bem ao fundo.
  if (live(cues.title)) {
    [293.66, 440, 587.33, 880, 1174.66].forEach((f, i) => {
      const t = cues.title + 0.08 + i * 0.07;
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at(t)); g.gain.exponentialRampToValueAtTime(0.045, at(t + 0.02)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + 2.8));
      o.connect(g); send(g, 1.8); o.start(at(t)); o.stop(at(t + 3));
    });
  }

  return master;
}

export interface ScoreHandle { stop: () => void }

/**
 * Abre o som da abertura. `elapsed` diz em que segundo o filme está, para a trilha entrar no ponto certo.
 * Devolve null quando o navegador não deixa tocar agora (página aberta sem nenhum clique antes, por exemplo).
 */
export async function startScore(cues: ScoreCues, elapsed: () => number): Promise<ScoreHandle | null> {
  type Ctor = typeof AudioContext;
  const Ctx: Ctor | undefined = typeof window === "undefined" ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext);
  if (!Ctx) return null;
  let ctx: AudioContext;
  try { ctx = new Ctx(); } catch { return null; }
  if (ctx.state !== "running") {
    // Sem clique anterior o resume() fica pendente para sempre: espera pouco e desiste.
    try { await Promise.race([ctx.resume(), new Promise((r) => window.setTimeout(r, 350))]); } catch { /* cai no teste abaixo */ }
  }
  if (ctx.state !== "running") { void ctx.close().catch(() => undefined); return null; }
  const master = scheduleScore(ctx, cues, Math.max(elapsed(), 0));
  let closed = false;
  return {
    stop: () => {
      if (closed) return;
      closed = true;
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
        master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
      } catch { /* contexto já fechado */ }
      window.setTimeout(() => { void ctx.close().catch(() => undefined); }, 500);
    },
  };
}
