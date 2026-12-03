/**
 * O som da abertura das premiações, feito na hora com a Web Audio (nenhum arquivo de som). É som de dinheiro,
 * a pedido do dono: bips de teclado de caixa eletrônico no começo, notas saindo do caixa a cada placa que acende
 * (mais notas quanto maior a placa), a contadora acelerando na chegada, e caixa registradora com moedas caindo
 * na placa maior e, mais leve, no título. Um grave contínuo bem baixo segura o clima entre um som e outro.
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

  // Sorteio com semente fixa: as notas e moedas caem sempre nos mesmos instantes, ao vivo e na gravação.
  let seed = 20261203;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  /** Liga um som à saída, com um pouco de sala e, quando o navegador tem, um lugar no estéreo. */
  const out = (node: AudioNode, room: number, pan = 0) => {
    if (pan !== 0 && typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(p); send(p, room);
    } else send(node, room);
  };

  // ── Fundo: um grave em ré e lá, bem baixo, só para o filme não ficar "seco" entre um som de dinheiro e outro.
  {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(0));
    g.gain.exponentialRampToValueAtTime(0.022, at(1.6));
    g.gain.linearRampToValueAtTime(0.05, at(cues.hero));
    g.gain.linearRampToValueAtTime(0.028, at(cues.title + 0.8));
    g.gain.linearRampToValueAtTime(0.0001, at(cues.end + 1.2));
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 210;
    for (const f of [55, 73.42, 73.9]) {
      const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = f;
      o.connect(lp); o.start(at(0)); o.stop(at(cues.end + 2));
    }
    lp.connect(g); send(g, 0.25);
  }

  /** Bip do teclado do caixa eletrônico. */
  const beep = (t: number, freq: number, dur: number, level: number) => {
    if (!live(t)) return;
    const o = ctx.createOscillator(); o.type = "square"; o.frequency.value = freq;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = freq * 2.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(t)); g.gain.exponentialRampToValueAtTime(level, at(t + 0.006));
    g.gain.setValueAtTime(level, at(t + dur)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + dur + 0.03));
    o.connect(lp).connect(g); out(g, 0.5); o.start(at(t)); o.stop(at(t + dur + 0.06));
  };

  /** Uma nota passando no rolo: um estalo curto de papel (ruído no médio-agudo) com um toque de corpo embaixo. */
  const flick = (t: number, level: number, pan: number) => {
    if (!live(t)) return;
    const src = ctx.createBufferSource(); src.buffer = noise;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 2300 + rnd() * 2400; bp.Q.value = 1.3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, at(t)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.028));
    src.connect(bp).connect(g); out(g, 0.35, pan);
    src.start(at(t), rnd() * 1.5); src.stop(at(t + 0.04));

    const body = ctx.createBufferSource(); body.buffer = noise;
    const lp = ctx.createBiquadFilter(); lp.type = "bandpass"; lp.frequency.value = 520; lp.Q.value = 0.9;
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(level * 0.7, at(t)); bg.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.02));
    body.connect(lp).connect(bg); out(bg, 0.2, pan);
    body.start(at(t), rnd() * 1.5); body.stop(at(t + 0.03));
  };

  /** O motor do caixa girando enquanto as notas saem. */
  const motor = (from: number, to: number, f0: number, f1: number, level: number) => {
    if (!live(to)) return;
    const o = ctx.createOscillator(); o.type = "sawtooth";
    o.frequency.setValueAtTime(f0, at(from)); o.frequency.linearRampToValueAtTime(f1, at(to));
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 620;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(from)); g.gain.exponentialRampToValueAtTime(level, at(from + 0.05));
    g.gain.setValueAtTime(level, at(to - 0.03)); g.gain.exponentialRampToValueAtTime(0.0001, at(to + 0.03));
    o.connect(lp).connect(g); out(g, 0.3); o.start(at(from)); o.stop(at(to + 0.06));
  };

  /** A bandeja batendo no fim da contagem. */
  const clack = (t: number, level: number) => {
    if (!live(t)) return;
    const src = ctx.createBufferSource(); src.buffer = noise;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 950; bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, at(t)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.07));
    src.connect(bp).connect(g); out(g, 0.5); src.start(at(t)); src.stop(at(t + 0.09));
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(170, at(t)); o.frequency.exponentialRampToValueAtTime(80, at(t + 0.09));
    const og = ctx.createGain();
    og.gain.setValueAtTime(level * 1.4, at(t)); og.gain.exponentialRampToValueAtTime(0.0001, at(t + 0.13));
    o.connect(og); out(og, 0.3); o.start(at(t)); o.stop(at(t + 0.15));
  };

  /** Notas sendo contadas de `from` a `to`, do ritmo `r0` ao `r1` (notas por segundo), com o motor por baixo. */
  const count = (from: number, to: number, r0: number, r1: number, level: number, pan: number) => {
    motor(from, to, 92 + r0 * 1.2, 92 + r1 * 2.2, level * 0.22);
    let t = from, i = 0;
    while (t < to) {
      const k = (t - from) / Math.max(to - from, 0.001);
      flick(t, level * (0.8 + rnd() * 0.4), pan + (i % 2 === 0 ? -0.12 : 0.12));
      t += (1 / (r0 + (r1 - r0) * k)) * (0.94 + rnd() * 0.12);
      i += 1;
    }
  };

  /** Uma moeda: duas parciais agudas e desafinadas entre si, que é o que dá o tilintar de metal. */
  const coin = (t: number, level: number, pan: number) => {
    if (!live(t)) return;
    const f = 3100 + rnd() * 3600, len = 0.07 + rnd() * 0.16;
    for (const [ratio, amount] of [[1, 1], [1.48, 0.55], [2.71, 0.25]] as const) {
      const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = f * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at(t)); g.gain.exponentialRampToValueAtTime(level * amount, at(t + 0.003)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + len));
      o.connect(g); out(g, 0.9, pan); o.start(at(t)); o.stop(at(t + len + 0.02));
    }
  };
  /** Moedas caindo: muitas no começo, espaçando até parar. */
  const coins = (from: number, n: number, span: number, level: number) => {
    for (let i = 0; i < n; i += 1) coin(from + span * Math.pow(i / n, 1.7) + rnd() * 0.03, level * (0.55 + rnd() * 0.6), rnd() * 1.6 - 0.8);
  };

  /** A caixa registradora: o "ca" da gaveta destravando e o "ching" do sino, batido duas vezes. */
  const register = (t: number, level: number) => {
    clack(t, level * 0.9);
    clack(t + 0.075, level * 0.6);
    for (const [when, amount] of [[0.11, 1], [0.2, 0.7]] as const) {
      const tt = t + when;
      if (!live(tt)) continue;
      for (const [f, a, len] of [[2093, 1, 1.6], [2637, 0.5, 1.3], [4186, 0.32, 0.9], [5790, 0.16, 0.5]] as const) {
        const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at(tt)); g.gain.exponentialRampToValueAtTime(level * 0.5 * amount * a, at(tt + 0.004)); g.gain.exponentialRampToValueAtTime(0.0001, at(tt + len));
        o.connect(g); out(g, 1.3); o.start(at(tt)); o.stop(at(tt + len + 0.05));
      }
    }
  };

  /** O peso de cinema por baixo do "ching": um grave que desce. */
  const boom = (t: number, level: number) => {
    if (!live(t)) return;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(92, at(t)); o.frequency.exponentialRampToValueAtTime(34, at(t + 0.7));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at(t)); g.gain.exponentialRampToValueAtTime(level, at(t + 0.02)); g.gain.exponentialRampToValueAtTime(0.0001, at(t + 1.5));
    o.connect(g).connect(dry); o.start(at(t)); o.stop(at(t + 1.6));
  };

  // ── Abertura: alguém digitando a senha no caixa (quatro bips), o bip de "confirma" e o motor acordando.
  const first = cues.hits[0] ?? cues.approach;
  [0.5, 0.74, 0.98, 1.22].forEach((t) => beep(t, 1568, 0.07, 0.05));
  beep(1.56, 2093, 0.06, 0.05); beep(1.68, 2093, 0.1, 0.05);
  if (first > 1.95) motor(1.85, first, 70, 96, 0.03);

  // ── Cada placa que acende: o caixa solta as notas. Quanto maior a placa, mais notas e mais depressa.
  const steps = Math.max(cues.hits.length, 1);
  cues.hits.forEach((t, i) => {
    const k = i / Math.max(steps - 1, 1);
    const next = cues.hits[i + 1] ?? cues.approach;
    const length = Math.min(0.26 + k * 0.2, Math.max(next - t - 0.14, 0.12));
    const side = i % 2 === 0 ? -0.45 : 0.45;
    coin(t, 0.06, side);
    count(t + 0.02, t + 0.02 + length, 20 + k * 6, 26 + k * 12, 0.42, side);
    clack(t + 0.04 + length, 0.26);
  });

  // ── Chegada: a contadora de notas dispara e acelera até a placa maior, e para um instante antes do "ching".
  {
    const from = Math.max(cues.approach, (cues.hits[cues.hits.length - 1] ?? 0) + 0.62);
    const to = cues.hero - 0.07;
    if (to - from > 0.15) count(from, to, 16, 48, 0.42, 0);
  }

  // ── A placa maior: caixa registradora, moedas caindo e o peso por baixo.
  register(cues.hero, 0.5);
  boom(cues.hero, 0.6);
  coins(cues.hero + 0.22, 46, 1.9, 0.09);

  // ── O título: outro "ching", mais leve, e as últimas moedas assentando.
  register(cues.title, 0.34);
  boom(cues.title, 0.34);
  coins(cues.title + 0.25, 22, 2.1, 0.065);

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
