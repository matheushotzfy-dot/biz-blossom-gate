/**
 * Visita da equipe à página pública de um link de pagamento. O admin abre `/pl/<slug>?equipe=1` (use
 * `withStaffPreview`) e a página não soma a visita no contador de cliques do vendedor.
 * Não é segredo nem permissão: quem tirar o parâmetro só volta a contar uma visita, como qualquer pessoa.
 */
export const STAFF_PREVIEW_PARAM = "equipe";

/** Endereço com a marca da equipe (mantém o resto da busca e o `#`). */
export function withStaffPreview(url: string): string {
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  return `${base}${base.includes("?") ? "&" : "?"}${STAFF_PREVIEW_PARAM}=1${hash}`;
}

/** A página foi aberta pela equipe? */
export function isStaffPreview(search: string = typeof window === "undefined" ? "" : window.location.search): boolean {
  try { return new URLSearchParams(search).has(STAFF_PREVIEW_PARAM); } catch { return false; }
}

/** Tira a marca da barra de endereço (sem recarregar), para ela não ir junto se alguém copiar o endereço. */
export function dropStaffPreviewFlag(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(STAFF_PREVIEW_PARAM)) return;
    url.searchParams.delete(STAFF_PREVIEW_PARAM);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch { /* sem history: a marca fica no endereço */ }
}
