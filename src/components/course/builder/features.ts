import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * Interruptor "Aula grátis". Desligado: nenhuma tela mostra aula grátis para quem não comprou, então o construtor
 * não oferece ligar (aula já marcada mostra um aviso com "Desmarcar"). Ligue quando a área do aluno tiver a vitrine.
 */
export const FREE_LESSON_CONTROL = false;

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
