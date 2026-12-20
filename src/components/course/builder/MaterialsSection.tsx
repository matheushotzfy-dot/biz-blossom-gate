import { useRef, useState } from "react";
import { AlertTriangle, Download, File as FileIcon, Loader2, Paperclip, Plus, Trash2, X } from "lucide-react";

import { SignedFileLink } from "@/components/course/SignedFileLink";
import { ATTACHMENT_HINT } from "./builderModel";
import { formatFileSize } from "./videoUtils";
import type { BuilderAttachment } from "./types";

export interface AttachmentUpload { id: string; name: string; size: number; progress: number | null; error: string | null; onCancel: () => void }

const iconBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

/** Materiais da aula: vários de uma vez, arrastando ou escolhendo; cada envio mostra o andamento e o próprio erro. */
export function MaterialsSection({ status, attachments, uploads, onPickFiles, onDelete, onRetryLoad, onDismiss }: {
  status: "loading" | "ready" | "error";
  attachments: BuilderAttachment[];
  uploads: AttachmentUpload[];
  onPickFiles: (files: File[]) => void;
  onDelete: (att: BuilderAttachment) => void;
  onRetryLoad: () => void;
  onDismiss: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const empty = status === "ready" && attachments.length === 0 && uploads.length === 0;

  return (
    <div
      className="space-y-3"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); const files = Array.from(e.dataTransfer.files); if (files.length) onPickFiles(files); }}
    >
      <input ref={input} type="file" multiple className="hidden" aria-label="Escolher materiais" onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) onPickFiles(files); e.target.value = ""; }} />

      {status === "loading" && <div className="vp-skel h-14 w-full rounded-[16px]" aria-label="Carregando materiais" />}
      {status === "error" && (
        <div role="alert" className="ma-inline-error">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">Não foi possível carregar os materiais desta aula.</p>
          <button type="button" onClick={onRetryLoad} className="shrink-0 rounded-full px-2 text-[13px] font-semibold underline-offset-4 hover:underline">Tentar de novo</button>
        </div>
      )}

      {(uploads.length > 0 || attachments.length > 0) && (
        <ul className="ma-files" aria-label="Materiais da aula">
          {uploads.map((u) => (
            <li key={u.id} className="ma-file" data-error={u.error ? true : undefined}>
              <span className="ma-file-icon" aria-hidden>{u.error ? <AlertTriangle className="h-[18px] w-[18px]" /> : <Loader2 className="h-[18px] w-[18px] animate-spin motion-reduce:animate-none" />}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold text-foreground">{u.name}</span>
                {u.error
                  ? <span role="alert" className="block text-[13px] font-medium text-destructive">{u.error}</span>
                  : <span className="block text-[13px] text-muted-foreground">{u.progress === null ? "Enviando…" : `Enviando, ${Math.round(u.progress * 100)}%`} de {formatFileSize(u.size)}</span>}
                {!u.error && <span className="ma-meter ma-meter-sm mt-1.5" data-indeterminate={u.progress === null || undefined}><i style={u.progress === null ? undefined : { width: `${Math.max(2, u.progress * 100)}%` }} /></span>}
              </span>
              {u.error
                ? <button type="button" onClick={() => onDismiss(u.id)} aria-label={`Tirar ${u.name} da lista`} className={iconBtn}><X className="h-[18px] w-[18px]" /></button>
                : <button type="button" onClick={u.onCancel} aria-label={`Cancelar o envio de ${u.name}`} className={iconBtn}><X className="h-[18px] w-[18px]" /></button>}
            </li>
          ))}
          {attachments.map((att) => (
            <li key={att.id} className="ma-file">
              <span className="ma-file-icon" aria-hidden><FileIcon className="h-[18px] w-[18px]" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold text-foreground" title={att.file_name}>{att.file_name}</span>
                <span className="block text-[13px] text-muted-foreground">{formatFileSize(att.file_size)}</span>
              </span>
              <SignedFileLink fileUrl={att.file_url} fileName={att.file_name} label={`Baixar ${att.file_name}`} className={iconBtn}>
                <Download className="h-[18px] w-[18px]" />
              </SignedFileLink>
              <button type="button" onClick={() => onDelete(att)} aria-label={`Remover ${att.file_name}`} className={`${iconBtn} hover:!bg-destructive/10 hover:!text-destructive`}>
                <Trash2 className="h-[18px] w-[18px]" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <button type="button" onClick={() => input.current?.click()} className="ma-drop ma-drop-sm vp-r16" data-over={over || undefined}>
        {empty ? <Paperclip className="h-5 w-5 text-muted-foreground" aria-hidden /> : <Plus className="h-5 w-5 text-muted-foreground" aria-hidden />}
        <span className="min-w-0 text-left">
          <span className="block text-[14.5px] font-semibold text-foreground">{empty ? "Adicionar materiais" : "Adicionar mais"}</span>
          <span className="block text-[12.5px] leading-snug text-muted-foreground">Escolha ou arraste vários de uma vez. {ATTACHMENT_HINT}</span>
        </span>
      </button>
    </div>
  );
}
