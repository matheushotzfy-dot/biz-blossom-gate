import { useEffect } from "react";

/**
 * Tabelas do admin no celular e no tablet. Abaixo de 1024px o CSS (`table[data-cards]`, `admin-ui/admin.css`) desenha cada
 * linha como uma ficha (duas por linha entre 768 e 1023px): a primeira célula vira o título e as outras viram "rótulo ... valor". O rótulo vem do cabeçalho da
 * coluna, e é isto que esta função faz: copia o texto de cada `th` para o `data-label` das células daquela coluna.
 * Assim nenhuma tela precisa de uma segunda lista só para o celular e a tabela nova já nasce funcionando.
 *
 * Ficam de fora: tabela sem cabeçalho, com menos de duas colunas, com `data-table="wide"` (quem quiser manter a
 * rolagem de lado) e as que já têm desenho próprio no celular (`sd-list`). Linha com número de células diferente
 * do cabeçalho (aviso de "nada encontrado" com `colSpan`) não recebe rótulo.
 */
export function labelTables(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>("table").forEach((table) => {
    if (table.dataset.table === "wide" || table.classList.contains("sd-list")) return;
    const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
    if (!headRow || table.tHead!.rows.length !== 1) return;
    const heads = Array.from(headRow.cells).map((th) => (th.textContent ?? "").replace(/\s+/g, " ").trim());
    if (heads.length < 2 || Array.from(headRow.cells).some((th) => th.colSpan > 1)) return;
    if (table.dataset.cards !== "1") table.dataset.cards = "1";
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        const cells = Array.from(row.cells);
        if (cells.length !== heads.length || cells.some((td) => td.colSpan > 1)) continue;
        cells.forEach((td, i) => { if (td.dataset.label !== heads[i]) td.dataset.label = heads[i]; });
      }
    }
  });
}

/** Liga os rótulos enquanto o painel está montado e acompanha as linhas que chegam depois (paginação, filtros, popups). */
export function useTableCards() {
  useEffect(() => {
    let frame = 0;
    const run = () => { frame = 0; labelTables(document.body); };
    run();
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(run); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
}
