import { useEffect, useState } from "react";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { friendlyError } from "@/lib/friendlyError";

/**
 * Peças comuns de Corridas e Metas do admin (só estas duas telas usam).
 * As duas leem a lista inteira de uma vez (até 100 itens, já com os números do servidor) e filtram na tela.
 */

/** A lista e a ficha releem sozinhas a cada minuto (as vendas mudam o ranking sem avisar o realtime). */
export const LIST_REFRESH_MS = 60_000;

/** O relógio da tela: a etiqueta e a fase ("No ar", "Termina em 2 horas") viram sozinhas sem precisar de dado novo. */
export const CLOCK_MS = 30_000;
export function useClock(ms = CLOCK_MS): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

/** Erro para a tela: o texto do servidor vem em minúscula e sem ponto ("corrida não encontrada"). */
export function niceError(err: unknown, fallback: string): string {
  const text = friendlyError(err, fallback).trim();
  if (!text) return fallback;
  const cap = text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
  return /[.!?]$/.test(cap) ? cap : `${cap}.`;
}

/** Busca por nome, sem acento e sem diferença de maiúscula. */
export const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
export const matchesSearch = (title: string, term: string) => !fold(term) || fold(title).includes(fold(term));
export const SEARCH_MAX = 80;

/**
 * Depois de apagar: tira o item da lista em cache e esquece o detalhe dele ANTES de pedir a lista de novo.
 * Sem isso a tela tentava reler o que acabou de sumir e piscava "Não conseguimos atualizar agora".
 */
export function forgetItem(qc: QueryClient, listKey: QueryKey, detailKey: QueryKey, id: string) {
  qc.setQueryData(listKey, (old: unknown) => {
    if (!old || typeof old !== "object" || !Array.isArray((old as { items?: unknown }).items)) return old;
    const o = old as { items: Array<{ id: string }>; total?: number };
    const items = o.items.filter((i) => i.id !== id);
    return { ...o, items, ...(typeof o.total === "number" ? { total: Math.max(0, o.total - (o.items.length - items.length)) } : {}) };
  });
  qc.removeQueries({ queryKey: [...detailKey, id] });
}

/** O histórico chega com as 40 alterações mais recentes (limite das funções do banco). */
export const HISTORY_LIMIT = 40;
