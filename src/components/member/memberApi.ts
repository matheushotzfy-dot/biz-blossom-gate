/**
 * Leituras e gravações da área do aluno que mais de uma tela usa. Tudo aqui trata o banco como ele está
 * (com ou sem as funções novas): função ausente nunca vira erro na tela, vira "recurso desligado".
 */
import { supabase } from "@/integrations/supabase/client";
import { COURSE_CONTENT_BUCKET, courseContentPathFromUrl } from "@/lib/courseFiles";
import type { ProgressRow } from "@/components/member/courseModel";

type PgError = { message?: string; code?: string; details?: string; hint?: string } | null | undefined;

/** A função ainda não existe no banco (migration não aplicada). */
export function isMissingFunction(error: PgError): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`;
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist|schema cache/i.test(msg);
}

/** Erro de rede (o pedido nem chegou ao servidor). */
export function isNetworkError(error: unknown): boolean {
  const msg = String((error as { message?: string } | null)?.message ?? error ?? "");
  const name = String((error as { name?: string } | null)?.name ?? "");
  return name === "FunctionsFetchError" || /failed to fetch|network|load failed|fetch failed|networkerror/i.test(msg);
}

/** Sessão vencida ou recusada pelo servidor. */
export function isAuthError(error: PgError): boolean {
  if (!error) return false;
  return error.code === "PGRST301" || error.code === "401" || /jwt expired|invalid jwt|not authenticated|jwt/i.test(error.message ?? "");
}

/** `.in()` com muitos ids estoura o tamanho do endereço: lê em pedaços. */
export async function inChunks<T>(ids: string[], size: number, read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await read(ids.slice(i, i + size))));
  return out;
}

const PAGE = 1000;

/** Todo o progresso do aluno, em páginas (o servidor corta em 1.000 linhas por pedido). */
export async function readAllProgress(userId: string): Promise<ProgressRow[]> {
  const out: ProgressRow[] = [];
  for (let from = 0; from < 50 * PAGE; from += PAGE) {
    const { data, error } = await supabase
      .from("user_progress")
      .select("lesson_id, completed, progress_seconds, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as ProgressRow[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

export type LockedLesson = { lesson_id: string; module_id: string; title: string; sort_order: number | null; duration_minutes: number | null; release_at: string };

/**
 * Aulas ainda trancadas pela liberação programada (migration 20261219040000). Sem a função no banco devolve
 * `supported: false` e nenhuma trava: nesse caso o banco também não esconde aula nenhuma.
 */
export async function readReleaseSchedule(courseId: string): Promise<{ supported: boolean; locked: LockedLesson[] }> {
  const { data, error } = await supabase.rpc("get_course_release_schedule" as never, { _course_id: courseId } as never);
  if (error) {
    if (isMissingFunction(error)) return { supported: false, locked: [] };
    throw error;
  }
  const rows = Array.isArray(data) ? (data as LockedLesson[]) : [];
  return { supported: true, locked: rows.filter((r) => r && r.lesson_id && r.release_at) };
}

/**
 * Link assinado novo, sem o cache de `signCourseFile`: usado quando o vídeo dá erro (link vencido) e quando o aluno
 * clica num material (o link nasce na hora do clique e nunca vence com a página aberta).
 */
export async function freshSignedUrl(url: string, opts: { expiresIn?: number; downloadName?: string } = {}): Promise<string> {
  const path = courseContentPathFromUrl(url);
  if (!path) return url;
  const { data, error } = await supabase.storage
    .from(COURSE_CONTENT_BUCKET)
    .createSignedUrl(path, opts.expiresIn ?? 4 * 3600, opts.downloadName ? { download: opts.downloadName } : undefined);
  if (error || !data?.signedUrl) throw error ?? new Error("Sem link assinado");
  return data.signedUrl;
}

/** Libera cursos de compras pagas com o e-mail desta conta que ainda não tinham sido entregues. */
export type ClaimResult = { ok: boolean; granted: number; network: boolean };

export async function claimPendingDeliveries(): Promise<ClaimResult> {
  try {
    const { data, error } = await supabase.rpc("claim_my_pending_deliveries");
    if (error) return { ok: false, granted: 0, network: isNetworkError(error) };
    return { ok: true, granted: typeof data === "number" ? data : 0, network: false };
  } catch (e) {
    return { ok: false, granted: 0, network: isNetworkError(e) };
  }
}

export type Cert = { id: string; code: string; course_id: string; course_title: string; issued_at: string };

export async function readCertificates(userId: string): Promise<Cert[]> {
  const { data, error } = await supabase
    .from("certificates")
    .select("id, code, course_id, course_title, issued_at")
    .eq("user_id", userId)
    .order("issued_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as Cert[];
}
