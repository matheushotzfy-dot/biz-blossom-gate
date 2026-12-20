import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { callRpc } from "@/features/admin-race/raceApi";
import { LIMITS, parseNotes, parsePage, type ExportKind, type NoteItem, type NotesData, type Period } from "./toolsModel";

export { callRpc };

export const TOOLS_KEY = ["admin-tools"] as const;
export const OVERVIEW_KEY = [...TOOLS_KEY, "overview"] as const;
export const NOTES_KEY = [...TOOLS_KEY, "notes"] as const;

export function useRefreshTools() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: OVERVIEW_KEY });
    void qc.invalidateQueries({ queryKey: NOTES_KEY });
  };
}

type Cursor = { before: string; before_id: string } | null;

/**
 * Notas de um seller (ou de todos, com `null`) em páginas de 30: a primeira é a chamada de sempre
 * (`{_seller_id, _limit}`); as seguintes seguem o `next` do servidor, sem teto de 100.
 */
export function useSellerNotes(sellerId: string | null) {
  const q = useInfiniteQuery({
    queryKey: [...NOTES_KEY, sellerId ?? "all"],
    initialPageParam: null as Cursor,
    queryFn: async ({ pageParam }): Promise<NotesData> => parseNotes(await callRpc("get_admin_seller_notes", {
      _seller_id: sellerId, _limit: LIMITS.notesStep, ...(pageParam ? { _before: pageParam.before, _before_id: pageParam.before_id } : {}),
    })),
    getNextPageParam: (last) => (last.has_more && last.next ? last.next : undefined),
    placeholderData: keepPreviousData,
  });
  const pages = q.data?.pages ?? [];
  const seen = new Set<string>();
  const items: NoteItem[] = [];
  for (const p of pages) for (const n of p.items) if (!seen.has(n.id)) { seen.add(n.id); items.push(n); }
  return { q, items, total: pages[0]?.total ?? 0, hasMore: !!q.hasNextPage, loadMore: () => void q.fetchNextPage() };
}

export class ExportTooBig extends Error {
  /** `total` nulo: o servidor não disse quantas; vale o texto dele (`serverText`). */
  constructor(public total: number | null, serverText?: string) {
    super(total !== null
      ? `Este recorte tem ${total.toLocaleString("pt-BR")} linhas e o limite por arquivo é ${LIMITS.maxRows.toLocaleString("pt-BR")}. Escolha um período menor.`
      : serverText || `Este recorte passa de ${LIMITS.maxRows.toLocaleString("pt-BR")} linhas, o limite por arquivo. Escolha um período menor.`);
  }
}

/** O servidor recusa na página 1 o recorte acima do limite (hint `export_too_big`, DETAIL = total), sem gravar nada. */
export function exportTooBigFrom(e: unknown): ExportTooBig | null {
  if (typeof e !== "object" || e === null || (e as { hint?: unknown }).hint !== "export_too_big") return null;
  const total = Number((e as { details?: unknown }).details);
  const msg = (e as { message?: unknown }).message;
  return new ExportTooBig(Number.isFinite(total) && total > 0 ? total : null, typeof msg === "string" ? msg : undefined);
}

export interface ExportResult { rows: Record<string, unknown>[]; total: number }

/**
 * Baixa o recorte inteiro, página por página (1.000 linhas), pelo servidor: cada chamada pede a senha recente de novo
 * e a primeira grava a exportação na auditoria. O servidor devolve o cursor da próxima página; ao fim sem cursor, acabou.
 */
export async function runExport(kind: ExportKind, period: Period | null, onProgress: (done: number, total: number) => void, isCancelled: () => boolean = () => false): Promise<ExportResult> {
  const rows: Record<string, unknown>[] = [];
  let cursor: { at: string; id: string } | null = null;
  let total = 0;
  const maxPages = Math.ceil(LIMITS.maxRows / LIMITS.pageSize) + 2;
  for (let i = 0; i < maxPages; i++) {
    if (isCancelled()) throw new Error("Exportação cancelada.");
    let raw: unknown;
    try {
      raw = await callRpc("admin_export_page", {
        _kind: kind,
        _from: period ? period.from.toISOString() : null,
        _to: period ? new Date(period.to.getTime() + 1).toISOString() : null,
        _after_at: cursor?.at ?? null,
        _after_id: cursor?.id ?? null,
        _limit: LIMITS.pageSize,
      });
    } catch (e) {
      throw exportTooBigFrom(e) ?? e;
    }
    const page = parsePage(raw);
    if (i === 0) {
      total = page.total;
      if (total > LIMITS.maxRows) throw new ExportTooBig(total);
    }
    rows.push(...page.rows);
    onProgress(rows.length, total);
    if (!page.next) return { rows, total };
    cursor = page.next;
  }
  throw new Error("A exportação passou do limite de páginas. Escolha um período menor.");
}

/** Baixa o texto como arquivo. O BOM faz o Excel brasileiro ler os acentos certo. */
export function downloadCsv(name: string, csv: string): void {
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
