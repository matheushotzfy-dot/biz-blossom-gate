import { useEffect, useState } from "react";
import { HISTORY_LIMIT, niceError } from "@/features/admin-corridas/shared";
import { callRpc } from "./raceApi";
import { parseHistoryItem, type HistoryItem } from "./raceModel";

/**
 * Histórico em páginas de Corridas e Metas (`get_admin_race_history` / `get_admin_goal_history`, rodada 7):
 * `{items, has_more, next:{before, before_id}}`, do mais novo para o mais antigo, 1 a 100 por página.
 * A ficha traz as 40 mais recentes e `history_has_more`. O primeiro "Carregar mais" relê do começo com 40 a mais
 * (a ficha da meta não manda o `id` que o cursor pede) e troca a lista; os seguintes seguem o `next`.
 */
export const HISTORY_STEP = 40;
const PAGE_MAX = 100;

export interface HistoryPage { items: HistoryItem[]; has_more: boolean; next: { before: string; before_id: string } | null }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseHistoryPage(raw: unknown): HistoryPage {
  if (!isObj(raw) || !Array.isArray(raw.items)) throw new Error("Resposta inesperada do servidor.");
  const n = isObj(raw.next) ? raw.next : null;
  const next = n && typeof n.before === "string" && typeof n.before_id === "string" ? { before: n.before, before_id: n.before_id } : null;
  // sem cursor não há como pedir a próxima: "tem mais" sem `next` vira "acabou"
  return { items: raw.items.filter(isObj).map(parseHistoryItem), has_more: raw.has_more === true && !!next, next };
}

export interface HistorySource {
  /** `get_admin_race_history` ou `get_admin_goal_history`. */
  rpc: string;
  /** `_race_id` ou `_goal_id`. */
  idArg: string;
  id: string;
  /** O que veio na ficha. */
  items: HistoryItem[];
  /** `history_has_more` da ficha; nulo quando o servidor não manda (antigo): nada para carregar. */
  hasMore: boolean | null;
}

export function useHistoryPages(src: HistorySource) {
  const [loaded, setLoaded] = useState<HistoryPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ficha de outra corrida/meta, ou alteração nova no topo: volta para o que a ficha trouxe
  const head = src.items[0] ? `${src.items[0].at}|${src.items[0].action}` : "";
  useEffect(() => { setLoaded(null); setError(null); }, [src.id, head]);

  const items = loaded ? loaded.items : src.items;
  const hasMore = loaded ? loaded.has_more : src.hasMore === true;

  const loadMore = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!loaded || !loaded.next) {
        const page = parseHistoryPage(await callRpc(src.rpc, { [src.idArg]: src.id, _before: null, _before_id: null, _limit: Math.min(PAGE_MAX, src.items.length + HISTORY_STEP) }));
        setLoaded(page);
      } else {
        const page = parseHistoryPage(await callRpc(src.rpc, { [src.idArg]: src.id, _before: loaded.next.before, _before_id: loaded.next.before_id, _limit: HISTORY_STEP }));
        setLoaded({ items: [...loaded.items, ...page.items], has_more: page.has_more, next: page.next });
      }
    } catch (e) {
      setError(niceError(e, "Não foi possível carregar as alterações mais antigas. Tente de novo."));
    } finally {
      setBusy(false);
    }
  };

  return { items, hasMore, busy, error, loadMore, legacyCut: src.hasMore === null && !loaded && src.items.length >= HISTORY_LIMIT };
}
