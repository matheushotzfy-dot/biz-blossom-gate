import { useHtmlClass } from "@/lib/htmlSkin";

/**
 * A área do aluno é sempre escura ("noir"), qualquer que seja o tema do painel do vendedor.
 * Os tokens escuros ficam em `html.vp-noir` (index.css); a classe vai no <html> para menus,
 * diálogos e toasts em portal herdarem as mesmas cores.
 */
export function useMemberSkin() {
  useHtmlClass("vp-noir");
}
