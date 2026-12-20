-- Disputas e anti-fraude só mudam pelas funções do servidor (revisão do admin, 2026-12-20;
-- relatórios admin-09 A2 e admin-08 bug 3).
-- Como era: a blindagem de 2026-12-09 (20261209020000) tirou a escrita direta das tabelas de dinheiro, mas ficaram
-- políticas `FOR ALL` do admin em:
--   * disputes ("Admins can manage disputes"): um INSERT/UPDATE direto disparava handle_dispute_balance e congelava,
--     liberava ou confirmava o débito do seller sem senha recente e sem auditoria; um DELETE de disputa aberta deixava
--     o valor congelado para sempre (não há gatilho de DELETE);
--   * global_blacklist, velocity_rules e fraud_logs: a senha exigida para tirar da blacklist ou mudar regra de
--     velocidade era contornável escrevendo direto, e a trilha de bloqueios podia ser apagada.
-- Agora essas quatro tabelas ficam só de leitura para quem está logado (as políticas de leitura não mudam). Quem
-- escreve: admin_open_dispute / admin_set_dispute_review / admin_resolve_dispute / seller_respond_dispute,
-- admin_blacklist_add / admin_blacklist_remove, admin_update_velocity_rule e screen_checkout_attempt (todas SECURITY
-- DEFINER, com senha e auditoria onde mexem em dinheiro ou em bloqueio), além da chave de serviço das edge functions.
-- ATENÇÃO para a tela: a ficha do seller (AdminSellersTab, seção Clientes, "Bloquear e-mail/CPF") ainda faz
-- `global_blacklist.upsert` direto; depois desta migration isso falha com erro de permissão e precisa chamar
-- `admin_blacklist_add(_type, _value, _reason)` (pede senha recente).

DROP POLICY IF EXISTS "Admins can manage disputes" ON public.disputes;
DROP POLICY IF EXISTS "Admins can manage blacklist" ON public.global_blacklist;
DROP POLICY IF EXISTS "Admins manage blacklist" ON public.global_blacklist;
DROP POLICY IF EXISTS "Admins can manage velocity rules" ON public.velocity_rules;
DROP POLICY IF EXISTS "Admins manage velocity rules" ON public.velocity_rules;
DROP POLICY IF EXISTS "Admins can manage fraud logs" ON public.fraud_logs;

-- Leitura do admin continua (algumas já existiam com outro nome; estas garantem que nada some).
DROP POLICY IF EXISTS "Admins read blacklist" ON public.global_blacklist;
CREATE POLICY "Admins read blacklist" ON public.global_blacklist FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins read velocity rules" ON public.velocity_rules;
CREATE POLICY "Admins read velocity rules" ON public.velocity_rules FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins read fraud logs" ON public.fraud_logs;
CREATE POLICY "Admins read fraud logs" ON public.fraud_logs FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::app_role));
-- disputes: "Only admins can read disputes", "Sellers can view their own disputes" e
-- "Assigned staff view scoped disputes" continuam como estão.

-- Segunda barreira: sem privilégio de escrita de tabela para o cliente.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.disputes FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.global_blacklist FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.velocity_rules FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.fraud_logs FROM anon, authenticated;
