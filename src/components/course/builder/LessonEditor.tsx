import { useState, type ReactNode } from "react";
import "../membros.css";
import { ArrowLeft, Trash2 } from "lucide-react";

import { MAX_DRIP_DAYS, MAX_DURATION_MINUTES, MAX_LESSON_TITLE } from "./builderModel";
import { Switch } from "@/components/ui/switch";
import { FREE_LESSON_CONTROL, freeHint } from "./features";
import { MaterialsSection, type AttachmentUpload } from "./MaterialsSection";
import { QuizSection } from "./QuizSection";
import { VideoSection, type VideoUpload } from "./VideoSection";
import type { BuilderAttachment, BuilderLesson } from "./types";

export interface LessonEditorProps {
  lesson: BuilderLesson;
  moduleTitle: string;
  lessonNumber: number;
  lessonTotal: number;
  onTitle: (v: string) => void;
  onTitleBlur: () => void;
  onDescription: (v: string) => void;
  onDuration: (v: number) => void;
  onDrip: (v: number) => void;
  onUnsetFree: () => void;
  /** Liga ou desliga "Aula grátis" (salva na hora, como os outros campos). */
  onFree: (v: boolean) => void;
  /** O banco tem a vitrine de aula grátis (mesma migration da liberação programada). */
  showFree: boolean;
  showDrip: boolean;
  showQuiz: boolean;
  onQuizDirty: (dirty: boolean) => void;
  // vídeo
  videoBusy: boolean;
  videoUpload: VideoUpload | null;
  videoError: string | null;
  onDismissVideoError: () => void;
  onVideoFile: (file: File) => void;
  onVideoLink: (url: string) => Promise<boolean>;
  onRemoveVideo: () => void;
  // materiais
  attachmentsStatus: "loading" | "ready" | "error";
  attachments: BuilderAttachment[];
  attachmentUploads: AttachmentUpload[];
  onAttachmentFiles: (files: File[]) => void;
  onDeleteAttachment: (att: BuilderAttachment) => void;
  onRetryAttachments: () => void;
  onDismissAttachment: (id: string) => void;
  onDeleteLesson: () => void;
  onBack: () => void;
}

