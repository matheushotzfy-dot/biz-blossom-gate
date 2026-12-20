-- "Aprovação manual": mudar uma chave por vez (revisão do admin, 2026-12-21; relatório admin-05, B13).
-- Como era: admin_set_manual_approval(_value jsonb) regrava o objeto inteiro a partir do que a tela tinha em mãos;
-- se outra sessão mudou outra chave no meio, a mudança dela era desfeita (e chave ausente voltava ao padrão).
-- Agora: NOVA admin_set_manual_approval_key(_key, _value, _reason), que trava a linha, muda só aquela chave, recusa
-- "nada a mudar" e audita `manual_approval_changed` com a chave, o antes e o depois. Senha recente, como a antiga.
-- Chaves: refunds, med, withdrawals, acquirer_auto_intake. (Hoje só acquirer_auto_intake é lida por alguém: ver
-- relatório admin-05 M2; as outras três só mudam o que a tela mostra.) A antiga continua funcionando.

CREATE OR REPLACE FUNCTION app_private.admin_set_manual_approval_key(_key text, _value boolean, _reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _k text := btrim(COALESCE(_key, ''));
  _defaults jsonb := '{"refunds": true, "med": true, "withdrawals": true, "acquirer_auto_intake": false}'::jsonb;
  _cur jsonb; _old boolean; _new jsonb;
  _r text := NULLIF(left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500), '');
BEGIN
  IF NOT (_defaults ? _k) THEN RAISE EXCEPTION 'regra desconhecida'; END IF;
  IF _value IS NULL THEN RAISE EXCEPTION 'diga se liga ou desliga'; END IF;
  INSERT INTO public.platform_settings(key, value, updated_by) VALUES ('manual_approval', _defaults, _admin)
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO _cur FROM public.platform_settings WHERE key = 'manual_approval' FOR UPDATE;
  _cur := _defaults || COALESCE(_cur, '{}'::jsonb);
  _old := COALESCE((_cur->>_k)::boolean, (_defaults->>_k)::boolean);
  IF _old = _value THEN RAISE EXCEPTION 'nada a mudar: a regra já está assim'; END IF;
  _new := jsonb_build_object(
    'refunds', COALESCE((_cur->>'refunds')::boolean, true),
    'med', COALESCE((_cur->>'med')::boolean, true),
    'withdrawals', COALESCE((_cur->>'withdrawals')::boolean, true),
    'acquirer_auto_intake', COALESCE((_cur->>'acquirer_auto_intake')::boolean, false)) || jsonb_build_object(_k, _value);
  UPDATE public.platform_settings SET value = _new, updated_by = _admin, updated_at = now() WHERE key = 'manual_approval';
  PERFORM app_private.admin_audit(_admin, 'manual_approval_changed', 'platform_settings', 'manual_approval',
    jsonb_build_object('key', _k, 'before', _old, 'after', _value, 'reason', _r, 'value', _new));
  RETURN _new;
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_set_manual_approval_key(text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_manual_approval_key(text, boolean, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_set_manual_approval_key(_key text, _value boolean, _reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_manual_approval_key(_key, _value, _reason); END $function$;
REVOKE ALL ON FUNCTION public.admin_set_manual_approval_key(text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_manual_approval_key(text, boolean, text) TO authenticated, service_role;
