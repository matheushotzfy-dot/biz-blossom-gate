import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { NoticeGlyph, TONE } from "./parts";
import { linkLabel, noticeLook, safeLinkPath, teamLabel, whenLabel, type NoticeRow } from "./noticeModel";

export interface PinnedNoticeProps {
  notice: Pick<NoticeRow, "title" | "message" | "type" | "created_at" | "link_path" | "batch_id">;
  /** Quantos avisos ainda esperam depois deste. */
  after?: number;
  busy?: boolean;
  error?: string | null;
  onAck?: () => void;
  onOpen?: (path: string) => void;
  /** No admin: mostra exatamente o cartão do seller, com os botões só de enfeite. */
  preview?: boolean;
  compact?: boolean;
  className?: string;
}

/** Aviso da equipe fixado: fica no topo do painel até o seller clicar em "Li e entendi". */
export function PinnedNotice({ notice, after = 0, busy, error, onAck, onOpen, preview, compact, className }: PinnedNoticeProps) {
  const look = noticeLook({ type: notice.type, batch_id: notice.batch_id ?? "team" });
  const tone = TONE[look.tone];
  const link = safeLinkPath(notice.link_path);
  const title = notice.title.trim() || "Título do aviso";
  const message = notice.message.trim() || "A mensagem aparece aqui.";
  return (
    <section
      aria-label={preview ? undefined : `${teamLabel(notice.type)}: ${title}`}
      className={cn("rounded-[20px] border", tone.line, tone.soft, compact ? "p-4" : "p-4 sm:p-5", className)}
    >
      <div className="flex gap-3.5">
        <NoticeGlyph icon={look.icon} tone={look.tone} size={compact ? "md" : "lg"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <p className={cn("text-[12.5px] font-semibold", tone.text)}>{teamLabel(notice.type)}</p>
            <p className="text-[12.5px] text-muted-foreground">{preview ? "agora" : whenLabel(notice.created_at)}</p>
          </div>
          <h3 className={cn("mt-1 break-words font-bold leading-snug text-foreground", compact ? "text-[14.5px]" : "text-[16px]", !notice.title.trim() && "text-muted-foreground/70")}>{title}</h3>
          <p className={cn("mt-1 whitespace-pre-wrap break-words leading-relaxed", compact ? "text-[13.5px]" : "text-[14px]", notice.message.trim() ? "text-foreground/80" : "text-muted-foreground/70")}>{message}</p>

          <div className="mt-3.5 flex flex-col gap-2 min-[420px]:flex-row min-[420px]:flex-wrap min-[420px]:items-center">
            <button
              type="button"
              className="vp-cta !h-10 justify-center gap-1.5 !px-5 text-[13.5px]"
              onClick={preview ? undefined : onAck}
              disabled={busy}
              tabIndex={preview ? -1 : undefined}
              aria-hidden={preview || undefined}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={2.6} />}
              Li e entendi
            </button>
            {link && (
              <button
                type="button"
                className="vp-ghost !h-10 justify-center !px-4 text-[13.5px]"
                onClick={preview ? undefined : () => onOpen?.(link)}
                tabIndex={preview ? -1 : undefined}
                aria-hidden={preview || undefined}
              >
                {linkLabel(link)}
              </button>
            )}
            {after > 0 && <p className="text-[12.5px] text-muted-foreground min-[420px]:ml-auto">{after === 1 ? "Mais 1 aviso depois deste" : `Mais ${after} avisos depois deste`}</p>}
          </div>
          {error && <p role="alert" className="mt-2 text-[13px] font-medium text-destructive">{error}</p>}
        </div>
      </div>
    </section>
  );
}
