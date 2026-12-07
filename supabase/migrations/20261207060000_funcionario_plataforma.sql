-- Painel da equipe: o funcionário não tinha como trabalhar.
-- Tudo no painel só enxergava a carteira (manager_seller_assignments), e o vínculo só aceita gerente
-- (assign_staff_seller exige o papel manager). Resultado: funcionário entrava e via zero sellers, zero vendas,
-- nenhuma verificação para analisar, mesmo com todas as permissões marcadas.
--
-- Regra agora:
--   gerente     = só os sellers da carteira dele, desde o vínculo (como já era);
--   funcionário = todos os sellers da plataforma, e cada coisa só com a permissão que o dono marcou.
-- Conta de equipe (admin, funcionário, gerente, sócio) nunca conta como seller. Conta congelada não alcança ninguém.
-- As políticas de leitura direta das tabelas (transactions, withdrawals, disputes, custom_user_fees) continuam
-- valendo só para a carteira do gerente: o funcionário lê pelas RPCs, que devolvem só as colunas do painel.

CREATE OR REPLACE FUNCTION app_private.staff_reach(_staff uuid)
RETURNS TABLE (seller_user_id uuid, started_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'app_private'
AS $$
  SELECT a.seller_user_id, a.started_at
    FROM public.manager_seller_assignments a
   WHERE app_private.staff_panel_role(_staff) = 'manager'
     AND a.manager_user_id = _staff AND a.ended_at IS NULL AND a.started_at <= now()
  UNION ALL
  SELECT p.user_id, p.created_at
    FROM public.profiles p
   WHERE app_private.staff_panel_role(_staff) = 'employee'
     AND p.user_id <> _staff
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role::text IN ('admin', 'employee', 'manager', 'partner'))
$$;

CREATE OR REPLACE FUNCTION app_private.staff_seller_since(_staff uuid, _seller uuid)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'app_private'
AS $$
  SELECT CASE app_private.staff_panel_role(_staff)
    WHEN 'manager' THEN app_private.assignment_started_at(_staff, _seller)
    WHEN 'employee' THEN (
      SELECT p.created_at FROM public.profiles p
       WHERE p.user_id = _seller AND p.user_id <> _staff
         AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role::text IN ('admin', 'employee', 'manager', 'partner')))
  END
$$;

CREATE OR REPLACE FUNCTION app_private.staff_reaches_seller(_staff uuid, _seller uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.staff_seller_since(_staff, _seller) IS NOT NULL $$;

REVOKE ALL ON FUNCTION app_private.staff_reach(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.staff_seller_since(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.staff_reaches_seller(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.staff_reaches_seller(uuid, uuid) TO authenticated; -- usada na política de seller_notes

-- Troca o alcance nas funções que já existem, sem reescrever o resto. Se o trecho esperado não estiver lá, para.
DO $do$
DECLARE
  _r record; _def text; _new text;
BEGIN
  FOR _r IN
    SELECT p.oid, n.nspname || '.' || p.proname AS name
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE (n.nspname = 'app_private' AND p.proname IN ('can_review_kyc', 'staff_review_kyc', 'set_staff_seller_fees', 'set_seller_withdrawal_block', 'get_staff_seller_detail', 'get_staff_portfolio_dashboard', 'get_staff_portfolio_transactions'))
        OR (n.nspname = 'public' AND p.proname = 'enforce_manager_fee_limits')
  LOOP
    _def := pg_get_functiondef(_r.oid);
    _new := replace(_def, 'app_private.has_active_seller_assignment(', 'app_private.staff_reaches_seller(');
    _new := replace(_new, 'app_private.assignment_started_at(', 'app_private.staff_seller_since(');
    _new := regexp_replace(_new,
      'FROM public\.manager_seller_assignments a\s+JOIN public\.profiles p ON p\.user_id = a\.seller_user_id\s+WHERE a\.manager_user_id = _uid AND a\.ended_at IS NULL AND a\.started_at <= now\(\)',
      'FROM app_private.staff_reach(_uid) a JOIN public.profiles p ON p.user_id = a.seller_user_id');
    _new := regexp_replace(_new,
      'FROM public\.manager_seller_assignments a\s+JOIN public\.transactions t ON t\.user_id = a\.seller_user_id\s+JOIN public\.profiles p ON p\.user_id = t\.user_id\s+WHERE a\.manager_user_id = _uid AND a\.ended_at IS NULL AND a\.started_at <= now\(\)\s+AND t\.created_at',
      'FROM app_private.staff_reach(_uid) a JOIN public.transactions t ON t.user_id = a.seller_user_id JOIN public.profiles p ON p.user_id = t.user_id WHERE t.created_at');
    IF _new = _def THEN
      IF _def LIKE '%staff_reach%' OR _def LIKE '%staff_seller_since%' THEN CONTINUE; END IF; -- já aplicado
      RAISE EXCEPTION 'trecho de alcance não encontrado em %', _r.name;
    END IF;
    IF _new LIKE '%manager_seller_assignments%' THEN RAISE EXCEPTION 'sobrou leitura direta da carteira em %', _r.name; END IF;
    EXECUTE _new;
  END LOOP;
END
$do$;

-- Observações: o funcionário com a permissão escreve sobre qualquer seller; o gerente, só da carteira.
DROP POLICY IF EXISTS "Assigned staff add scoped seller notes" ON public.seller_notes;
CREATE POLICY "Assigned staff add scoped seller notes" ON public.seller_notes FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission(auth.uid(), 'sellers.edit') AND author_user_id = auth.uid() AND app_private.staff_reaches_seller(auth.uid(), seller_user_id));
