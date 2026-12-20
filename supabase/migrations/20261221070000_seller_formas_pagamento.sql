-- Formas de pagamento por seller com motivo, senha e auditoria (revisão do admin, 2026-12-21; relatório admin-03, bug 3).
-- Como era: a ficha do seller gravava profiles.pix_enabled / credit_card_enabled / boleto_enabled por UPDATE direto,
-- num clique. O gatilho propagate_seller_payment_method_blocks (20260929041721) desliga a forma em TODOS os produtos e
-- links do seller e grava `update_seller_payment_methods` sem motivo; religar só devolve a permissão (produtos e links
-- continuam desligados até o seller religar um por um). Sem senha recente.
-- Agora: NOVA admin_set_seller_payment_method(_user_id, _method pix|credit_card|boleto, _enabled, _reason): senha
-- recente, motivo >= 5, recusa "nada a mudar", audita `seller_payment_method_set` (com o motivo e quantos produtos e
-- links foram desligados) e avisa o seller. Devolve {method, enabled, products_off, links_off}. A auditoria antiga do
-- gatilho não sai em dobro quando a mudança vem por esta função. Religar continua não religando produtos e links (de
-- propósito: quem decide é o seller); a tela deve dizer isso.
-- A escrita direta em profiles pelo admin continua existindo (a política "Admins can update all profiles" serve a
-- outras telas); trocar a ficha para esta função é o que fecha o clique sem confirmação.

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;
SELECT pg_temp.patch_once('public.propagate_seller_payment_method_blocks()'::regprocedure,
  $o$IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role) THEN$o$,
  $n$IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role) AND COALESCE(current_setting('app.pm_audited', true), '') <> 'on' THEN$n$,
  'app.pm_audited');

CREATE OR REPLACE FUNCTION app_private.admin_set_seller_payment_method(_user_id uuid, _method text, _enabled boolean, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _m text := btrim(COALESCE(_method, ''));
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _p public.profiles%ROWTYPE;
  _old boolean; _prod integer := 0; _links integer := 0;
  _label text;
BEGIN
  IF _m NOT IN ('pix', 'credit_card', 'boleto') THEN RAISE EXCEPTION 'forma de pagamento inválida'; END IF;
  IF _enabled IS NULL THEN RAISE EXCEPTION 'diga se libera ou bloqueia'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT * INTO _p FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
  _old := CASE _m WHEN 'pix' THEN COALESCE(_p.pix_enabled, true) WHEN 'credit_card' THEN COALESCE(_p.credit_card_enabled, true) ELSE COALESCE(_p.boleto_enabled, false) END;
  IF _old = _enabled THEN RAISE EXCEPTION 'nada a mudar: a forma de pagamento já está assim'; END IF;
  _label := CASE _m WHEN 'pix' THEN 'Pix' WHEN 'credit_card' THEN 'Cartão' ELSE 'Boleto' END;

  IF NOT _enabled THEN
    SELECT count(*) INTO _prod FROM public.products WHERE user_id = _user_id AND deleted_at IS NULL
       AND CASE _m WHEN 'pix' THEN checkout_pix_enabled WHEN 'credit_card' THEN checkout_credit_card_enabled ELSE checkout_boleto_enabled END IS DISTINCT FROM false;
    SELECT count(*) INTO _links FROM public.payment_links WHERE user_id = _user_id
       AND CASE _m WHEN 'pix' THEN accept_pix WHEN 'credit_card' THEN accept_card ELSE accept_boleto END IS DISTINCT FROM false;
  END IF;

  PERFORM set_config('app.pm_audited', 'on', true);
  UPDATE public.profiles SET
    pix_enabled = CASE WHEN _m = 'pix' THEN _enabled ELSE pix_enabled END,
    credit_card_enabled = CASE WHEN _m = 'credit_card' THEN _enabled ELSE credit_card_enabled END,
    boleto_enabled = CASE WHEN _m = 'boleto' THEN _enabled ELSE boleto_enabled END,
    updated_at = now()
  WHERE user_id = _user_id;
  PERFORM set_config('app.pm_audited', 'off', true);

  INSERT INTO public.notifications (user_id, title, message, type, created_by)
  VALUES (_user_id,
    CASE WHEN _enabled THEN _label || ' liberado' ELSE _label || ' bloqueado' END,
    CASE WHEN _enabled THEN 'A equipe liberou ' || _label || ' na sua conta. Ligue de novo nos produtos e links em que quiser oferecer.'
         ELSE 'A equipe bloqueou ' || _label || ' na sua conta. Essa forma foi desligada nos seus produtos e links de pagamento.' END,
    CASE WHEN _enabled THEN 'success' ELSE 'warning' END, _admin);
  PERFORM app_private.admin_audit(_admin, 'seller_payment_method_set', 'profile', _user_id::text,
    jsonb_build_object('method', _m, 'before', _old, 'after', _enabled, 'reason', _r, 'products_off', _prod, 'links_off', _links));
  RETURN jsonb_build_object('method', _m, 'enabled', _enabled, 'products_off', _prod, 'links_off', _links);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_set_seller_payment_method(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_seller_payment_method(uuid, text, boolean, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_set_seller_payment_method(_user_id uuid, _method text, _enabled boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_seller_payment_method(_user_id, _method, _enabled, _reason); END $function$;
REVOKE ALL ON FUNCTION public.admin_set_seller_payment_method(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_seller_payment_method(uuid, text, boolean, text) TO authenticated, service_role;
