/** Regras puras do questionário do aluno (testadas em member-course.test.ts). */

/** As opções chegam como array JSON (ou texto JSON, em linhas antigas). */
export function toOptions(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Correção local, só para a prévia do produtor (nada é gravado). Mesma conta de `grade_quiz_attempt`:
 * nota = acertos ÷ perguntas, arredondada; passa com nota ≥ mínima.
 */
export function gradeLocally(
  questions: { id: string; correct_index?: number }[],
  answers: Record<string, number>,
  passingScore: number,
): { score: number; passed: boolean; correct: Record<string, number> } {
  const total = questions.length;
  const right = questions.filter((q) => typeof q.correct_index === "number" && answers[q.id] === q.correct_index).length;
  const score = total === 0 ? 0 : Math.round((right / total) * 100);
  return { score, passed: score >= passingScore, correct: Object.fromEntries(questions.map((q) => [q.id, q.correct_index ?? -1])) };
}

/** Erro do servidor ao corrigir, em português e com o que fazer. */
export function quizErrorMessage(msg: string): string {
  if (/max attempts|attempt|tentativa|limit/i.test(msg)) return "Você já usou todas as tentativas deste questionário.";
  if (/access|permission|denied/i.test(msg)) return "Seu acesso a este curso não permite enviar o questionário. Atualize a página.";
  if (/no questions/i.test(msg)) return "O questionário ficou sem perguntas. Atualize a página.";
  if (/jwt|not authenticated/i.test(msg)) return "Sua sessão terminou. Entre de novo para enviar.";
  return "Suas respostas não foram enviadas. Confira a internet e tente de novo.";
}
