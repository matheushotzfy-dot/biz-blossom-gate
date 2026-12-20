import { useState } from "react";
import { Download, Paperclip } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { formatFileSize } from "@/components/course/builder/videoUtils";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { courseContentPathFromUrl } from "@/lib/courseFiles";
import { freshSignedUrl } from "@/components/member/memberApi";
import { Note, Spinner } from "@/components/member/ui";

export type LessonAttachment = { id: string; file_name: string; file_url: string; file_size: number | null; file_type: string | null };

export function useLessonAttachments(lessonId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["lesson-attachments", lessonId],
    enabled: !!lessonId && enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<LessonAttachment[]> => {
      const { data, error } = await supabase
        .from("lesson_attachments")
        .select("id, file_name, file_url, file_size, file_type")
        .eq("lesson_id", lessonId as string)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** "PDF", "XLSX"… para o ícone do arquivo. */
const extOf = (name: string) => (name.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "ARQ";

/** Abre o download sem sair da página: o link assinado já vem com "baixar como <nome>". */
function startDownload(href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

type Props = { attachments: LessonAttachment[]; loading: boolean; failed: boolean; onRetry: () => void };

/** Materiais da aula. O link assinado nasce no clique (vale 10 minutos), então nunca vence com a página aberta. */
export function LessonMaterials({ attachments, loading, failed, onRetry }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);

  const open = async (att: LessonAttachment) => {
    if (busy) return;
    setFailedId(null);
    if (!courseContentPathFromUrl(att.file_url)) {
      const safe = safeNavigationUrl(att.file_url);
      if (safe) window.open(safe, "_blank", "noopener,noreferrer"); else setFailedId(att.id);
      return;
    }
    setBusy(att.id);
    try {
      startDownload(await freshSignedUrl(att.file_url, { expiresIn: 600, downloadName: att.file_name }));
    } catch {
      setFailedId(att.id);
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <div style={{ display: "grid", gap: 10 }} aria-busy="true" aria-label="Carregando os materiais">{[0, 1].map((i) => <span key={i} data-skeleton className="alu-skel" style={{ height: 72 }} />)}</div>;
  if (failed) return <Note tone="danger" action={<button type="button" className="alu-btn" data-size="sm" onClick={onRetry}>Tentar de novo</button>}>Os materiais não carregaram. Confira a internet.</Note>;
  if (attachments.length === 0) {
    return (
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <Paperclip aria-hidden style={{ width: 20, height: 20, color: "hsl(var(--muted-foreground))", flex: "none" }} />
        <p className="alu-muted">Esta aula não tem materiais. Quando o produtor anexar arquivos, eles aparecem aqui.</p>
      </div>
    );
  }
  return (
    <ul className="alu-files">
      {attachments.map((att) => (
        <li key={att.id}>
          <button type="button" className="alu-file" onClick={() => void open(att)} disabled={busy === att.id} aria-label={`Baixar ${att.file_name}`} aria-describedby={failedId === att.id ? `alu-file-err-${att.id}` : undefined}>
            <span className="alu-file-ico" aria-hidden>{extOf(att.file_name)}</span>
            <span style={{ minWidth: 0 }}>
              <b>{att.file_name}</b>
              {failedId === att.id ? (
                <small data-tone="danger" id={`alu-file-err-${att.id}`} role="alert">Não abriu. Toque para tentar de novo.</small>
              ) : (
                <small>{busy === att.id ? "Preparando o download" : att.file_size ? formatFileSize(att.file_size) : "Arquivo"}</small>
              )}
            </span>
            {busy === att.id ? <Spinner /> : <Download aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}
