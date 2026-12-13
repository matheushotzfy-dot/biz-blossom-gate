import { useEffect } from "react";

/**
 * Profundidade com a rolagem. Cada elemento com `data-depth` recebe `--t`: -1 quando está entrando por baixo da
 * tela, 0 quando o meio dele está no meio da tela e 1 quando sai por cima. O CSS usa esse número para inclinar a
 * peça e deslocar os cartões que flutuam na frente dela (cada um num ritmo, o que dá a sensação de distância).
 *
 * Um ouvinte só para a página inteira, uma conta por quadro (requestAnimationFrame) e nenhuma releitura de layout
 * além do `getBoundingClientRect`. Com "reduzir movimento" ligado, nada é ligado e as peças ficam paradas (--t = 0).
 */
export function useDepthScroll(): void {
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const items = [...document.querySelectorAll<HTMLElement>("[data-depth]")];
    if (items.length === 0) return undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const vh = window.innerHeight || 1;
      for (const el of items) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) continue;
        const t = (r.top + r.height / 2 - vh / 2) / (vh / 2 + r.height / 2);
        el.style.setProperty("--t", Math.max(-1, Math.min(1, -t)).toFixed(3));
      }
    };
    const queue = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    return () => {
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
}

/**
 * O fundo da página: o verde da marca com luzes que se movem devagar e os anéis do cartão de saldo do painel.
 * Fica fixo atrás de tudo. São só gradientes e `transform` (nada de filtro de desfoque nem de imagem).
 */
export function Sky() {
  return (
    <div className="lp-sky" aria-hidden="true">
      <i className="lp-sky-a" />
      <i className="lp-sky-b" />
      <i className="lp-sky-c" />
      <i className="lp-sky-d" />
      <i className="lp-sky-beam" />
      <i className="lp-sky-rings" />
    </div>
  );
}
