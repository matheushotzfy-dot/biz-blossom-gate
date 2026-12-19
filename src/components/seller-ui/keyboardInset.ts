/**
 * Teclado virtual do celular e os popups em folha de baixo (`.vp-dlg`).
 *
 * No iPhone e no Android o teclado abre POR CIMA da página: a folha continua presa no fim da tela e o botão
 * principal some atrás das teclas. Aqui medimos quanto do fim da tela o teclado cobre (pelo `visualViewport`)
 * e gravamos em `--vp-kb` no `<html>`; o `dialog.css` usa a variável para subir e encolher a folha.
 * Sem `visualViewport` (navegador antigo, testes) nada acontece e a folha fica como sempre foi.
 */

/** Menos que isso não é teclado: é a barra do navegador entrando e saindo. */
const MIN_KEYBOARD = 80;

export interface ViewportLike { height: number; offsetTop: number; scale?: number }

/** Quantos px do fim da tela estão cobertos. Com zoom de pinça devolve 0 (a conta não vale). */
export function keyboardInset(viewport: ViewportLike | null | undefined, layoutHeight: number): number {
  if (!viewport || !Number.isFinite(layoutHeight)) return 0;
  if ((viewport.scale ?? 1) > 1.01) return 0;
  const covered = Math.round(layoutHeight - viewport.height - viewport.offsetTop);
  return covered >= MIN_KEYBOARD ? covered : 0;
}

/** Liga a medição uma vez por página. Devolve a função que desliga (usada nos testes). */
export function watchKeyboard(win: Window = window): () => void {
  const vv = win.visualViewport;
  const root = win.document.documentElement;
  if (!vv) return () => undefined;
  let last = -1;
  const apply = () => {
    const inset = keyboardInset(vv, root.clientHeight);
    if (inset === last) return;
    last = inset;
    if (inset > 0) {
      root.style.setProperty("--vp-kb", `${inset}px`);
      root.classList.add("vp-kb-open");
      // a folha acabou de encolher: traz para dentro o campo em que a pessoa está digitando
      win.requestAnimationFrame(() => {
        const el = win.document.activeElement;
        if (el && el.closest(".vp-dlg") && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
      });
    } else {
      root.style.removeProperty("--vp-kb");
      root.classList.remove("vp-kb-open");
    }
  };
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  apply();
  return () => {
    vv.removeEventListener("resize", apply);
    vv.removeEventListener("scroll", apply);
    root.style.removeProperty("--vp-kb");
    root.classList.remove("vp-kb-open");
  };
}

let started = false;
/** Chamado pelo kit ao carregar; repetir a chamada não liga duas vezes. */
export function startKeyboardWatch() {
  if (started || typeof window === "undefined" || !window.visualViewport) return;
  started = true;
  watchKeyboard(window);
}
