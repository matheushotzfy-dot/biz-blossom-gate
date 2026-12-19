import { useTheme } from "@/hooks/useTheme";
import { useHtmlClass } from "@/lib/htmlSkin";

/**
 * Aplica a identidade do seller (clara; escura só se o perfil escolher "escuro") no <html>.
 * Vale para o layout do painel e para as telas de tela cheia (editor de produto, construtor de checkout,
 * área de membros, admin). As classes ficam no <html> para diálogos e menus em portal herdarem os tokens,
 * e são contadas (`htmlSkin.ts`): uma tela que fecha não tira a identidade de outra que continua aberta.
 */
export function useSellerSkin() {
  const { theme } = useTheme();
  useHtmlClass("vp-seller");
  useHtmlClass("vp-noir", theme === "dark");
}
