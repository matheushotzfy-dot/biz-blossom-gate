import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ListChecks, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useConfirm } from "@/components/seller-ui/confirm";
import { cn } from "@/lib/utils";
import {
  emptyQuiz, newQuestion, quizErrorMessage, quizFromServer, quizPayload, quizProblem,
  type QuizDraft, type QuizFromServer, type QuizQuestionDraft,
} from "./builderModel";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; saved: QuizFromServer | null };

/**
 * Questionário da aula (opcional). Só aparece quando o banco tem `save_lesson_quiz`. Grava inteiro, num clique,
 * porque o servidor confere tudo junto; o gabarito só é lido pelo dono (`get_lesson_quiz_for_owner`).
 */
export function QuizSection({ lessonId, onDirtyChange }: { lessonId: string; onDirtyChange: (dirty: boolean) => void }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [draft, setDraft] = useState<QuizDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ message: string; question?: number } | null>(null);
  const baseline = useRef("");
  const { ask, dialog } = useConfirm();

  const fetchQuiz = useCallback(async () => {
    setLoad({ status: "loading" });
    const { data, error } = await supabase.rpc("get_lesson_quiz_for_owner" as never, { _lesson_id: lessonId } as never);
    if (error) { setLoad({ status: "error" }); return; }
    const saved = (data as QuizFromServer | null) ?? null;
    setLoad({ status: "ready", saved });
    const d = saved ? quizFromServer(saved) : null;
    setDraft(d);
    baseline.current = JSON.stringify(d);
    setProblem(null);
  }, [lessonId]);

  useEffect(() => { void fetchQuiz(); }, [fetchQuiz]);

  const dirty = load.status === "ready" && JSON.stringify(draft) !== baseline.current;
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  if (load.status === "loading") return <div className="vp-skel h-14 w-full rounded-[16px]" aria-label="Carregando questionário" />;
  if (load.status === "error") {
    return (
      <div role="alert" className="ma-inline-error">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">Não foi possível carregar o questionário.</p>
        <button type="button" onClick={() => void fetchQuiz()} className="shrink-0 rounded-full px-2 text-[13px] font-semibold underline-offset-4 hover:underline">Tentar de novo</button>
      </div>
    );
  }

  const saved = load.saved;
  const setQ = (i: number, patch: Partial<QuizQuestionDraft>) => setDraft((d) => (d ? { ...d, questions: d.questions.map((q, k) => (k === i ? { ...q, ...patch } : q)) } : d));

  const save = async () => {
    if (!draft || saving) return;
    const p = quizProblem(draft);
    if (p) { setProblem(p); return; }
    setSaving(true);
    setProblem(null);
    const { data, error } = await supabase.rpc("save_lesson_quiz" as never, { _lesson_id: lessonId, _quiz: quizPayload(draft) } as never);
    setSaving(false);
    if (error) { setProblem({ message: quizErrorMessage(error.message) }); return; }
    const next = (data as QuizFromServer | null) ?? null;
    setLoad({ status: "ready", saved: next });
    const d = next ? quizFromServer(next) : draft;
    setDraft(d);
    baseline.current = JSON.stringify(d);
    toast.success("Questionário salvo.");
  };

  const remove = async () => {
    if (saved) {
      const ok = await ask({
        title: "Apagar o questionário?",
        description: saved.attempts > 0 ? `As ${saved.attempts} tentativas dos alunos também são apagadas. Não dá para desfazer.` : "As perguntas somem desta aula. Não dá para desfazer.",
        confirmLabel: "Apagar questionário", cancelLabel: "Manter",
      });
      if (!ok) return;
      setSaving(true);
      const { error } = await supabase.rpc("delete_lesson_quiz" as never, { _lesson_id: lessonId } as never);
      setSaving(false);
      if (error) { setProblem({ message: "Não foi possível apagar o questionário. Tente de novo." }); return; }
      toast.success("Questionário apagado.");
    }
    setLoad({ status: "ready", saved: null });
    setDraft(null);
    baseline.current = JSON.stringify(null);
    setProblem(null);
  };

  const discard = () => { const d = saved ? quizFromServer(saved) : null; setDraft(d); setProblem(null); };

  if (!draft) {
    return (
      <>
        <button type="button" onClick={() => setDraft(emptyQuiz())} className="ma-drop ma-drop-sm vp-r16">
          <ListChecks className="h-5 w-5 text-muted-foreground" aria-hidden />
          <span className="min-w-0 text-left">
            <span className="block text-[14.5px] font-semibold text-foreground">Adicionar questionário</span>
            <span className="block text-[12.5px] leading-snug text-muted-foreground">Perguntas de múltipla escolha corrigidas na hora. O aluno vê a nota e a explicação de cada resposta.</span>
          </span>
        </button>
        {dialog}
      </>
    );
  }

  return (
    <div className="space-y-4">
      {saved && saved.attempts > 0 && (
        <p className="text-[13px] leading-snug text-muted-foreground">{saved.attempts} {saved.attempts === 1 ? "tentativa registrada" : "tentativas registradas"}. Mudar as perguntas não apaga as tentativas, mas as próximas notas usam as perguntas novas.</p>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[minmax(0,1fr)_150px_170px]">
        <div>
          <label htmlFor={`qz-title-${lessonId}`} className="mb-2 block text-[13.5px] font-semibold text-foreground">Título</label>
          <input id={`qz-title-${lessonId}`} className="vp-field" maxLength={120} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </div>
        <div>
          <label htmlFor={`qz-pass-${lessonId}`} className="mb-2 block text-[13.5px] font-semibold text-foreground">Nota mínima</label>
          <div className="ma-suffix"><input id={`qz-pass-${lessonId}`} className="vp-field tabular-nums" inputMode="numeric" value={String(draft.passingScore)} onChange={(e) => setDraft({ ...draft, passingScore: Math.min(100, Number(e.target.value.replace(/\D/g, "")) || 0) })} /><span>%</span></div>
        </div>
        <div>
          <label htmlFor={`qz-max-${lessonId}`} className="mb-2 block text-[13.5px] font-semibold text-foreground">Tentativas</label>
          <select id={`qz-max-${lessonId}`} className="vp-field ma-select" value={draft.maxAttempts} onChange={(e) => setDraft({ ...draft, maxAttempts: Number(e.target.value) })}>
            <option value={0}>Sem limite</option>
            {[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n} {n === 1 ? "tentativa" : "tentativas"}</option>)}
          </select>
        </div>
      </div>

      <ol className="space-y-3" aria-label="Perguntas">
        {draft.questions.map((q, i) => (
          <li key={q.key} className={cn("ma-q", problem?.question === i && "ma-q-bad")}>
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-bold text-muted-foreground">Pergunta {i + 1}</span>
              <button type="button" disabled={draft.questions.length === 1} onClick={() => setDraft({ ...draft, questions: draft.questions.filter((_, k) => k !== i) })} className="ml-auto rounded-full px-2 py-1 text-[13px] font-semibold text-muted-foreground hover:text-destructive disabled:opacity-40" aria-label={`Remover a pergunta ${i + 1}`}>Remover</button>
            </div>
            <textarea aria-label={`Texto da pergunta ${i + 1}`} className="vp-field mt-2 resize-none" rows={2} maxLength={500} placeholder="Escreva a pergunta" value={q.question} onChange={(e) => setQ(i, { question: e.target.value })} />
            <fieldset className="mt-3 space-y-2">
              <legend className="mb-1 text-[13px] text-muted-foreground">Alternativas. Marque a certa.</legend>
              {q.options.map((opt, k) => (
                <div key={k} className="flex items-center gap-2">
                  <button
                    type="button" aria-pressed={q.correctIndex === k} aria-label={`Marcar a alternativa ${k + 1} como a certa`}
                    onClick={() => setQ(i, { correctIndex: k })}
                    className="ma-right grid h-10 w-10 shrink-0 place-items-center rounded-full" data-on={q.correctIndex === k || undefined}
                  >
                    {q.correctIndex === k ? <Check className="h-4 w-4" strokeWidth={3} /> : <span className="text-[13px] font-bold">{String.fromCharCode(65 + k)}</span>}
                  </button>
                  <input aria-label={`Alternativa ${k + 1} da pergunta ${i + 1}`} className="vp-field min-w-0 flex-1" maxLength={300} value={opt} onChange={(e) => setQ(i, { options: q.options.map((o, j) => (j === k ? e.target.value : o)) })} />
                  <button
                    type="button" disabled={q.options.length <= 2} aria-label={`Remover a alternativa ${k + 1}`}
                    onClick={() => setQ(i, { options: q.options.filter((_, j) => j !== k), correctIndex: q.correctIndex === null ? null : q.correctIndex === k ? null : q.correctIndex > k ? q.correctIndex - 1 : q.correctIndex })}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              {q.options.length < 6 && (
                <button type="button" onClick={() => setQ(i, { options: [...q.options, ""] })} className="ma-add rounded-full"><Plus className="h-4 w-4" />Alternativa</button>
              )}
            </fieldset>
            <label className="mt-3 block">
              <span className="mb-1.5 block text-[13px] text-muted-foreground">Explicação depois de responder <span className="font-medium">(opcional)</span></span>
              <textarea className="vp-field resize-none" rows={2} maxLength={1000} value={q.explanation} onChange={(e) => setQ(i, { explanation: e.target.value })} />
            </label>
          </li>
        ))}
      </ol>
      {draft.questions.length < 50 && (
        <button type="button" onClick={() => setDraft({ ...draft, questions: [...draft.questions, newQuestion()] })} className="vp-ghost h-10 px-4 text-[13.5px]"><Plus className="h-4 w-4" />Adicionar pergunta</button>
      )}

      {problem && (
        <div role="alert" className="ma-inline-error"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /><p className="min-w-0 flex-1">{problem.message}</p></div>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" onClick={() => void remove()} disabled={saving} className="vp-ghost h-11 px-4 text-[13.5px] !text-destructive"><Trash2 className="h-4 w-4" />{saved ? "Apagar questionário" : "Descartar"}</button>
        <span className="ml-auto text-[13px] text-muted-foreground">{dirty ? "Alterações não salvas" : saved ? "Salvo" : ""}</span>
        {dirty && saved && <button type="button" onClick={discard} disabled={saving} className="vp-ghost h-11 px-4 text-[13.5px]">Desfazer</button>}
        <button type="button" onClick={() => void save()} disabled={saving || !dirty} className="vp-cta h-11 px-5 text-[14px]">{saving ? "Salvando…" : "Salvar questionário"}</button>
      </div>
      {dialog}
    </div>
  );
}
