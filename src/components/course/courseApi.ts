/**
 * Conversa com o banco e o storage da área de membros do seller. As regras de tela ficam em `builder/builderModel.ts`.
 */
import { supabase } from "@/integrations/supabase/client";
import { COURSE_CONTENT_BUCKET, courseContentPathFromUrl } from "@/lib/courseFiles";
import { isMissingFunction } from "@/components/course/builder/builderModel";

const COVER_BUCKET = "product-images";
const COVER_MARKER = `/storage/v1/object/public/${COVER_BUCKET}/`;

/** Caminho da capa no bucket `product-images`, só quando ela está na pasta do dono (`{uid}/thumbnails/...`). */
export function coverPathFromUrl(url: string | null | undefined, ownerId: string): string | null {
  if (!url) return null;
  const i = url.indexOf(COVER_MARKER);
  if (i === -1) return null;
  const path = decodeURIComponent(url.slice(i + COVER_MARKER.length).split(/[?#]/)[0]);
  return path.startsWith(`${ownerId}/thumbnails/`) ? path : null;
}

/**
 * Alunos com acesso ativo por área (só as áreas do dono). `null` = não dá para saber (função ausente ou falha):
 * a tela mostra "—", nunca zero. O seller não tem política para ler `user_access` dos alunos.
 */
export async function fetchStudentCounts(): Promise<Record<string, number> | null> {
  const { data, error } = await supabase.rpc("get_seller_course_students" as never);
  if (error) {
    if (!isMissingFunction(error)) console.warn("Contagem de alunos falhou:", error.message);
    return null;
  }
  const out: Record<string, number> = {};
  ((data ?? []) as Array<{ course_id: string; students: number }>).forEach((r) => { out[r.course_id] = Number(r.students) || 0; });
  return out;
}

export async function removeCourseFiles(paths: Array<string | null | undefined>) {
  const unique = Array.from(new Set(paths.filter((p): p is string => !!p)));
  if (unique.length === 0) return;
  // o storage aceita lotes; 100 por vez para não estourar o pedido
  for (let i = 0; i < unique.length; i += 100) {
    const { error } = await supabase.storage.from(COURSE_CONTENT_BUCKET).remove(unique.slice(i, i + 100));
    if (error) console.warn("Falha ao remover arquivos do course-content:", error.message);
  }
}

export async function removeCover(url: string | null | undefined, ownerId: string) {
  const path = coverPathFromUrl(url, ownerId);
  if (!path) return;
  const { error } = await supabase.storage.from(COVER_BUCKET).remove([path]);
  if (error) console.warn("Falha ao remover a capa antiga:", error.message);
}

/**
 * Exclui a área inteira. O banco leva módulos, aulas, materiais, questionários e acessos por cascata numa
 * instrução só; os arquivos (vídeos, materiais, capa) são lidos antes e só saem do storage depois que o banco
 * confirmou a exclusão.
 */
export async function deleteCourseWithFiles(courseId: string, ownerId: string): Promise<{ ok: boolean }> {
  const { data: course } = await supabase.from("courses").select("thumbnail_url").eq("id", courseId).eq("user_id", ownerId).maybeSingle();
  const { data: mods } = await supabase.from("modules").select("id").eq("course_id", courseId);
  const moduleIds = (mods ?? []).map((m) => m.id);
  let files: string[] = [];
  if (moduleIds.length > 0) {
    const { data: lessons } = await supabase.from("lessons").select("id, video_url").in("module_id", moduleIds);
    const lessonIds = (lessons ?? []).map((l) => l.id);
    files = (lessons ?? []).map((l) => courseContentPathFromUrl(l.video_url)).filter((p): p is string => !!p);
    if (lessonIds.length > 0) {
      const { data: atts } = await supabase.from("lesson_attachments").select("file_url").in("lesson_id", lessonIds);
      files = files.concat((atts ?? []).map((a) => courseContentPathFromUrl(a.file_url)).filter((p): p is string => !!p));
    }
  }
  const { data: gone, error } = await supabase.from("courses").delete().eq("id", courseId).eq("user_id", ownerId).select("id");
  if (error || !gone || gone.length === 0) return { ok: false };
  void removeCourseFiles(files);
  void removeCover((course as { thumbnail_url?: string | null } | null)?.thumbnail_url, ownerId);
  return { ok: true };
}

/** Sobe a capa nova na pasta do dono e devolve o endereço público. */
export async function uploadCover(ownerId: string, file: File, contentType: string, extension: string): Promise<{ url: string | null; path: string | null; error: string | null }> {
  const path = `${ownerId}/thumbnails/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from(COVER_BUCKET).upload(path, file, { contentType, upsert: false });
  if (error) return { url: null, path: null, error: /mime type|not supported/i.test(error.message) ? "Esse formato de imagem não é aceito. Use JPG, PNG ou WebP." : "Não foi possível enviar a capa. Confira a conexão e tente de novo." };
  const { data } = supabase.storage.from(COVER_BUCKET).getPublicUrl(path);
  return { url: data.publicUrl, path, error: null };
}

export async function discardUploadedCover(path: string | null) {
  if (path) await supabase.storage.from(COVER_BUCKET).remove([path]);
}
