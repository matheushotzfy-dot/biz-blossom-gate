/**
 * A logo da Vemprapay em 3D de verdade (WebGL, three.js), para o topo da landing.
 *
 * A peça é o próprio símbolo: a placa verde com o V em metal polido por cima. Os reflexos vêm de um estúdio de luz
 * montado aqui mesmo (nenhum arquivo é baixado) e a luz principal projeta a sombra do V na placa.
 *
 * O que ela faz:
 *  - abertura: gira de lado até ficar de frente enquanto as luzes sobem e um facho passa por ela, uma vez;
 *  - mouse: vira na direção do ponteiro, com peso; uma luz acompanha o ponteiro e o brilho corre pelas bordas;
 *  - em cima dela: sobe, as camadas se afastam (placa, V, barra) e o facho passa de novo;
 *  - clique ou toque: dá uma volta inteira;
 *  - rolagem: deita para trás e sobe enquanto a página desce.
 *
 * Este arquivo só é baixado depois que a página abriu (import dinâmico em LogoStage.tsx), porque o three.js é
 * pesado. Sem WebGL, com a aba escondida ou com a peça fora da tela, nada roda.
 */
import {
  CanvasTexture, Color, DirectionalLight, DoubleSide, ExtrudeGeometry, Group, HemisphereLight, Mesh, MeshBasicMaterial,
  MeshPhysicalMaterial, NeutralToneMapping, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  Path, PointLight, Raycaster, Scene, Shape, Vector2, WebGLRenderer,
} from "three";
import type { BufferGeometry } from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** O ponteiro, medido pelo LogoStage: posição em relação ao meio da peça (-1 a 1) e na janela (pixels). */
export interface LogoPointer { nx: number; ny: number; clientX: number; clientY: number; seen: boolean }

export interface LogoOptions {
  pointer: LogoPointer;
  /** "Reduzir movimento" ligado: a peça fica parada, de frente, levemente virada. */
  still: boolean;
  onFirstFrame: () => void;
  onLost: () => void;
}

export interface LogoHandle { dispose: () => void }

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (v: number) => { const k = clamp(v, 0, 1); return k * k * (3 - 2 * k); };
/** Aproxima `from` de `to` com o mesmo peso em qualquer taxa de quadros. */
const ease = (from: number, to: number, speed: number, dt: number) => from + (to - from) * (1 - Math.exp(-speed * dt));

/* ── Desenho ──
   As medidas saem do SVG da marca (VenxpayLogo.tsx): placa de 64 com canto 18 e o V em
   `translate(32 32.5) scale(.09) translate(-225 -230)`. Aqui a placa mede 2 de lado e o y aponta para cima. */
const U = 2 / 64;
const fromMark = (x: number, y: number): [number, number] => [(32 + 0.09 * (x - 225) - 32) * U, -(32.5 + 0.09 * (y - 230) - 32) * U];
const MARK = 0.09 * U; // uma unidade do desenho do V, em unidades da cena

/* Os contornos são listas de pontos calculadas aqui, sem ponto repetido: emendar reta com arco pelas curvas do
   three deixa arestas de tamanho quase zero, e o chanfro dobra nesses lugares. */
function arc(out: Vector2[], cx: number, cy: number, r: number, from: number, to: number, n: number, skipFirst = false) {
  for (let i = skipFirst ? 1 : 0; i <= n; i++) {
    const t = from + ((to - from) * i) / n;
    out.push(new Vector2(cx + r * Math.cos(t), cy + r * Math.sin(t)));
  }
}

function roundedRect(w: number, h: number, r: number, n = 18): Vector2[] {
  const pts: Vector2[] = [], x = w / 2 - r, y = h / 2 - r, q = Math.PI / 2;
  arc(pts, x, -y, r, -q, 0, n); arc(pts, x, y, r, 0, q, n); arc(pts, -x, y, r, q, 2 * q, n); arc(pts, -x, -y, r, 2 * q, 3 * q, n);
  return pts;
}

/** Um traço de ponta redonda de `a` até `b`, com raio `r` (anti-horário). */
function capsule(a: [number, number], b: [number, number], r: number, n = 18): Vector2[] {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), q = Math.PI / 2, pts: Vector2[] = [];
  arc(pts, a[0], a[1], r, ang + q, ang + 3 * q, n);
  arc(pts, b[0], b[1], r, ang - q, ang + q, n);
  return pts;
}

/** Sólido com as bordas arredondadas; o contorno de frente fica exatamente do tamanho do desenho. */
function solid(shape: Shape, depth: number, bevel: number): BufferGeometry {
  const g = new ExtrudeGeometry(shape, {
    depth, curveSegments: 1, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 6,
  });
  // O fundo do sólido fica em z = 0.
  g.translate(0, 0, bevel);
  return toCreasedNormals(g, 0.6);
}

