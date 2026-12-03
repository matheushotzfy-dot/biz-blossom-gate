import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * O popup das premiações: ocupa a tela inteira por cima do painel (no computador sobra uma moldura do painel escurecido
 * em volta; no celular é a tela toda). Fica num portal no `body`, abaixo dos diálogos de verdade (o de resgate abre por
 * cima dele) e acima de todo o resto do painel: enquanto está aberto, `html.vp-gala` isola o app numa camada própria.
 * Esc e o clique fora chamam `onEscape` (a página decide: fechar os bastidores ou o popup).
 */
export function GalaPopup({ onEscape, children, backstage, onBackstageClose, covered = false }: {
  onEscape: () => void;
  /** A abertura está tocando por cima: quando ela sai, o foco volta para o popup. */
  covered?: boolean;
  children: ReactNode;
  /** Os bastidores (resgates e regras) cobrem a sala quando presentes. */
  backstage?: ReactNode;
  onBackstageClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const escape = useRef(onEscape); escape.current = onEscape;
  const open = !!backstage;

  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("vp-gala");
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      const el = box.current;
      if (!el) return;
      // Um diálogo por cima (o de resgate, um menu) cuida do próprio teclado.
      const inside = el.contains(document.activeElement) || document.activeElement === document.body;
      if (e.key === "Escape") {
        if (e.defaultPrevented || !inside) return;
        e.preventDefault();
        escape.current();
        return;
      }
      if (e.key !== "Tab" || !inside) return;
      // O foco não sai do popup; com os bastidores abertos, não sai deles.
      const scope = layer.current ?? el;
      const items = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0], lastItem = items[items.length - 1];
      const active = document.activeElement;
      if (!scope.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); lastItem.focus(); }
      else if (!e.shiftKey && active === lastItem) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      html.classList.remove("vp-gala");
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (!covered && !layer.current && !box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
  }, [covered]);

  // Ao abrir os bastidores o foco vai para eles; ao fechar, volta para a sala.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) layer.current?.focus({ preventScroll: true });
    else if (wasOpen.current) box.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  return createPortal(
    <div className="gl-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) escape.current(); }}>
      <div ref={box} className="gl-popup" role="dialog" aria-modal="true" aria-labelledby="gl-heading" tabIndex={-1}>
        <div className="gl-scroll" {...(open ? ({ inert: "", "aria-hidden": true } as object) : {})}>{children}</div>
        {backstage && (
          <div ref={layer} className="gl-backstage" role="group" aria-label="Resgates e regras" tabIndex={-1}>
            <div className="gl-backstage-head">
              <button type="button" className="vw-ghost" onClick={onBackstageClose}><ChevronLeft className="h-[18px] w-[18px]" aria-hidden />Voltar para as peças</button>
            </div>
            <div className="gl-backstage-body">{backstage}</div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
