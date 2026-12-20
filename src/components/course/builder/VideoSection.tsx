import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Link2, Loader2, RefreshCw, Trash2, Upload, X } from "lucide-react";

import { safeNavigationUrl } from "@/lib/safeUrl";
import { describeVideo, isValidVideoLink } from "@/lib/videoUrl";
import { useCourseFileUrl } from "@/lib/courseFiles";
import { cn } from "@/lib/utils";
import { VIDEO_ACCEPT } from "./builderModel";

export interface VideoUpload { name: string; progress: number | null; onCancel: () => void }

type Mode = "file" | "link";

/**
 * Vídeo da aula em dois modos separados: arquivo enviado ou link. O link só é gravado quando a pessoa confirma
 * ("Usar este link"); trocar ou remover um vídeo enviado pede confirmação (quem chama decide).
 */
export function VideoSection({ lessonTitle, videoUrl, busy, upload, error, onDismissError, onPickFile, onSetLink, onRemove }: {
  lessonTitle: string;
  videoUrl: string | null;
  busy: boolean;
  upload: VideoUpload | null;
  error: string | null;
  onDismissError: () => void;
  onPickFile: (file: File) => void;
  onSetLink: (url: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const info = describeVideo(videoUrl);
  const hasVideo = !!videoUrl;
  const [changing, setChanging] = useState(false);
  const [mode, setMode] = useState<Mode>(info.kind === "file" || !hasVideo ? "file" : "link");
  const [link, setLink] = useState(info.kind !== "file" && videoUrl ? videoUrl : "");
  const [linkError, setLinkError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => { setChanging(false); setLinkError(null); }, [videoUrl]);

  const preview = describeVideo(link);
  const submitLink = async () => {
    const v = link.trim();
    if (!isValidVideoLink(v)) { setLinkError(v.startsWith("http://") ? "O link precisa começar com https:// (com s)." : "Cole o endereço completo do vídeo, começando com https://."); return; }
    if (v === videoUrl) { setChanging(false); return; }
    setLinkError(null);
    const ok = await onSetLink(v);
    if (ok) setChanging(false);
  };

  const showPicker = !hasVideo || changing;

  return (
    <div className="space-y-4">
      <input ref={fileInput} type="file" accept={VIDEO_ACCEPT} className="hidden" aria-label="Escolher arquivo de vídeo" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPickFile(f); e.target.value = ""; }} />

      {upload ? (
        <div role="status" className="ma-upload">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><Upload className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14.5px] font-semibold text-foreground">{upload.name}</p>
              <p className="text-[13px] text-muted-foreground">
                {upload.progress === null ? "Enviando…" : `Enviando, ${Math.round(upload.progress * 100)}%`}. Não feche esta página até terminar.
              </p>
            </div>
            <button type="button" onClick={upload.onCancel} className="vp-ghost h-10 shrink-0 px-4 text-[13.5px]"><X className="h-4 w-4" />Cancelar envio</button>
          </div>
          <div className="ma-meter" data-indeterminate={upload.progress === null || undefined} role="progressbar" aria-label="Andamento do envio" aria-valuemin={0} aria-valuemax={100} aria-valuenow={upload.progress === null ? undefined : Math.round(upload.progress * 100)}>
            <i style={upload.progress === null ? undefined : { width: `${Math.max(2, upload.progress * 100)}%` }} />
          </div>
        </div>
      ) : hasVideo ? (
        <div className="space-y-3">
          <VideoPreview url={videoUrl!} title={lessonTitle} />
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto text-[13px] text-muted-foreground">{info.kind === "none" ? "Link antigo que não toca" : info.source}</span>
            {!changing && <button type="button" disabled={busy} onClick={() => setChanging(true)} className="vp-ghost h-10 px-4 text-[13.5px]"><RefreshCw className="h-4 w-4" />Trocar vídeo</button>}
            <button type="button" disabled={busy} onClick={onRemove} className="vp-ghost h-10 px-4 text-[13.5px] !text-destructive"><Trash2 className="h-4 w-4" />Remover vídeo</button>
          </div>
        </div>
      ) : null}

      {error && (
        <div role="alert" className="ma-inline-error">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">{error}</p>
          <button type="button" onClick={onDismissError} className="shrink-0 rounded-full px-2 text-[13px] font-semibold underline-offset-4 hover:underline">Ok</button>
        </div>
      )}

      {showPicker && !upload && (
        <div className="space-y-3">
          <div role="group" aria-label="Como adicionar o vídeo" className="ma-seg">
            <button type="button" aria-pressed={mode === "file"} onClick={() => setMode("file")} className="rounded-full"><Upload className="h-4 w-4" />Enviar arquivo</button>
            <button type="button" aria-pressed={mode === "link"} onClick={() => setMode("link")} className="rounded-full"><Link2 className="h-4 w-4" />Usar um link</button>
          </div>

          {mode === "file" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) onPickFile(f); }}
              className="ma-drop vp-r16"
              data-over={dragging || undefined}
            >
              <span className="grid h-12 w-12 place-items-center rounded-full bg-accent text-accent-foreground"><Upload className="h-5 w-5" /></span>
              <span className="block text-[15px] font-semibold text-foreground">Escolher vídeo ou arrastar até aqui</span>
              <span className="block text-[13px] text-muted-foreground">MP4, WebM, OGG, MOV ou M4V, até 500 MB. O vídeo fica privado: só quem tem acesso assiste.</span>
            </button>
          ) : (
            <form className="space-y-2" noValidate onSubmit={(e) => { e.preventDefault(); void submitLink(); }}>
              <label htmlFor="video-link" className="text-[13.5px] font-semibold text-foreground">Link do vídeo</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="video-link" className="vp-field min-w-0 flex-1" inputMode="url" autoComplete="off" spellCheck={false}
                  placeholder="https://www.youtube.com/watch?v=…" value={link}
                  aria-invalid={linkError ? true : undefined} aria-describedby="video-link-msg"
                  onChange={(e) => { setLink(e.target.value); if (linkError) setLinkError(null); }}
                />
                <button type="submit" disabled={busy || !link.trim()} className="vp-cta h-12 shrink-0 justify-center px-5">{busy ? "Salvando…" : "Usar este link"}</button>
              </div>
              <p id="video-link-msg" className={cn("text-[12.5px] leading-snug", linkError ? "font-medium text-destructive" : "text-muted-foreground")} role={linkError ? "alert" : undefined}>
                {linkError
                  ?? (link.trim() && isValidVideoLink(link)
                    ? preview.kind === "link" ? `Esse endereço não é de um player conhecido: o aluno vai abrir ${preview.source} em outra página.` : `${preview.source} reconhecido. Toca dentro da aula.`
                    : "YouTube, Vimeo, Wistia, Hotmart, Bunny ou o endereço de um arquivo de vídeo. Vídeo do YouTube precisa estar público ou não listado.")}
              </p>
            </form>
          )}
          {changing && <button type="button" onClick={() => setChanging(false)} className="text-[13.5px] font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Manter o vídeo atual</button>}
        </div>
      )}
    </div>
  );
}