/** O estúdio: uma sala verde-escura com painéis de luz. É dele que saem os reflexos no metal e no esmalte. */
function buildStudio(renderer: WebGLRenderer) {
  const room = new Scene();
  room.background = new Color(0x031c13);
  const panel = (w: number, h: number, color: number, power: number, at: [number, number, number]) => {
    const mat = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power), side: DoubleSide });
    mat.toneMapped = false;
    const m = new Mesh(new PlaneGeometry(w, h), mat);
    m.position.set(...at); m.lookAt(0, 0, 0); room.add(m);
  };
  panel(9, 5, 0xffffff, 10, [-5, 7, 5]);      // luz principal, alta, à esquerda
  panel(1.4, 10, 0xf2fff9, 9, [8, 1, 2.5]);   // faixa estreita à direita: o risco de luz nas bordas
  panel(1.1, 9, 0xffffff, 6, [-8, -1, 1]);    // faixa à esquerda
  panel(12, 3, 0x12e88c, 2.4, [0, -7, 4]);    // verde da marca vindo de baixo
  panel(7, 7, 0xd9ffee, 2.2, [0, 2, -9]);     // luz de trás, para o verso
  panel(5, 2.2, 0xffffff, 5, [2, 3, 9]);      // janela atrás da câmera: o brilho largo de frente
  const pmrem = new PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.035);
  pmrem.dispose();
  room.traverse((o) => { const m = o as Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as MeshBasicMaterial).dispose(); } });
  return target;
}

/** Sombra de contato no "chão", embaixo da peça: um disco que some nas bordas. */
function shadowTexture(): CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(0,0,0,.9)"); g.addColorStop(0.45, "rgba(0,0,0,.42)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(c);
}

