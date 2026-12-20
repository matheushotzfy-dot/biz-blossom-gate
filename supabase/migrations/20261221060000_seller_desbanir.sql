-- Desfazer o banimento de um seller (revisão do admin, 2026-12-21; relatório admin-03, bug 8).
-- Como era: admin_ban_seller põe a conta em `blocked`, congela o saldo, tira do ar os produtos (inativos com o
-- motivo "Conta bloqueada pela equipe."), bloqueia os links de pagamento e trava o login por 100 anos. Não havia
-- volta: "Aprovar" (admin_approve_seller_with_manager) só mudava a situação e liberava o login; saldo, produtos e
-- links continuavam presos, e a tela dizia "Ela volta a operar".
-- Agora:
--   * admin_ban_seller (mesma assinatura e retorno) guarda na auditoria `ban_seller` o que estava antes: situação da
--     conta, se o saldo já estava congelado e quais produtos estavam no ar / em revisão.
--   * NOVA admin_unban_seller(_target, _reason, _keep_frozen DEFAULT false): senha recente, motivo >= 5, só para conta
--     `blocked`. Devolve a situação anterior (sem registro: `approved` se já foi aprovada, senão `pending`), o saldo
--     (descongela, a não ser que já estivesse congelado antes do banimento ou `_keep_frozen`), os produtos tirados do
--     ar pelo banimento (para a situação de antes; banimento antigo sem registro: inativo sem motivo, e o seller
--     reativa se o produto já tinha sido aprovado), os links bloqueados pelo banimento (só os que têm o motivo do
--     banimento) e o login. Audita `unban_seller` e avisa o seller.

