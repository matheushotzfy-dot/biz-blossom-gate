import { useEffect } from "react";
import type { Tone as KitTone } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";

/**
 * Peças comuns de Afiliados, Assinaturas e Indicações (só estas três telas usam).
 * Os modelos de cada tela ainda devolvem o tom antigo (`success`, `warning`, `destructive`); `kitTone` traduz para o kit.
 */

export type OldTone = "neutral" | "success" | "warning" | "destructive" | "info";
export function kitTone(t: OldTone): KitTone {
  return t === "success" ? "good" : t === "warning" ? "warn" : t === "destructive" ? "bad" : t === "info" ? "info" : "neutral";
}

/** As RPCs da fatia recusam busca com mais de 120 caracteres ("busca muito longa"): o campo corta antes. */
export const SEARCH_MAX = 120;
export const clampSearch = (v: string) => v.slice(0, SEARCH_MAX);

/** Listas releem sozinhas a cada minuto com a janela visível (o canal realtime destas tabelas não existe). */
export const LIST_REFRESH_MS = 60_000;

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/**
 * Página que deixou de existir (o total encolheu depois de uma ação ou de outra pessoa): devolve a última página
 * válida, ou `null` quando a página atual está certa. Sem isso a tela dizia "nada bate com esses filtros" sem paginação.
 */
export function fixPage(page: number, total: number, pageSize: number, rowsOnPage: number): number | null {
  if (page <= 1 || rowsOnPage > 0) return null;
  const last = Math.max(1, Math.ceil(total / pageSize));
  return last < page ? last : null;
}

/** Liga `fixPage` a uma lista: só age quando a resposta da página atual chegou (não na de antes). */
export function useClampPage(page: number, setPage: (p: number) => void, data: { total: number; items: unknown[] } | undefined, pageSize: number, fresh: boolean) {
  const total = data?.total ?? 0;
  const rows = data?.items.length ?? 0;
  useEffect(() => {
    if (!data || !fresh) return;
    const next = fixPage(page, total, pageSize, rows);
    if (next !== null) setPage(next);
  }, [data, fresh, page, total, rows, pageSize, setPage]);
}

/** Erro para a tela: o texto do servidor vem em minúscula e sem ponto ("afiliado não encontrado"). */
export function niceError(err: unknown, fallback: string): string {
  const text = friendlyError(err, fallback).trim();
  if (!text) return fallback;
  const cap = text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
  return /[.!?]$/.test(cap) ? cap : `${cap}.`;
}

/** Data (sem hora) no fuso de Brasília. */
export function dayOf(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/** `a` aconteceu antes de `b` (comparando o instante, não o texto). */
export function isBefore(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = Date.parse(a), y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) && x < y;
}