function Section({ id, title, hint, children }: { id: string; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="ma-sec" aria-labelledby={id}>
      <div className="ma-sec-head">
        <h3 id={id} className="ma-sec-title">{title}</h3>
        {hint && <p className="ma-sec-hint">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function LessonEditor(p: LessonEditorProps) {
  const [title, setTitle] = useState(p.lesson.title);
  const [description, setDescription] = useState(p.lesson.description ?? "");
  const [duration, setDuration] = useState(p.lesson.duration_minutes ?? 0);
  const [drip, setDrip] = useState(p.lesson.drip_days ?? 0);
  const titleEmpty = title.trim() === "";
  const freeControl = FREE_LESSON_CONTROL && p.showFree;
  const id = p.lesson.id;

  return (
    <div className="ma-editor">
      <button type="button" onClick={p.onBack} className="vp-ghost mb-4 h-10 px-4 text-[13.5px] lg:hidden">
        <ArrowLeft className="h-4 w-4" strokeWidth={2.2} />
        Módulos e aulas
      </button>

      <p className="truncate text-[13.5px] text-muted-foreground">{p.moduleTitle}, aula {p.lessonNumber} de {p.lessonTotal}</p>
      <label htmlFor="lesson-title" className="sr-only">Título da aula</label>
      <input
        id="lesson-title"
        className="ma-title-input"
        value={title}
        maxLength={MAX_LESSON_TITLE}
        onChange={(e) => { setTitle(e.target.value); if (e.target.value.trim()) p.onTitle(e.target.value); }}
        onBlur={() => { if (titleEmpty) setTitle(p.lesson.title); p.onTitleBlur(); }}
        aria-invalid={titleEmpty || undefined}
        aria-describedby={titleEmpty ? "lesson-title-msg" : undefined}
        placeholder="Título da aula"
        autoComplete="off"
      />
      {titleEmpty && <p id="lesson-title-msg" role="alert" className="mt-1 text-[12.5px] font-medium text-destructive">Dê um nome à aula. Sem nome, a mudança não é salva.</p>}

      <Section id={`sec-video-${id}`} title="Vídeo" hint="Envie o arquivo ou use o link de um vídeo já hospedado. Aula sem vídeo vira aula de leitura.">
        <VideoSection
          lessonTitle={title || p.lesson.title}
          videoUrl={p.lesson.video_url}
          busy={p.videoBusy}
          upload={p.videoUpload}
          error={p.videoError}
          onDismissError={p.onDismissVideoError}
          onPickFile={p.onVideoFile}
          onSetLink={p.onVideoLink}
          onRemove={p.onRemoveVideo}
        />
      </Section>

      <Section id={`sec-desc-${id}`} title="Descrição" hint="Aparece embaixo do vídeo. Texto simples; as quebras de linha são mantidas.">
        <label htmlFor="lesson-description" className="sr-only">Descrição da aula</label>
        <textarea
          id="lesson-description"
          value={description}
          onChange={(e) => { setDescription(e.target.value); p.onDescription(e.target.value); }}
          placeholder="O que o aluno aprende nesta aula, links úteis e o que fazer depois."
          rows={6}
          className="vp-field resize-y leading-relaxed"
        />
      </Section>

      <Section id={`sec-files-${id}`} title="Materiais" hint="Arquivos para baixar. Só quem tem acesso à área consegue abrir.">
        <MaterialsSection
          status={p.attachmentsStatus}
          attachments={p.attachments}
          uploads={p.attachmentUploads}
          onPickFiles={p.onAttachmentFiles}
          onDelete={p.onDeleteAttachment}
          onRetryLoad={p.onRetryAttachments}
          onDismiss={p.onDismissAttachment}
        />
      </Section>

      {p.showQuiz && (
        <Section id={`sec-quiz-${id}`} title="Questionário" hint="Opcional. Aparece para o aluno embaixo da descrição.">
          <QuizSection lessonId={id} onDirtyChange={p.onQuizDirty} />
        </Section>
      )}

      <Section id={`sec-opts-${id}`} title="Opções">
        <div className="ma-opts">
          <div className="ma-opt">
            <div className="min-w-0">
              <label htmlFor="lesson-duration" className="text-[14.5px] font-semibold text-foreground">Duração</label>
              <p className="text-[13px] leading-snug text-muted-foreground">O aluno vê esse tempo na lista de aulas.</p>
            </div>
            <div className="ma-suffix ma-num">
              <input
                id="lesson-duration" className="vp-field text-center font-bold tabular-nums" inputMode="numeric" placeholder="0"
                value={duration === 0 ? "" : String(duration)}
                onChange={(e) => { const v = Math.min(Number(e.target.value.replace(/\D/g, "")) || 0, MAX_DURATION_MINUTES); setDuration(v); p.onDuration(v); }}
              />
              <span>min</span>
            </div>
          </div>
          {p.showDrip && (
            <div className="ma-opt">
              <div className="min-w-0">
                <label htmlFor="lesson-drip" className="text-[14.5px] font-semibold text-foreground">Liberar depois da compra</label>
                <p className="text-[13px] leading-snug text-muted-foreground">{drip > 0 ? `O aluno vê esta aula ${drip} ${drip === 1 ? "dia" : "dias"} depois de receber o acesso.` : "Vazio: a aula abre assim que o aluno recebe o acesso."}</p>
              </div>
              <div className="ma-suffix ma-num">
                <input
                  id="lesson-drip" className="vp-field text-center font-bold tabular-nums" inputMode="numeric" placeholder="0"
                  value={drip === 0 ? "" : String(drip)}
                  onChange={(e) => { const v = Math.min(Number(e.target.value.replace(/\D/g, "")) || 0, MAX_DRIP_DAYS); setDrip(v); p.onDrip(v); }}
                />
                <span>dias</span>
              </div>
            </div>
          )}
          {freeControl && (
            <div className="ma-opt">
              <div className="min-w-0">
                <label htmlFor="lesson-free" className="text-[14.5px] font-semibold text-foreground">Aula grátis</label>
                <p id="lesson-free-hint" className="text-[13px] leading-snug text-muted-foreground">{freeHint(p.lesson.is_free, drip)}</p>
              </div>
              <Switch id="lesson-free" checked={p.lesson.is_free} onCheckedChange={p.onFree} aria-describedby="lesson-free-hint" className="ma-free-switch" />
            </div>
          )}
          {!freeControl && p.lesson.is_free && (
            <div className="ma-opt">
              <div className="min-w-0">
                <p className="text-[14.5px] font-semibold text-foreground">Marcada como aula grátis</p>
                <p className="text-[13px] leading-snug text-muted-foreground">Hoje nenhuma tela mostra aula grátis para quem não comprou. A marca só deixa o título e o texto legíveis para qualquer conta logada.</p>
              </div>
              <button type="button" onClick={p.onUnsetFree} className="vp-ghost h-10 shrink-0 px-4 text-[13.5px]">Desmarcar</button>
            </div>
          )}
        </div>
        <div className="ma-danger">
          <div className="min-w-0">
            <p className="text-[14.5px] font-semibold text-foreground">Excluir esta aula</p>
            <p className="text-[13px] leading-snug text-muted-foreground">O vídeo enviado, os materiais e o questionário saem junto.</p>
          </div>
          <button type="button" onClick={p.onDeleteLesson} className="vp-ghost h-10 shrink-0 px-4 text-[13.5px] !text-destructive"><Trash2 className="h-4 w-4" strokeWidth={2.2} />Excluir aula</button>
        </div>
      </Section>
    </div>
  );
}