CREATE OR REPLACE FUNCTION app_private.admin_ban_seller(_target uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _products integer; _links integer;
  _prev_status text; _was_frozen boolean;
  _p_active uuid[]; _p_review uuid[];
BEGIN
  PERFORM app_private.assert_recent_auth();
  IF _target IS NULL OR _target = _admin THEN RAISE EXCEPTION 'conta inválida'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _target AND role = 'admin') THEN
    RAISE EXCEPTION 'não é possível bloquear um administrador';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(_target::text));
  SELECT account_status, COALESCE(balance_frozen, false) INTO _prev_status, _was_frozen FROM public.profiles WHERE user_id = _target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
  SELECT COALESCE(array_agg(id) FILTER (WHERE status = 'active'), '{}'), COALESCE(array_agg(id) FILTER (WHERE status = 'pending_review'), '{}')
    INTO _p_active, _p_review
    FROM public.products WHERE user_id = _target AND deleted_at IS NULL AND status IN ('active', 'pending_review');

  UPDATE public.profiles SET account_status = 'blocked', balance_frozen = true WHERE user_id = _target;
  UPDATE public.products SET status = 'inactive', rejection_reason = 'Conta bloqueada pela equipe.'
   WHERE user_id = _target AND deleted_at IS NULL AND status IN ('active', 'pending_review');
  GET DIAGNOSTICS _products = ROW_COUNT;
  UPDATE public.payment_links
     SET admin_status = 'blocked', admin_block_reason = 'Conta bloqueada pela equipe.', admin_blocked_at = now(), admin_blocked_by = _admin
   WHERE user_id = _target AND admin_status IS DISTINCT FROM 'blocked';
  GET DIAGNOSTICS _links = ROW_COUNT;
  UPDATE auth.users SET banned_until = now() + interval '100 years' WHERE id = _target;
  PERFORM app_private.revoke_user_sessions(_target);
  INSERT INTO public.notifications (user_id, title, message, type, created_by)
  VALUES (_target, 'Conta bloqueada',
    'Sua conta foi bloqueada pela equipe. Os produtos e os links de pagamento saíram do ar e o saldo está congelado. Fale com o suporte.',
    'error', _admin);
  PERFORM app_private.admin_audit(_admin, 'ban_seller', 'profile', _target::text,
    jsonb_build_object('reason', _r, 'products', _products, 'payment_links', _links,
                       'previous_status', _prev_status, 'was_frozen', _was_frozen,
                       'products_active', to_jsonb(_p_active), 'products_review', to_jsonb(_p_review)));
  RETURN jsonb_build_object('products', _products, 'payment_links', _links);
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_unban_seller(_target uuid, _reason text, _keep_frozen boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _ban constant text := 'Conta bloqueada pela equipe.';
  _p public.profiles%ROWTYPE;
  _d jsonb;
  _status text; _frozen boolean;
  _n_active integer := 0; _n_review integer := 0; _n_other integer := 0; _n_links integer := 0;
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(COALESCE(_target, _admin)::text));
  SELECT * INTO _p FROM public.profiles WHERE user_id = _target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
  IF _p.account_status IS DISTINCT FROM 'blocked' THEN RAISE EXCEPTION 'esta conta não está bloqueada'; END IF;

  SELECT details INTO _d FROM public.audit_logs
   WHERE action = 'ban_seller' AND entity_type = 'profile' AND entity_id = _target::text
   ORDER BY created_at DESC LIMIT 1;

  _status := CASE WHEN _d->>'previous_status' IN ('approved', 'pending', 'pending_review', 'rejected') THEN _d->>'previous_status'
                  WHEN _p.approved_by IS NOT NULL THEN 'approved' ELSE 'pending' END;
  _frozen := COALESCE(_keep_frozen, false) OR COALESCE((_d->>'was_frozen')::boolean, false);

  UPDATE public.profiles SET account_status = _status, balance_frozen = _frozen, updated_at = now() WHERE user_id = _target;
  UPDATE auth.users SET banned_until = NULL WHERE id = _target AND banned_until IS NOT NULL;

  IF _d ? 'products_active' THEN
    UPDATE public.products SET status = 'active', rejection_reason = NULL
     WHERE user_id = _target AND deleted_at IS NULL AND status = 'inactive' AND rejection_reason = _ban
       AND id IN (SELECT (jsonb_array_elements_text(_d->'products_active'))::uuid);
    GET DIAGNOSTICS _n_active = ROW_COUNT;
    UPDATE public.products SET status = 'pending_review', rejection_reason = NULL
     WHERE user_id = _target AND deleted_at IS NULL AND status = 'inactive' AND rejection_reason = _ban
       AND id IN (SELECT (jsonb_array_elements_text(COALESCE(_d->'products_review', '[]'::jsonb)))::uuid);
    GET DIAGNOSTICS _n_review = ROW_COUNT;
  END IF;
  UPDATE public.products SET rejection_reason = NULL
   WHERE user_id = _target AND deleted_at IS NULL AND status = 'inactive' AND rejection_reason = _ban;
  GET DIAGNOSTICS _n_other = ROW_COUNT;

  UPDATE public.payment_links
     SET admin_status = 'clear', admin_block_reason = NULL, admin_blocked_at = NULL, admin_blocked_by = NULL
   WHERE user_id = _target AND admin_status = 'blocked' AND admin_block_reason = _ban;
  GET DIAGNOSTICS _n_links = ROW_COUNT;

  INSERT INTO public.notifications (user_id, title, message, type, created_by)
  VALUES (_target, 'Conta desbloqueada',
    CASE WHEN _frozen THEN 'Sua conta foi desbloqueada pela equipe. O saldo continua congelado em análise; fale com o suporte.'
         ELSE 'Sua conta foi desbloqueada pela equipe. Seus produtos e links de pagamento voltaram e o saldo está liberado.' END,
    'success', _admin);
  PERFORM app_private.admin_audit(_admin, 'unban_seller', 'profile', _target::text,
    jsonb_build_object('reason', _r, 'status', _status, 'balance_frozen', _frozen, 'products_active', _n_active,
                       'products_review', _n_review, 'products_inactive', _n_other, 'payment_links', _n_links,
                       'had_ban_record', _d IS NOT NULL AND _d ? 'previous_status'));
  RETURN jsonb_build_object('account_status', _status, 'balance_frozen', _frozen, 'products_active', _n_active,
                            'products_review', _n_review, 'products_inactive', _n_other, 'payment_links', _n_links);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_unban_seller(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_unban_seller(uuid, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_unban_seller(_target uuid, _reason text, _keep_frozen boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_unban_seller(_target, _reason, _keep_frozen); END $function$;
REVOKE ALL ON FUNCTION public.admin_unban_seller(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unban_seller(uuid, text, boolean) TO authenticated, service_role;
