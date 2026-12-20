import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Interruptor "Aula grátis" na seção Opções do editor de aula. Ligado desde 2026-12-20: a área do aluno tem a
 * vitrine (`get_course_showcase`, migration `20261219040000_membros_liberacao_programada.sql`, aplicada), em que uma
 * conta logada sem compra abre o link da área e assiste às aulas grátis; as outras aparecem trancadas, só com o nome.
 * O interruptor só aparece quando o banco confirma a mesma migration (`capabilities.drip`); sem ela, aula já
 * marcada mostra o aviso antigo com "Desmarcar".
 */
export const FREE_LESSON_CONTROL = true;

/**
 * O que a aula grátis faz hoje, dito sem enfeite. Banco: `lessons` libera aula `is_free` de área publicada para
 * qualquer conta logada e `get_course_showcase` monta a vitrine. Aula grátis não segue a liberação programada: a política
 * de `lessons` já a mostra na hora, e desde `20261227010000` ela também sai da agenda (`get_course_release_schedule`).
 */
export function freeHint(isFree: boolean, dripDays: number): string {
  if (!isFree) return "Desligada: só quem comprou assiste. Ligada, quem tem conta e abre o link da área assiste a esta aula sem comprar.";
  const base = "Quem tem conta e abre o link da área assiste a esta aula sem comprar, com a área publicada. As outras aulas aparecem trancadas, só com o nome. Materiais, questionário e dúvidas continuam só para quem comprou.";
  if (dripDays <= 0) return base;
  return `${base} Aula grátis não segue a liberação programada: abre na hora para todos, inclusive para quem comprou.`;
}

export interface MemberAreaCapabilities {
  /** `get_seller_course_students` existe: contagem de alunos por área. */
  students: boolean;
  /** `get_course_insights` existe: estatísticas por aula. */
  insights: boolean;
  /** `save_lesson_quiz` e companhia existem. */
  quiz: boolean;
  /** A política de leitura de `lessons` aplica `drip_days` (migration de liberação programada). */
  drip: boolean;
}

export const NO_CAPABILITIES: MemberAreaCapabilities = { students: false, insights: false, quiz: false, drip: false };

/** Pergunta ao banco o que já está aplicado. Sem a função (migration não aplicada), nada novo aparece. */
export async function fetchCapabilities(): Promise<MemberAreaCapabilities> {
  const { data, error } = await supabase.rpc("get_member_area_capabilities" as never);
  if (error || !data || typeof data !== "object") return NO_CAPABILITIES;
  const d = data as Partial<Record<keyof MemberAreaCapabilities, unknown>>;
  return { students: d.students === true, insights: d.insights === true, quiz: d.quiz === true, drip: d.drip === true };
}

export function useMemberAreaCapabilities() {
  const q = useQuery({ queryKey: ["member-area-capabilities"], queryFn: fetchCapabilities, staleTime: 10 * 60 * 1000, retry: false });
  return q.data ?? NO_CAPABILITIES;
}
