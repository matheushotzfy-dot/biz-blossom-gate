import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ImagePlus, Lightbulb, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { ACCEPTED_MIME, MAX_FILES_PER_MESSAGE, MAX_FILE_SIZE_MB } from '@/lib/ticketAttachments';
import { CATEGORY_ICON } from './categoryIcons';
import { SupportFiles } from './SupportFiles';
import {
  CATEGORIES, FAQ_ITEMS, REFERENCE_MAX, SUBJECT_MAX, URGENCY_OPTIONS, categoryById, isDraftDirty, messageBudget, suggestFaq, validateNewTicket,
  type CategoryId, type ComposerDraft,
} from './supportModel';

export type ComposerStep = 'topic' | 'details';

export interface SupportComposerProps {
  open: boolean; draft: ComposerDraft; submitting: boolean;
  /** Onde o popup abre: no assunto, ou direto nos detalhes quando o assunto já veio escolhido. */
  startAt: ComposerStep;
  onOpenChange: (open: boolean) => void; onChange: (draft: ComposerDraft) => void; onAddFiles: (files: File[]) => void; onSubmit: () => void; onClear: () => void;
}

/**
 * Abrir chamado em dois passos. Primeiro o assunto, em cartões com exemplos; depois os detalhes, com títulos
 * prontos do assunto, as respostas que podem resolver o que a pessoa está escrevendo, a referência certa
 * para aquele assunto (ID do saque, da venda, nome do produto) e os prints.
 */
