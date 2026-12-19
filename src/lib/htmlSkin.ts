import { useEffect } from "react";

/**
 * Classes de identidade no <html> (`vp-seller`, `vp-noir`, `vp-admin`), com contagem de quem está usando.
 *
 * Por que contar: mais de uma tela pode pedir a mesma classe ao mesmo tempo. O editor de produto abre por cima da
 * lista, DENTRO do layout do painel, e os dois pediam `vp-seller`. Quando o editor fechava, a limpeza dele tirava a
 * classe do <html> com o painel ainda aberto, e tudo que depende dela quebrava até recarregar: campos sem
 * enchimento, tema escuro com as cores antigas, popups e menus sem o desenho. Com a contagem, a classe só sai
 * quando o último que pediu for embora.
 */
const holders = new Map<string, number>();

export function holdHtmlClass(name: string): () => void {
  const root = document.documentElement;
  holders.set(name, (holders.get(name) ?? 0) + 1);
  root.classList.add(name);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (holders.get(name) ?? 1) - 1;
    if (left > 0) { holders.set(name, left); return; }
    holders.delete(name);
    root.classList.remove(name);
  };
}

/** Mantém a classe no <html> enquanto o componente estiver montado (e `on` for verdadeiro). */
export function useHtmlClass(name: string, on = true) {
  useEffect(() => (on ? holdHtmlClass(name) : undefined), [name, on]);
}
