/**
 * Questionário da aula (montado pelo seller no construtor). O aluno responde e o servidor corrige
 * (`grade_quiz_attempt`), grava a tentativa e só então devolve o gabarito. Na prévia do produtor nada é gravado:
 * a correção é feita aqui com o gabarito que só o dono lê (`get_lesson_quiz_for_owner`).
 */
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RotateCcw, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { gradeLocally, quizErrorMessage, toOptions } from "@/components/member/quizModel";
import { isMissingFunction } from "@/components/member/memberApi";
import { Note, Spinner } from "@/components/member/ui";

type Quiz = { id: string; title: string; description: string | null; passing_score: number; max_attempts: number };
type Question = { id: string; question: string; options: string[]; explanation: string | null; sort_order: number; correct_index?: number };
type Attempt = { id: string; score: number; passed: boolean; created_at: string };
type QuizData = { quiz: Quiz; questions: Question[]; attempts: Attempt[]; preview: boolean; previewGradable: boolean } | null;
type GradeResult = { score: number; passed: boolean; results: { question_id: string; correct_index: number; is_correct: boolean }[] };

const normalize = (rows: Array<Record<string, unknown>>): Question[] =>
  rows
    .map((r) => ({
      id: String(r.id), question: String(r.question ?? ""), options: toOptions(r.options), explanation: (r.explanation as string | null) ?? null,
      sort_order: Number(r.sort_order ?? 0), ...(typeof r.correct_index === "number" ? { correct_index: r.correct_index } : {}),
    }))
    .filter((q) => q.question && q.options.length >= 2)
    .sort((a, b) => a.sort_order - b.sort_order);

async function fetchQuiz(lessonId: string, userId: string, preview: boolean): Promise<QuizData> {
  if (preview) {
    const { data, error } = await supabase.rpc("get_lesson_quiz_for_owner" as never, { _lesson_id: lessonId } as never);
    if (!error) {
      const raw = data as unknown as (Quiz & { questions?: Array<Record<string, unknown>> }) | null;
      if (!raw) return null;
      return { quiz: { id: raw.id, title: raw.title, description: raw.description ?? null, passing_score: Number(raw.passing_score ?? 70), max_attempts: Number(raw.max_attempts ?? 0) }, questions: normalize(raw.questions ?? []), attempts: [], preview: true, previewGradable: true };
    }
    if (!isMissingFunction(error) && !/denied|42501/i.test(`${error.message} ${error.code}`)) throw error;
    // Sem a função (ou equipe que não é dona): mostra as perguntas sem corrigir.
  }
  const { data: quiz, error } = await supabase.from("quizzes").select("id, title, description, passing_score, max_attempts").eq("lesson_id", lessonId).maybeSingle();
  if (error) throw error;
  if (!quiz) return null;
  const [qs, at] = await Promise.all([
    supabase.rpc("get_quiz_questions_for_student", { _quiz_id: quiz.id }),
    preview ? Promise.resolve({ data: [], error: null }) : supabase.from("quiz_attempts").select("id, score, passed, created_at").eq("quiz_id", quiz.id).eq("user_id", userId).order("created_at", { ascending: false }),
  ]);
  if (qs.error) throw qs.error;
  if (at.error) throw at.error;
  return { quiz: { ...(quiz as Quiz), max_attempts: Number(quiz.max_attempts ?? 0) }, questions: normalize((qs.data ?? []) as unknown as Array<Record<string, unknown>>), attempts: (at.data ?? []) as Attempt[], preview, previewGradable: false };
}

export function useLessonQuiz(lessonId: string | null, userId: string, preview: boolean, enabled = true) {
  return useQuery({ queryKey: ["lesson-quiz", lessonId, userId, preview], queryFn: () => fetchQuiz(lessonId as string, userId, preview), enabled: !!lessonId && enabled, staleTime: 30_000, retry: 1 });
}

