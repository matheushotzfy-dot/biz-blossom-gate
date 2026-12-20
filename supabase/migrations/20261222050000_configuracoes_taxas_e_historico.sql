-- Configurações do admin: motivo na taxa da plataforma, histórico completo e contagem do limite por venda
-- (revisão do admin, 2026-12-22; relatório admin-12, bugs 5 e 15).
-- Como era (20261125240000_admin_settings.sql):
--   * admin_set_platform_fee(_id, _value) mudava a taxa da plataforma (a mudança mais sensível da tela) sem motivo,
--     embora o cabeçalho diga "cada mudança pede o motivo".
--   * "Últimas mudanças" (get_admin_settings.history) só listava seis ações: as trocas da taxa em reembolso, da taxa em
--     MED/chargeback e das condições do cripto nunca apareciam, e não dizia de qual seller era a mudança por seller.
--   * admin_set_max_ticket com `_scope = 'new'` devolvia `sellers_kept` = ROW_COUNT, que somava quem recebeu o limite
--     antigo e quem já tinha limite próprio (o ON CONFLICT só tocou a linha).
-- Agora:
--   * NOVA sobrecarga admin_set_platform_fee(_id, _value, _reason) (sem valores padrão): motivo de 5 a 1000 caracteres,
--     gravado na auditoria `platform_fee_update` (`details.reason`). A de dois parâmetros continua por enquanto e sai
--     na migration "depois das telas" 20261222900000.
--   * history inclui `refund_fee_policy_set`, `dispute_fee_policy_set` e `crypto_terms_set`, e cada linha ganha
--     `entity_id` e `seller_name` (quando a mudança é de um seller). Campos antigos iguais.
--   * admin_set_max_ticket devolve também `sellers_got_old_limit` (receberam o limite antigo como próprio) e
--     `sellers_had_own_limit` (já tinham limite próprio e ficaram como estavam); `sellers_kept` continua igual.

CREATE OR REPLACE FUNCTION app_private.admin_set_platform_fee(_id uuid, _value numeric, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 1000);
  _v numeric;
  f public.fees%ROWTYPE;
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF _id IS NULL OR _value IS NULL THEN RAISE EXCEPTION 'informe o valor da taxa'; END IF;
  _v := round(_value, 2);
  SELECT * INTO f FROM public.fees WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'taxa não encontrada'; END IF;
  IF f.value = _v THEN RAISE EXCEPTION 'a taxa já está com esse valor'; END IF;
  UPDATE public.fees SET value = _v WHERE id = _id;
  PERFORM app_private.admin_audit(_admin, 'platform_fee_update', 'fee', _id::text,
    jsonb_build_object('name', f.name, 'fee_type', f.fee_type, 'from', f.value, 'to', _v, 'reason', _r));
  RETURN jsonb_build_object('id', _id, 'name', f.name, 'value', _v);
END
$function$;
REVOKE ALL ON FUNCTION app_private.admin_set_platform_fee(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_platform_fee(uuid, numeric, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_set_platform_fee(_id uuid, _value numeric, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_platform_fee(_id, _value, _reason); END $function$;
REVOKE ALL ON FUNCTION public.admin_set_platform_fee(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_platform_fee(uuid, numeric, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once('app_private.get_admin_settings()'::regprocedure,
  $o$SELECT COALESCE(jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'created_at', h.created_at, 'admin_name', h.admin_name, 'details', h.details) ORDER BY h.created_at DESC), '[]'::jsonb)
    INTO _hist
    FROM (SELECT a.id, a.action, a.created_at, a.details,
                 COALESCE(NULLIF(btrim(COALESCE(p.full_name, '')), ''), p.email) AS admin_name
            FROM public.audit_logs a LEFT JOIN public.profiles p ON p.user_id = a.admin_user_id
           WHERE a.action IN ('platform_fee_update', 'custom_fees_reset', 'max_ticket_set', 'card_release_set', 'card_release_clear', 'email_verification_set')
           ORDER BY a.created_at DESC LIMIT 20) h;$o$,
  $n$SELECT COALESCE(jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'created_at', h.created_at, 'admin_name', h.admin_name, 'details', h.details,
             'entity_id', h.entity_id, 'seller_name', h.seller_name) ORDER BY h.created_at DESC), '[]'::jsonb)
    INTO _hist
    FROM (SELECT a.id, a.action, a.created_at, a.details, a.entity_id,
                 COALESCE(NULLIF(btrim(COALESCE(p.full_name, '')), ''), p.email) AS admin_name,
                 COALESCE(NULLIF(btrim(COALESCE(sp.full_name, '')), ''), sp.email) AS seller_name
            FROM public.audit_logs a LEFT JOIN public.profiles p ON p.user_id = a.admin_user_id
            LEFT JOIN public.profiles sp ON sp.user_id::text = a.entity_id /* historico com seller */
           WHERE a.action IN ('platform_fee_update', 'custom_fees_reset', 'max_ticket_set', 'card_release_set', 'card_release_clear', 'email_verification_set',
                              'refund_fee_policy_set', 'dispute_fee_policy_set', 'crypto_terms_set')
           ORDER BY a.created_at DESC LIMIT 20) h;$n$,
  '/* historico com seller */');

-- limite por venda: contagem separada
SELECT pg_temp.patch_once('app_private.admin_set_max_ticket(numeric,text,text)'::regprocedure,
  $o$  _kept integer := 0;
BEGIN$o$,
  $n$  _kept integer := 0;
  _had integer := 0; /* contagem separada */
BEGIN$n$,
  '/* contagem separada */');
SELECT pg_temp.patch_once('app_private.admin_set_max_ticket(numeric,text,text)'::regprocedure,
  $o$  IF _s = 'new' THEN
    IF _v = _current THEN RAISE EXCEPTION 'esse já é o limite atual'; END IF;$o$,
  $n$  IF _s = 'new' THEN
    IF _v = _current THEN RAISE EXCEPTION 'esse já é o limite atual'; END IF;
    SELECT count(*)::int INTO _had FROM public.custom_user_fees WHERE max_ticket IS NOT NULL;$n$,
  'SELECT count(*)::int INTO _had');
SELECT pg_temp.patch_once('app_private.admin_set_max_ticket(numeric,text,text)'::regprocedure,
  $o$RETURN jsonb_build_object('scope', _s, 'from', _current, 'to', _v, 'sellers_kept', _kept, 'overrides_cleared', _cleared);$o$,
  $n$RETURN jsonb_build_object('scope', _s, 'from', _current, 'to', _v, 'sellers_kept', _kept, 'overrides_cleared', _cleared,
    'sellers_got_old_limit', GREATEST(_kept - _had, 0), 'sellers_had_own_limit', CASE WHEN _s = 'new' THEN _had ELSE 0 END);$n$,
  'sellers_got_old_limit');
