-- Metas de faturamento: só o admin lê `revenue_goals` (revisão 15 do admin, B10; rodada 7 do banco, 2026-12-26).
-- Como era: a política "auth_reads_active_goals" (20260718024944:94-102) deixava QUALQUER conta logada ler pela API o
-- título, o valor, o prêmio e a descrição de toda meta ativa; a migration de Metas (20261125300000) só tirou a escrita.
-- A tela do admin diz "Só a equipe vê por enquanto".
-- Conferido antes (2026-12-26, grep em src/ e supabase/functions): nenhuma tela nem edge function do seller lê
-- `revenue_goals` direto; o admin lê só por get_admin_goals/get_admin_goal_detail (SECURITY DEFINER), e
-- get_my_goal_progress (SECURITY DEFINER, devolve só a soma das vendas da própria conta) não muda.
-- Agora: leitura direta só para admin. `revenue_goal_achievements` não muda (o seller continua lendo a própria linha).
-- Quando existir a tela de metas do seller, ela deve ler por uma função que devolva só as metas no ar.

DROP POLICY IF EXISTS "auth_reads_active_goals" ON public.revenue_goals;
DROP POLICY IF EXISTS "admin_reads_goals" ON public.revenue_goals;
CREATE POLICY "admin_reads_goals" ON public.revenue_goals
  FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::app_role));