/** Como o vídeo aparece para o aluno: arquivo por link assinado, players conhecidos em iframe, o resto como link. */
export function VideoPreview({ url, title }: { url: string; title: string }) {
  const info = describeVideo(url);
  const file = useCourseFileUrl(info.kind === "file" ? url : null);
  return (
    <div className="ma-player vp-r16">
      {info.kind === "file" ? (
        file.status === "ready" ? (
          <video controls preload="metadata" playsInline className="h-full w-full" src={file.src} aria-label={`Vídeo da aula ${title}`} />
        ) : file.status === "error" ? (
          <div className="ma-player-msg">
            <p className="text-[14.5px] font-semibold">Não foi possível abrir o vídeo.</p>
            <button type="button" onClick={file.retry} className="vp-ghost mt-3 h-10 px-4 text-[13.5px]">Tentar de novo</button>
          </div>
        ) : (
          <div className="ma-player-msg"><Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none" aria-label="Carregando o vídeo" /></div>
        )
      ) : info.embedUrl ? (
        <iframe src={info.embedUrl} title={`Vídeo da aula ${title}`} className="h-full w-full" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      ) : info.kind === "link" ? (
        <div className="ma-player-msg">
          <ExternalLink className="h-8 w-8 opacity-70" aria-hidden />
          <p className="mt-3 text-[14.5px] font-semibold">O aluno abre este vídeo em outra página</p>
          <p className="mt-1 max-w-[360px] text-[13px] opacity-75">{info.source} não toca dentro da aula. Se for possível, use o link de incorporação do player.</p>
          <a href={safeNavigationUrl(url) ?? undefined} target="_blank" rel="noopener noreferrer" className="mt-3 text-[14px] font-semibold underline underline-offset-4">Abrir o link</a>
        </div>
      ) : (
        <div className="ma-player-msg">
          <AlertTriangle className="h-8 w-8 opacity-80" aria-hidden />
          <p className="mt-3 text-[14.5px] font-semibold">Este link não toca</p>
          <p className="mt-1 max-w-[360px] text-[13px] opacity-75">Ele não começa com https://. Troque pelo endereço seguro do vídeo.</p>
        </div>
      )}
    </div>
  );
}
