import { useEffect, useRef, useState } from "react";
import type { LogoPointer } from "./logoScene";

/**
 * A logo no topo da landing. A peça em 3D (logoScene.ts, WebGL) é baixada depois que a página abre; enquanto isso,
 * e em aparelho sem WebGL, fica o símbolo desenhado em SVG, que também vira com o mouse (só por CSS).
 *
 * Este componente mede o ponteiro uma vez por quadro e entrega para os dois: as variáveis `--mx`/`--my` movem a
 * luz de trás e o símbolo de reserva; o objeto `pointer` é lido pela cena 3D.
 */
export function LogoStage() {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const el = stage.current, cv = canvas.current;
    if (!el || !cv || typeof window.matchMedia !== "function") return undefined;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pointer: LogoPointer = { nx: 0, ny: 0, clientX: 0, clientY: 0, seen: false };

    let frame = 0, lastX = 0, lastY = 0;
    const measure = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      pointer.clientX = lastX; pointer.clientY = lastY;
      pointer.nx = Math.max(-1, Math.min(1, (lastX - (r.left + r.width / 2)) / (window.innerWidth * 0.5)));
      pointer.ny = Math.max(-1, Math.min(1, (lastY - (r.top + r.height / 2)) / (window.innerHeight * 0.55)));
      el.style.setProperty("--mx", pointer.nx.toFixed(3));
      el.style.setProperty("--my", pointer.ny.toFixed(3));
    };
    const onMove = (e: PointerEvent) => {
      lastX = e.clientX; lastY = e.clientY; pointer.seen = true;
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    const onLeave = () => { pointer.seen = false; el.style.setProperty("--mx", "0"); el.style.setProperty("--my", "0"); };
    if (!still) {
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerdown", onMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      window.addEventListener("blur", onLeave);
    }

    let dispose = () => {};
    let gone = false;
    if (typeof window.WebGL2RenderingContext !== "undefined") {
      import("./logoScene")
        .then(({ mountLogo }) => {
          if (gone) return;
          dispose = mountLogo(cv, el, { pointer, still, onFirstFrame: () => setLive(true), onLost: () => setLive(false) }).dispose;
        })
        .catch(() => { /* sem WebGL ou sem rede para o pedaço 3D: fica o símbolo desenhado */ });
    }

    return () => {
      gone = true;
      dispose();
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, []);

  return (
    <div ref={stage} className="lp-mark" role="img" aria-label="Símbolo da Vemprapay" data-live={live ? "" : undefined}>
      <i className="lp-mark-beam" aria-hidden="true" />
      <i className="lp-mark-glow" aria-hidden="true" />
      <i className="lp-mark-pool" aria-hidden="true" />
      <svg className="lp-mark-flat" viewBox="0 0 64 64" aria-hidden="true">
        <defs>
          <linearGradient id="lp-mark-sheen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity=".28" />
            <stop offset=".5" stopColor="#fff" stopOpacity="0" />
            <stop offset="1" stopColor="#000" stopOpacity=".2" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="18" fill="#00A868" />
        <rect width="64" height="64" rx="18" fill="url(#lp-mark-sheen)" />
        <g transform="translate(32 32.5) scale(0.09) translate(-225 -230)">
          <path d="M75 75 L232 385 L375 70" fill="none" stroke="#fff" strokeWidth="78" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="128" y="172" width="194" height="46" rx="23" fill="#fff" stroke="#00A868" strokeWidth="12" />
          <rect x="156" y="190" width="138" height="10" rx="5" fill="#00A868" />
        </g>
      </svg>
      <canvas ref={canvas} aria-hidden="true" />
    </div>
  );
}