export function mountLogo(canvas: HTMLCanvasElement, stage: HTMLElement, opts: LogoOptions): LogoHandle {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const scene = new Scene();
  const studio = buildStudio(renderer);
  scene.environment = studio.texture;

  const camera = new PerspectiveCamera(27, 1, 0.1, 40);
  camera.position.set(0, 0.1, 6.9);
  camera.lookAt(0, 0, 0);

  /* ── Materiais ── */
  const enamel = new MeshPhysicalMaterial({ color: 0x00a868, roughness: 0.34, metalness: 0.12, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.95 });
  const metal = new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.38, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.2 });

  /* ── Peças ── */
  const lift = new Group();   // sobe, desce, cresce
  const tilt = new Group();   // vira
  lift.add(tilt); scene.add(lift);

  const PLATE_D = 0.34, PLATE_B = 0.07;
  const plate = new Mesh(solid(new Shape(roundedRect(2, 2, 18 * U, 26)), PLATE_D, PLATE_B), enamel);
  const half = (PLATE_D + PLATE_B * 2) / 2;
  plate.position.z = -half;
  plate.receiveShadow = true; plate.castShadow = true;
  tilt.add(plate);
  const face = half; // z da frente da placa

  // O V: duas hastes de ponta redonda que se encontram embaixo.
  const R = 39 * MARK;
  const [a, b, c] = [fromMark(75, 75), fromMark(232, 385), fromMark(375, 70)];
  const strokes = new Group();
  for (const [p, q] of [[a, b], [c, b]] as const) {
    const m = new Mesh(solid(new Shape(capsule(p, q, R)), 0.11, 0.03), metal);
    m.castShadow = true; m.receiveShadow = true; strokes.add(m);
  }
  const V_TOP = 0.11 + 0.06;
  strokes.position.z = face - 0.02;
  tilt.add(strokes);

  // A barra: um leito de esmalte verde (o contorno que separa a barra do V) e, por cima, a pílula de metal com o rasgo.
  const mid = fromMark(225, 195);
  const along = (halfLen: number): [[number, number], [number, number]] => [[mid[0] - halfLen, mid[1]], [mid[0] + halfLen, mid[1]]];
  const bedR = 31 * MARK, barR = 17.5 * MARK, slotR = 5.5 * MARK;
  const bed = new Mesh(solid(new Shape(capsule(...along(103 * MARK - bedR), bedR)), V_TOP - 0.012, 0.012), enamel);
  bed.position.z = face - 0.02; bed.receiveShadow = true;
  tilt.add(bed);
  const barShape = new Shape(capsule(...along(91 * MARK - barR), barR));
  barShape.holes.push(new Path(capsule(...along(69 * MARK - slotR), slotR, 10)));
  const bar = new Mesh(solid(barShape, 0.2, 0.022), metal);
  bar.castShadow = true; bar.receiveShadow = true;
  bar.position.z = face - 0.02;
  tilt.add(bar);
  const BASE_Z = face - 0.02;

  // Sombra de contato
  const FLOOR_Y = -1.36;
  const floorTex = shadowTexture();
  const floorMat = new MeshBasicMaterial({ map: floorTex, transparent: true, depthWrite: false, opacity: 0.6, color: 0x00150d });
  const floor = new Mesh(new PlaneGeometry(3.3, 1.7), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR_Y;
  scene.add(floor);

  /* ── Luzes ── */
  const key = new DirectionalLight(0xffffff, 2.3);
  key.position.set(-2.6, 3.4, 4.6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -1.8; key.shadow.camera.right = 1.8; key.shadow.camera.top = 1.8; key.shadow.camera.bottom = -1.8;
  key.shadow.camera.near = 1; key.shadow.camera.far = 14;
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 5;
  scene.add(key);
  const rim = new DirectionalLight(0x3dffb0, 3);
  rim.position.set(3.2, 1.2, -3);
  scene.add(rim);
  const rimTop = new DirectionalLight(0xffffff, 1.6);
  rimTop.position.set(-2.5, 3.5, -3.5);
  scene.add(rimTop);
  const fill = new HemisphereLight(0xffffff, 0x0b4a30, 0.85);
  scene.add(fill);
  const follow = new PointLight(0xeafff5, 0, 7, 2);   // acompanha o ponteiro
  scene.add(follow);
  const sweepLight = new PointLight(0xffffff, 0, 5, 2); // o facho que passa
  scene.add(sweepLight);

  /* ── Estado ── */
  const ptr = opts.pointer;
  const ray = new Raycaster(), ndc = new Vector2();
  const s = {
    age: opts.still ? 99 : 0, t: 0,
    yaw: 0, pitch: 0, hover: 0, hot: false, presence: 0,
    spin: 0, spinFrom: 0, spinTo: 0, spinT: 1,
    sweep: opts.still ? 9 : -0.55, scroll: 0,
  };

  const size = () => {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Em tela estreita e alta a peça continua cabendo na largura.
    camera.fov = camera.aspect < 1 ? 2 * Math.atan(Math.tan((27 * Math.PI) / 360) / camera.aspect) * (180 / Math.PI) : 27;
    camera.updateProjectionMatrix();
  };

  const hitTest = () => {
    if (!ptr.seen) return false;
    const r = canvas.getBoundingClientRect();
    if (r.width === 0) return false;
    ndc.set(((ptr.clientX - r.left) / r.width) * 2 - 1, -(((ptr.clientY - r.top) / r.height) * 2 - 1));
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return false;
    ray.setFromCamera(ndc, camera);
    return ray.intersectObject(plate, false).length > 0;
  };

  const startSpin = () => {
    if (opts.still || s.spinT < 1) return;
    const dir = ptr.seen && ptr.nx < 0 ? -1 : 1;
    s.spinFrom = s.spin; s.spinTo = s.spin + dir * TAU; s.spinT = 0;
    s.sweep = -0.2;
  };

  /** Avança o estado em `dt` segundos e desenha um quadro. */
  const step = (dt: number) => {
    s.t += dt; s.age += dt;
    const intro = 1 - Math.pow(1 - clamp(s.age / 2.1, 0, 1), 4);
    const lightsUp = 0.1 + 0.9 * smooth(s.age / 1.5);

    const hot = hitTest();
    if (hot !== s.hot) {
      s.hot = hot;
      if (hot) { stage.dataset.hot = ""; if (s.sweep > 1.1 && !opts.still) s.sweep = -0.15; } else delete stage.dataset.hot;
    }
    s.hover = ease(s.hover, hot && !opts.still ? 1 : 0, hot ? 7 : 4, dt);
    s.presence = ease(s.presence, ptr.seen ? 1 : 0, 3, dt);
    s.scroll = ease(s.scroll, clamp(window.scrollY / Math.max(1, window.innerHeight * 0.85), 0, 1.3), 10, dt);

    // Para onde olhar: o ponteiro manda; sem ponteiro, um balanço lento.
    const sway = opts.still ? 0 : 1 - 0.55 * s.presence;
    const wantYaw = (opts.still ? -0.32 : ptr.nx * 0.6 * s.presence) + (-0.3 + Math.sin(s.t * 0.42) * 0.22) * sway;
    const wantPitch = (opts.still ? 0.12 : ptr.ny * 0.4 * s.presence) + (0.1 + Math.sin(s.t * 0.31 + 1) * 0.07) * sway;
    s.yaw = ease(s.yaw, wantYaw, 4.2, dt);
    s.pitch = ease(s.pitch, wantPitch, 4.2, dt);

    if (s.spinT < 1) {
      s.spinT = Math.min(1, s.spinT + dt / 1.35);
      const k = s.spinT < 0.5 ? 4 * s.spinT ** 3 : 1 - Math.pow(-2 * s.spinT + 2, 3) / 2;
      s.spin = s.spinFrom + (s.spinTo - s.spinFrom) * k;
    }

    tilt.rotation.y = s.yaw + s.spin + (1 - intro) * -2.3;
    tilt.rotation.x = s.pitch - s.scroll * 0.55 + (1 - intro) * 0.25;
    tilt.rotation.z = Math.sin(s.t * 0.27) * 0.02 * sway;
    const bob = opts.still ? 0 : Math.sin(s.t * 0.9) * 0.045;
    lift.position.y = bob + s.scroll * 0.4 + s.hover * 0.04;
    lift.scale.setScalar((0.84 + 0.16 * intro) * (1 + s.hover * 0.05) * (1 - s.scroll * 0.08));

    // As camadas se afastam quando o ponteiro está em cima.
    strokes.position.z = BASE_Z + s.hover * 0.07;
    bed.position.z = BASE_Z + s.hover * 0.07;
    bar.position.z = BASE_Z + s.hover * 0.2;

    floor.position.y = FLOOR_Y + s.scroll * 0.1;
    floor.scale.setScalar(1 - bob * 1.4 - s.hover * 0.1);
    floorMat.opacity = (0.55 - bob * 2 - s.hover * 0.12) * lightsUp * (1 - s.scroll * 0.5);

    key.intensity = 2.3 * lightsUp;
    rim.intensity = 3 * lightsUp; rimTop.intensity = 1.6 * lightsUp; fill.intensity = 0.85 * lightsUp;
    scene.environmentIntensity = 0.25 + 0.75 * lightsUp;

    follow.position.set(ptr.nx * 2.3, -ptr.ny * 1.9 + lift.position.y, 1.75);
    follow.intensity = s.presence * (2.4 + 2.2 * s.hover) * lightsUp;

    // O facho: uma luz que atravessa a peça da esquerda para a direita.
    if (s.sweep < 2) s.sweep += dt / 1.15;
    const sw = clamp(s.sweep, 0, 1);
    sweepLight.position.set(-2.6 + sw * 5.2, 0.5 + lift.position.y, 1.15);
    sweepLight.intensity = s.sweep > 0 && s.sweep < 1 ? Math.sin(sw * Math.PI) ** 2 * 13 : 0;

    renderer.render(scene, camera);
  };

  /* ── Laço ── */
  let raf = 0, last = 0, first = true, visible = true, lost = false, manual = false;
  const running = () => visible && !document.hidden && !lost && !manual;
  const frame = (now: number) => {
    raf = 0;
    if (!running()) return;
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;
    last = now;
    step(dt);
    if (first) { first = false; opts.onFirstFrame(); }
    if (!opts.still) raf = requestAnimationFrame(frame);
  };
  const wake = () => { if (!raf && running()) { last = 0; raf = requestAnimationFrame(frame); } };

  const onResize = () => { size(); if (opts.still) wake(); };
  const resizeObs = typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
  resizeObs?.observe(canvas);
  const seeObs = typeof IntersectionObserver === "function"
    ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }, { rootMargin: "120px" })
    : null;
  seeObs?.observe(stage);
  const onVisibility = () => wake();
  const onClick = () => { if (s.hot) startSpin(); };
  const onLost = (e: Event) => { e.preventDefault(); lost = true; opts.onLost(); };
  const onRestored = () => { lost = false; wake(); };
  document.addEventListener("visibilitychange", onVisibility);
  stage.addEventListener("click", onClick);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  size();
  wake();

  // Só no desenvolvimento: deixa o roteiro de gravação avançar quadro a quadro.
  if (import.meta.env.DEV) {
    (window as unknown as { __vpLogo?: unknown }).__vpLogo = {
      manual: () => { manual = true; if (raf) cancelAnimationFrame(raf); raf = 0; },
      step: (dt: number) => { step(dt); if (first) { first = false; opts.onFirstFrame(); } },
      spin: startSpin,
    };
  }

  return {
    dispose: () => {
      if (raf) cancelAnimationFrame(raf);
      resizeObs?.disconnect(); seeObs?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      stage.removeEventListener("click", onClick);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      delete stage.dataset.hot;
      scene.traverse((o) => { const m = o as Mesh; if (m.isMesh) m.geometry.dispose(); });
      enamel.dispose(); metal.dispose(); floorMat.dispose(); floorTex.dispose(); studio.dispose();
      renderer.dispose();
    },
  };
}
