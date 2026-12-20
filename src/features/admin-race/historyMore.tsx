import { AdminButton, Notice, count } from "@/features/admin-ui";
import { HISTORY_LIMIT } from "@/features/admin-corridas/shared";
import { PanelHead } from "@/features/admin-corridas/parts";

/** Peças do histórico em páginas de Corridas e Metas; a leitura fica em `historyPages.ts` (`useHistoryPages`). */

/** Linha de cima do histórico: quantas estão na tela quando há mais (ou o corte antigo, sem como pedir mais). */
export function HistoryHead({ shown, hasMore, legacyCut }: { shown: number; hasMore: boolean; legacyCut: boolean }) {
  if (hasMore) return <PanelHead>Mostrando as {count(shown)} alterações mais recentes.</PanelHead>;
  if (legacyCut) return <PanelHead>Mostrando as {HISTORY_LIMIT} alterações mais recentes.</PanelHead>;
  return null;
}

export function HistoryMore({ hasMore, busy, error, onMore }: { hasMore: boolean; busy: boolean; error: string | null; onMore: () => void }) {
  if (!hasMore && !error) return null;
  return (
    <div className="co-stack">
      {error && <Notice tone="bad">{error}</Notice>}
      {hasMore && <div><AdminButton size="sm" busy={busy} onClick={onMore}>Carregar mais</AdminButton></div>}
    </div>
  );
}