export function LessonQuiz({ lessonId, userId, preview }: { lessonId: string; userId: string; preview: boolean }) {
  const qc = useQueryClient();
  const q = useLessonQuiz(lessonId, userId, preview);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<{ score: number; passed: boolean; correct: Record<string, number> } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  if (q.isPending) return <span data-skeleton className="alu-skel" style={{ height: 220 }} aria-label="Carregando o questionário" />;
  if (q.isError) return <Note tone="danger" action={<button type="button" className="alu-btn" data-size="sm" onClick={() => void q.refetch()}>Tentar de novo</button>}>O questionário não carregou.</Note>;
  if (!q.data || q.data.questions.length === 0) return <p className="alu-muted">Esta aula não tem questionário.</p>;

  const { quiz, questions, attempts, previewGradable } = q.data;
  const best = attempts.length ? Math.max(...attempts.map((a) => a.score)) : null;
  const usedAll = !preview && quiz.max_attempts > 0 && attempts.length >= quiz.max_attempts;
  const answered = questions.filter((x) => answers[x.id] !== undefined).length;
  const finished = result !== null;
  const left = quiz.max_attempts > 0 ? Math.max(0, quiz.max_attempts - attempts.length) : null;

  const submit = async () => {
    if (answered !== questions.length || submitting) return;
    setError(null);
    if (preview) {
      if (!previewGradable) { setError("Na prévia o questionário não é corrigido. O aluno recebe a nota ao enviar."); return; }
      const r = gradeLocally(questions, answers, quiz.passing_score);
      setResult(r);
      requestAnimationFrame(() => resultRef.current?.focus());
      return;
    }
    setSubmitting(true);
    const { data, error: err } = await supabase.rpc("grade_quiz_attempt", { _quiz_id: quiz.id, _answers: answers });
    setSubmitting(false);
    if (err || !data) { setError(quizErrorMessage(err?.message ?? "")); return; }
    const r = data as unknown as GradeResult;
    setResult({ score: r.score, passed: r.passed, correct: Object.fromEntries(r.results.map((x) => [x.question_id, x.correct_index])) });
    requestAnimationFrame(() => resultRef.current?.focus());
    await qc.invalidateQueries({ queryKey: ["lesson-quiz", lessonId, userId, preview] });
  };

  const again = () => { setAnswers({}); setResult(null); setError(null); };
  const canAgain = finished && !result.passed && (preview || left === null || left > 0);

  const meta = [
    `Nota mínima ${quiz.passing_score}%`,
    quiz.max_attempts > 0 && !preview ? `${attempts.length} de ${quiz.max_attempts} tentativas usadas` : null,
    best !== null ? `sua melhor nota ${best}%` : null,
  ].filter(Boolean).join(", ");

  return (
    <section className="alu-quiz" aria-labelledby={`alu-quiz-${lessonId}`}>
      <h2 id={`alu-quiz-${lessonId}`} className="alu-h2" style={{ fontSize: 19 }}>{quiz.title || "Questionário"}</h2>
      {quiz.description && <p className="alu-muted" style={{ marginTop: 6 }}>{quiz.description}</p>}
      <p className="alu-quiz-meta">{meta}.</p>
      {preview && <div style={{ marginTop: 14 }}><Note>Na prévia a nota não é gravada e não gasta tentativa.</Note></div>}
      {usedAll && !finished && <div style={{ marginTop: 14 }}><Note>Você já usou todas as tentativas. Sua melhor nota foi {best ?? 0}%.</Note></div>}

      {finished && (
        <div ref={resultRef} tabIndex={-1} className="alu-score" data-pass={result.passed ? "" : undefined} role="status" style={{ outline: "none" }}>
          <span className="alu-score-num">{result.score}%</span>
          <span className="alu-score-text">
            <b>{result.passed ? "Você passou" : "Ainda não foi desta vez"}</b>
            <small>{result.passed ? `A nota mínima era ${quiz.passing_score}%.` : `Faltou chegar a ${quiz.passing_score}%.${left !== null && !preview ? ` ${left === 1 ? "Resta 1 tentativa" : left === 0 ? "Não restam tentativas" : `Restam ${left} tentativas`}.` : ""}`}</small>
          </span>
          {canAgain && <button type="button" className="alu-btn" data-size="sm" onClick={again}><RotateCcw aria-hidden /> Responder de novo</button>}
        </div>
      )}

      <ol>
        {questions.map((qu, qi) => {
          const chosen = answers[qu.id];
          return (
            <li key={qu.id}>
              <fieldset disabled={finished || submitting || usedAll}>
                <legend><span>{qi + 1}.</span>{qu.question}</legend>
                <div className="alu-opts">
                  {qu.options.map((opt, oi) => {
                    const isChosen = chosen === oi;
                    const right = finished && oi === result.correct[qu.id];
                    const wrong = finished && isChosen && !right;
                    const state = right ? "right" : wrong ? "wrong" : finished ? "idle" : isChosen ? "chosen" : undefined;
                    return (
                      <label key={oi} className="alu-opt" data-state={state} data-locked={usedAll ? "" : undefined}>
                        <input type="radio" name={`alu-q-${qu.id}`} checked={isChosen} onChange={() => setAnswers((a) => ({ ...a, [qu.id]: oi }))} />
                        <span className="alu-opt-key" aria-hidden>{String.fromCharCode(65 + oi)}</span>
                        <span style={{ minWidth: 0 }}>{opt}</span>
                        {right && <><CheckCircle2 aria-hidden /><span className="sr-only">Resposta certa</span></>}
                        {wrong && <><XCircle aria-hidden /><span className="sr-only">Sua resposta, errada</span></>}
                      </label>
                    );
                  })}
                </div>
                {finished && qu.explanation && <p className="alu-explain">{qu.explanation}</p>}
              </fieldset>
            </li>
          );
        })}
      </ol>

      {error && <div style={{ marginTop: 18 }}><Note tone="danger">{error}</Note></div>}
      {!finished && !usedAll && (
        <div className="alu-row-end" style={{ marginTop: 22, justifyContent: "flex-start" }}>
          <button type="button" className="alu-btn" data-tone="green" onClick={() => void submit()} disabled={answered !== questions.length || submitting}>
            {submitting && <Spinner />}Enviar respostas
          </button>
          <span className="alu-counter" style={{ marginRight: 0 }}>{answered} de {questions.length} respondidas</span>
        </div>
      )}
    </section>
  );
}