export function SupportComposer({ open, draft, submitting, startAt, onOpenChange, onChange, onAddFiles, onSubmit, onClear }: SupportComposerProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<ComposerStep>(startAt);
  const [touched, setTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);

  useEffect(() => { if (open) { setStep(startAt); setTouched(false); setPeek(null); } }, [open, startAt]);
  useEffect(() => { if (open && step === 'details') window.setTimeout(() => subjectRef.current?.focus(), 60); }, [open, step]);

  const category = categoryById(draft.category) ?? CATEGORIES[CATEGORIES.length - 1];
  const Icon = CATEGORY_ICON[category.id];
  const errors = validateNewTicket(draft);
  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined);
  const budget = messageBudget(draft.category, draft.reference);
  const set = (patch: Partial<ComposerDraft>) => onChange({ ...draft, ...patch });
  const suggestions = useMemo(() => suggestFaq(FAQ_ITEMS, `${draft.subject} ${draft.message}`, draft.category), [draft.subject, draft.message, draft.category]);

  // Escolher o assunto sugere o título, mas nunca troca o que a pessoa já escreveu.
  const pickCategory = (id: CategoryId) => {
    const next = categoryById(id);
    const previous = categoryById(draft.category);
    const keep = draft.subject.trim() && draft.subject !== previous?.subject && !previous?.quick.includes(draft.subject);
    onChange({ ...draft, category: id, subject: keep ? draft.subject : '', reference: next?.ref ? draft.reference : '' });
    setStep('details');
  };
  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length) {
      document.getElementById(errors.subject ? 'sp-subject' : errors.message ? 'sp-message' : 'sp-reference')?.focus();
      return;
    }
    onSubmit();
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDragging(false);
    if (!submitting && e.dataTransfer.files.length) onAddFiles(Array.from(e.dataTransfer.files));
  };
  const full = draft.files.length >= MAX_FILES_PER_MESSAGE;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!submitting) onOpenChange(o); }}>
      <DialogContent className="sp-new" data-step={step}>
        {step === 'topic' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="sp-new-head">
              <DialogTitle className="font-heading text-[22px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">Sobre o que é?</DialogTitle>
              <DialogDescription className="mt-1 text-[14px] leading-snug text-muted-foreground">Escolha o assunto para o chamado chegar em quem resolve.</DialogDescription>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 sm:px-7">
              <div role="group" aria-label="Assunto do chamado" className="sp-pick">
                {CATEGORIES.map((c) => {
                  const CIcon = CATEGORY_ICON[c.id];
                  return (
                    <button key={c.id} type="button" className="sp-pick-item" aria-pressed={startAt === 'details' && draft.category === c.id} onClick={() => pickCategory(c.id)}>
                      <span className="sp-topic-icon" aria-hidden><CIcon className="h-5 w-5" /></span>
                      <span className="min-w-0">
                        <span className="block text-[15px] font-bold leading-tight text-foreground">{c.label}</span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{c.examples}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); submit(); }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
            onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }} onDrop={onDrop}>
            <div className="sp-new-head">
              <button type="button" className="sp-topic-chip" disabled={submitting} onClick={() => setStep('topic')} aria-label={`Assunto: ${category.label}. Trocar assunto`}>
                <Icon aria-hidden className="h-4 w-4" />{category.label}<span className="text-primary">Trocar</span>
              </button>
              <DialogTitle className="mt-3 font-heading text-[22px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">Conte o que aconteceu</DialogTitle>
              <DialogDescription className="mt-1 text-[14px] leading-snug text-muted-foreground">{category.tip}</DialogDescription>
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-6 pt-1 sm:px-7">
              <div>
                <label htmlFor="sp-subject" className="text-[14px] font-semibold text-foreground">Resuma em uma frase</label>
                {category.quick.length > 0 && (
                  <div role="group" aria-label="Títulos prontos" className="mt-2 flex flex-wrap gap-1.5">
                    {category.quick.map((q) => (
                      <button key={q} type="button" className="sp-quick" aria-pressed={draft.subject === q} disabled={submitting} onClick={() => set({ subject: q })}>{q}</button>
                    ))}
                  </div>
                )}
                <input ref={subjectRef} id="sp-subject" className="vp-field mt-2.5" value={draft.subject} maxLength={SUBJECT_MAX} disabled={submitting}
                  placeholder={category.quick[0] ? `Ex.: ${category.quick[0]}` : 'Ex.: Dúvida sobre o painel'} autoComplete="off"
                  aria-invalid={Boolean(show('subject'))} aria-describedby={show('subject') ? 'sp-subject-err' : undefined} onChange={(e) => set({ subject: e.target.value })} />
                {show('subject') && <p id="sp-subject-err" className="mt-1.5 text-[12.5px] font-medium text-destructive">{show('subject')}</p>}
              </div>

              {suggestions.length > 0 && (
                <div className="sp-suggest" role="region" aria-label="Respostas que podem resolver">
                  <p className="flex items-center gap-2 text-[13px] font-bold text-foreground"><Lightbulb aria-hidden className="h-4 w-4 text-primary" />Isto pode resolver agora</p>
                  <ul className="mt-1.5">
                    {suggestions.map((s) => {
                      const expanded = peek === s.id;
                      return (
                        <li key={s.id}>
                          <button type="button" className="sp-suggest-q" aria-expanded={expanded} onClick={() => setPeek(expanded ? null : s.id)}>
                            <span className="min-w-0 flex-1">{s.q}</span><ChevronDown aria-hidden className="h-4 w-4 shrink-0" />
                          </button>
                          {expanded && (
                            <div className="pb-2.5 pl-0.5">
                              <p className="text-[13.5px] leading-relaxed text-muted-foreground">{s.a}</p>
                              {s.link && <Link to={s.link.to} onClick={() => onOpenChange(false)} className="mt-1.5 inline-block text-[13px] font-semibold text-primary hover:underline">{s.link.label}</Link>}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div>
                <label htmlFor="sp-message" className="text-[14px] font-semibold text-foreground">Detalhes</label>
                <textarea id="sp-message" className="vp-field mt-2" rows={5} value={draft.message} maxLength={budget} disabled={submitting} placeholder={category.placeholder}
                  aria-invalid={Boolean(show('message'))} aria-describedby="sp-message-hint" style={{ resize: 'none' }} onChange={(e) => set({ message: e.target.value })} />
                <p id="sp-message-hint" className="mt-1.5 flex justify-between gap-3 text-[12.5px] leading-snug">
                  <span className={show('message') ? 'font-medium text-destructive' : 'text-muted-foreground'}>{show('message') ?? 'O que você tentou, o que apareceu na tela e desde quando.'}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{draft.message.length}/{budget}</span>
                </p>
              </div>

              {category.ref && (
                <div>
                  <label htmlFor="sp-reference" className="flex items-baseline gap-2 text-[14px] font-semibold text-foreground">{category.ref.label}<span className="text-[12.5px] font-normal text-muted-foreground">opcional</span></label>
                  <input id="sp-reference" className="vp-field mt-2" value={draft.reference} maxLength={REFERENCE_MAX} disabled={submitting} placeholder={category.ref.placeholder} autoComplete="off"
                    aria-invalid={Boolean(show('reference'))} onChange={(e) => set({ reference: e.target.value })} />
                  {show('reference') && <p className="mt-1.5 text-[12.5px] font-medium text-destructive">{show('reference')}</p>}
                </div>
              )}

              <div>
                <p className="text-[14px] font-semibold text-foreground">Prints <span className="text-[12.5px] font-normal text-muted-foreground">opcional</span></p>
                <input ref={fileInput} type="file" multiple accept={ACCEPTED_MIME} className="hidden" onChange={(e) => { onAddFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
                <button type="button" className="sp-drop-zone mt-2" data-active={dragging || undefined} disabled={submitting || full} onClick={() => fileInput.current?.click()}>
                  <ImagePlus aria-hidden className="h-5 w-5 shrink-0 text-primary" />
                  <span className="min-w-0 text-left">
                    <span className="block text-[13.5px] font-semibold text-foreground">{full ? 'Limite de arquivos atingido' : dragging ? 'Solte para anexar' : 'Arraste os prints aqui ou clique para escolher'}</span>
                    <span className="block text-[12px] text-muted-foreground">Até {MAX_FILES_PER_MESSAGE} arquivos de {MAX_FILE_SIZE_MB} MB. Imagem, PDF ou planilha.</span>
                  </span>
                </button>
                {draft.files.length > 0 && <div className="mt-3"><SupportFiles files={draft.files} disabled={submitting} onChange={(files) => set({ files })} /></div>}
              </div>

              <div>
                <p id="sp-urgency" className="text-[14px] font-semibold text-foreground">Urgência</p>
                <div role="radiogroup" aria-labelledby="sp-urgency" className="sp-seg mt-2">
                  {URGENCY_OPTIONS.map((o) => (
                    <button key={o.value} type="button" role="radio" aria-checked={draft.priority === o.value} disabled={submitting} onClick={() => set({ priority: o.value })}>{o.label}</button>
                  ))}
                </div>
                <p className="mt-1.5 text-[12.5px] text-muted-foreground">{URGENCY_OPTIONS.find((o) => o.value === draft.priority)?.hint ?? URGENCY_OPTIONS[0].hint}</p>
              </div>
            </div>

            <div className="sp-new-foot">
              <button type="button" className="vp-ghost !h-11" disabled={submitting} onClick={() => setStep('topic')}><ArrowLeft className="h-4 w-4" />Voltar</button>
              {isDraftDirty(draft) && Boolean(draft.subject.trim() || draft.message.trim() || draft.reference.trim() || draft.files.length) && (
                <button type="button" className="hidden text-[13px] font-semibold text-muted-foreground hover:text-foreground sm:block" disabled={submitting}
                  onClick={() => { onClear(); setTouched(false); setStep('topic'); }}>Limpar</button>
              )}
              <button type="submit" className={cn('vp-cta !h-11 ml-auto min-w-[160px] justify-center')} disabled={submitting}>
                {submitting ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Abrindo…</> : 'Abrir chamado'}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
