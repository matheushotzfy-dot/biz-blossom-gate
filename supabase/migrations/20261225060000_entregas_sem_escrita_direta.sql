-- Entregas: o navegador não escreve mais em checkout_delivery_attempts (revisão do admin, 2026-12-25; rodada 6,
-- item 5). Conferido antes (grep em src/ e supabase/functions, 2026-12-25): nenhuma tela nem edge function grava
-- nessa tabela; a tela de Entregas lê por get_admin_checkout_deliveries_page e reprocessa por
-- admin_retry_checkout_delivery / admin_retry_checkout_deliveries (SECURITY DEFINER, com senha e auditoria).
-- Como era: a política "Admins retry checkout deliveries" (20261005144355:27-30) deixava uma sessão de admin
-- trocar status, erro e datas de qualquer entrega direto pela API (por exemplo marcar "entregue" sem acesso), sem
-- senha nem auditoria; e `authenticated` tinha privilégio de INSERT/UPDATE/DELETE na tabela (só a RLS barrava).
-- Agora: sai a política de UPDATE e saem INSERT/UPDATE/DELETE/TRUNCATE de `authenticated` e `anon`. A leitura do
-- admin ("Admins view checkout deliveries") continua. As funções do servidor (process_checkout_delivery, gatilhos
-- de curso e de e-mail confirmado, as de reprocessar) rodam como dono e não mudam.
DROP POLICY IF EXISTS "Admins retry checkout deliveries" ON public.checkout_delivery_attempts;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.checkout_delivery_attempts FROM anon, authenticated;
