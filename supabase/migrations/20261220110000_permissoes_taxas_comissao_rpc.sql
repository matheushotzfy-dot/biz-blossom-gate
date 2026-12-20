-- Funções com senha e auditoria para o que o admin ainda grava direto na tabela (revisão do admin, 2026-12-20;
-- relatórios admin-03 bug 10, admin-06 B12 e admin-07 bugs 5 e 12). FASE 1: só cria as funções e endurece a
-- validação; nenhuma política sai aqui, então as telas de hoje continuam funcionando. Depois que as telas usarem
-- estas funções, aplique 20261220120000 (fase 2), que tira a escrita direta.
-- Como era:
--   * financial_role_permissions: liberar "pedir ajuste de saldo" ou "colocar disputa em análise" para um cargo era
--     um upsert direto; a senha era só da tela, `updated_by` vinha do navegador e nada ia para a auditoria;
--   * custom_user_fees (taxas individuais do seller): upsert direto, sem motivo nem senha; o gatilho
--     validate_custom_fees não conferia as taxas de boleto nem o limite por venda (aceitava R$ 0, que trava a conta);
--   * staff_commission_config e staff_commission_overrides (comissão do gerente): escrita direta de 0 a 100%, sem
--     senha e sem auditoria, enquanto a aba Gerentes limita a 50%; um valor acima de 50 salvo pela aba Comissões
--     fazia toda mudança posterior do gerente falhar com "Invalid limits"; override para seller fora da carteira.
-- Agora (todas só admin, senha recente no `public`, motivo >= 5, admin_audit):
--   * admin_set_financial_permission(_role, _permission, _allowed, _reason)       -> `financial_permission_set`
--   * admin_set_custom_fees(_user_id, _fees jsonb, _reason)                       -> `custom_fees_set`
--       _fees aceita as colunas transaction_percentage, transaction_fixed, withdrawal_fee, pix_percentage, pix_fixed,
--       card_percentage, card_fixed, boleto_percentage, boleto_fixed, max_ticket (ausente = não muda; null = limpa).
--   * admin_set_commission_pct(_staff, _pct, _reason)  (0 a 50, só gerente)       -> `commission_pct_set`
--   * admin_set_commission_override(_staff, _seller, _pct, _reason) (0 a 50, seller na carteira ativa do gerente)
--                                                                                 -> `commission_override_set`
--   * admin_remove_commission_override(_id, _reason)                              -> `commission_override_remove`
--   * validate_custom_fees passa a conferir boleto (0 a 50% e R$ 0 a 100) e limite por venda (> 0 e até R$ 1.000.000).

CREATE OR REPLACE FUNCTION public.validate_custom_fees()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.transaction_percentage IS NOT NULL AND (NEW.transaction_percentage < 0 OR NEW.transaction_percentage > 50) THEN
    RAISE EXCEPTION 'Taxa percentual deve ser entre 0%% e 50%%';
  END IF;
  IF NEW.transaction_fixed IS NOT NULL AND (NEW.transaction_fixed < 0 OR NEW.transaction_fixed > 100) THEN
    RAISE EXCEPTION 'Taxa fixa deve ser entre R$ 0 e R$ 100';
  END IF;
  IF NEW.withdrawal_fee IS NOT NULL AND (NEW.withdrawal_fee < 0 OR NEW.withdrawal_fee > 500) THEN
    RAISE EXCEPTION 'Taxa de saque deve ser entre R$ 0 e R$ 500';
  END IF;
  IF NEW.pix_percentage IS NOT NULL AND (NEW.pix_percentage < 0 OR NEW.pix_percentage > 50) THEN
    RAISE EXCEPTION 'Taxa percentual PIX deve ser entre 0%% e 50%%';
  END IF;
  IF NEW.card_percentage IS NOT NULL AND (NEW.card_percentage < 0 OR NEW.card_percentage > 50) THEN
    RAISE EXCEPTION 'Taxa percentual Cartão deve ser entre 0%% e 50%%';
  END IF;
  IF NEW.boleto_percentage IS NOT NULL AND (NEW.boleto_percentage < 0 OR NEW.boleto_percentage > 50) THEN
    RAISE EXCEPTION 'Taxa percentual Boleto deve ser entre 0%% e 50%%';
  END IF;
  IF NEW.pix_fixed IS NOT NULL AND (NEW.pix_fixed < 0 OR NEW.pix_fixed > 100) THEN
    RAISE EXCEPTION 'Taxa fixa PIX deve ser entre R$ 0 e R$ 100';
  END IF;
  IF NEW.card_fixed IS NOT NULL AND (NEW.card_fixed < 0 OR NEW.card_fixed > 100) THEN
    RAISE EXCEPTION 'Taxa fixa Cartão deve ser entre R$ 0 e R$ 100';
  END IF;
  IF NEW.boleto_fixed IS NOT NULL AND (NEW.boleto_fixed < 0 OR NEW.boleto_fixed > 100) THEN
    RAISE EXCEPTION 'Taxa fixa Boleto deve ser entre R$ 0 e R$ 100';
  END IF;
  IF NEW.max_ticket IS NOT NULL AND (NEW.max_ticket <= 0 OR NEW.max_ticket > 1000000) THEN
    RAISE EXCEPTION 'Limite por venda deve ser maior que R$ 0 e até R$ 1.000.000';
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------- permissões financeiras por cargo
CREATE OR REPLACE FUNCTION app_private.admin_set_financial_permission(_role text, _permission text, _allowed boolean, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _old boolean;
BEGIN
  IF _role NOT IN ('manager', 'employee', 'partner') THEN RAISE EXCEPTION 'cargo inválido'; END IF;
  IF _permission NOT IN ('balance_adjust_request', 'dispute_review', 'metrics_view', 'request_actions') THEN RAISE EXCEPTION 'permissão inválida'; END IF;
  IF _allowed IS NULL THEN RAISE EXCEPTION 'diga se libera ou retira'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT allowed INTO _old FROM public.financial_role_permissions WHERE role = _role::public.app_role AND permission = _permission FOR UPDATE;
  IF COALESCE(_old, false) = _allowed THEN RAISE EXCEPTION 'nada a mudar: a permissão já está assim'; END IF;
  INSERT INTO public.financial_role_permissions(role, permission, allowed, updated_at, updated_by)
  VALUES (_role::public.app_role, _permission, _allowed, now(), _admin)
  ON CONFLICT (role, permission) DO UPDATE SET allowed = EXCLUDED.allowed, updated_at = now(), updated_by = _admin;
  PERFORM app_private.admin_audit(_admin, 'financial_permission_set', 'financial_role_permission', _role || ':' || _permission,
    jsonb_build_object('role', _role, 'permission', _permission, 'allowed', _allowed, 'before', _old, 'reason', _r));
  RETURN jsonb_build_object('role', _role, 'permission', _permission, 'allowed', _allowed);
END $function$;

-- ---------------------------------------------------------------- taxas individuais do seller
CREATE OR REPLACE FUNCTION app_private.admin_set_custom_fees(_user_id uuid, _fees jsonb, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _allowed text[] := ARRAY['transaction_percentage','transaction_fixed','withdrawal_fee','pix_percentage','pix_fixed',
                           'card_percentage','card_fixed','boleto_percentage','boleto_fixed','max_ticket'];
  _bad text;
  _before jsonb;
  _row public.custom_user_fees%ROWTYPE;
BEGIN
  IF _user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = _user_id) THEN RAISE EXCEPTION 'conta não encontrada'; END IF;
  IF jsonb_typeof(COALESCE(_fees, 'null'::jsonb)) <> 'object' OR _fees = '{}'::jsonb THEN RAISE EXCEPTION 'informe as taxas'; END IF;
  SELECT k INTO _bad FROM jsonb_object_keys(_fees) k WHERE k <> ALL (_allowed) LIMIT 1;
  IF _bad IS NOT NULL THEN RAISE EXCEPTION 'campo de taxa desconhecido: %', _bad; END IF;
  SELECT k INTO _bad FROM jsonb_each(_fees) e(k, v) WHERE jsonb_typeof(v) NOT IN ('number', 'null') LIMIT 1;
  IF _bad IS NOT NULL THEN RAISE EXCEPTION 'valor inválido em %', _bad; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;

  SELECT to_jsonb(c) INTO _before FROM public.custom_user_fees c WHERE user_id = _user_id FOR UPDATE;
  IF _before IS NULL THEN
    INSERT INTO public.custom_user_fees(user_id, admin_user_id) VALUES (_user_id, _admin);
  END IF;
  UPDATE public.custom_user_fees c SET
    transaction_percentage = CASE WHEN _fees ? 'transaction_percentage' THEN (_fees->>'transaction_percentage')::numeric ELSE c.transaction_percentage END,
    transaction_fixed      = CASE WHEN _fees ? 'transaction_fixed'      THEN (_fees->>'transaction_fixed')::numeric      ELSE c.transaction_fixed END,
    withdrawal_fee         = CASE WHEN _fees ? 'withdrawal_fee'         THEN (_fees->>'withdrawal_fee')::numeric         ELSE c.withdrawal_fee END,
    pix_percentage         = CASE WHEN _fees ? 'pix_percentage'         THEN (_fees->>'pix_percentage')::numeric         ELSE c.pix_percentage END,
    pix_fixed              = CASE WHEN _fees ? 'pix_fixed'              THEN (_fees->>'pix_fixed')::numeric              ELSE c.pix_fixed END,
    card_percentage        = CASE WHEN _fees ? 'card_percentage'        THEN (_fees->>'card_percentage')::numeric        ELSE c.card_percentage END,
    card_fixed             = CASE WHEN _fees ? 'card_fixed'             THEN (_fees->>'card_fixed')::numeric             ELSE c.card_fixed END,
    boleto_percentage      = CASE WHEN _fees ? 'boleto_percentage'      THEN (_fees->>'boleto_percentage')::numeric      ELSE c.boleto_percentage END,
    boleto_fixed           = CASE WHEN _fees ? 'boleto_fixed'           THEN (_fees->>'boleto_fixed')::numeric           ELSE c.boleto_fixed END,
    max_ticket             = CASE WHEN _fees ? 'max_ticket'             THEN (_fees->>'max_ticket')::numeric             ELSE c.max_ticket END,
    admin_user_id = _admin,
    updated_at = now()
  WHERE c.user_id = _user_id
  RETURNING * INTO _row;

  PERFORM app_private.admin_audit(_admin, 'custom_fees_set', 'profile', _user_id::text,
    jsonb_build_object('before', _before - ARRAY['id','created_at','updated_at','admin_user_id','user_id'],
                       'after', to_jsonb(_row) - ARRAY['id','created_at','updated_at','admin_user_id','user_id'], 'reason', _r));
  RETURN to_jsonb(_row);
END $function$;

-- ---------------------------------------------------------------- comissão do gerente
CREATE OR REPLACE FUNCTION app_private.admin_set_commission_pct(_staff uuid, _pct numeric, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _old numeric;
BEGIN
  IF NOT public.has_role(_staff, 'manager'::app_role) THEN RAISE EXCEPTION 'só gerente tem comissão'; END IF;
  IF _pct IS NULL OR _pct < 0 OR _pct > 50 THEN RAISE EXCEPTION 'a comissão deve ficar entre 0%% e 50%%'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT base_pct INTO _old FROM public.staff_commission_config WHERE user_id = _staff FOR UPDATE;
  IF _old IS NOT DISTINCT FROM round(_pct, 2) THEN RAISE EXCEPTION 'nada a mudar: a comissão já é essa'; END IF;
  INSERT INTO public.staff_commission_config(user_id, base_pct, updated_at) VALUES (_staff, round(_pct, 2), now())
  ON CONFLICT (user_id) DO UPDATE SET base_pct = EXCLUDED.base_pct, updated_at = now();
  PERFORM app_private.admin_audit(_admin, 'commission_pct_set', 'staff', _staff::text,
    jsonb_build_object('before', _old, 'after', round(_pct, 2), 'reason', _r));
  RETURN jsonb_build_object('user_id', _staff, 'base_pct', round(_pct, 2));
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_set_commission_override(_staff uuid, _seller uuid, _pct numeric, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _id uuid; _old numeric;
BEGIN
  IF NOT public.has_role(_staff, 'manager'::app_role) THEN RAISE EXCEPTION 'só gerente tem comissão'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.manager_seller_assignments
                  WHERE manager_user_id = _staff AND seller_user_id = _seller AND ended_at IS NULL) THEN
    RAISE EXCEPTION 'este seller não está na carteira deste gerente';
  END IF;
  IF _pct IS NULL OR _pct < 0 OR _pct > 50 THEN RAISE EXCEPTION 'a comissão deve ficar entre 0%% e 50%%'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT pct INTO _old FROM public.staff_commission_overrides WHERE staff_user_id = _staff AND seller_user_id = _seller FOR UPDATE;
  INSERT INTO public.staff_commission_overrides(staff_user_id, seller_user_id, pct) VALUES (_staff, _seller, round(_pct, 2))
  ON CONFLICT (staff_user_id, seller_user_id) DO UPDATE SET pct = EXCLUDED.pct
  RETURNING id INTO _id;
  PERFORM app_private.admin_audit(_admin, 'commission_override_set', 'staff', _staff::text,
    jsonb_build_object('seller', _seller, 'before', _old, 'after', round(_pct, 2), 'override_id', _id, 'reason', _r));
  RETURN jsonb_build_object('id', _id, 'staff_user_id', _staff, 'seller_user_id', _seller, 'pct', round(_pct, 2));
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_remove_commission_override(_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _o public.staff_commission_overrides%ROWTYPE;
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  DELETE FROM public.staff_commission_overrides WHERE id = _id RETURNING * INTO _o;
  IF _o.id IS NULL THEN RAISE EXCEPTION 'comissão específica não encontrada'; END IF;
  PERFORM app_private.admin_audit(_admin, 'commission_override_remove', 'staff', _o.staff_user_id::text,
    jsonb_build_object('seller', _o.seller_user_id, 'pct', _o.pct, 'reason', _r));
  RETURN jsonb_build_object('id', _id, 'removed', true);
END $function$;

-- ---------------------------------------------------------------- permissões e casca pública (INVOKER, senha recente)
DO $g$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_set_financial_permission(text, text, boolean, text)',
    'admin_set_custom_fees(uuid, jsonb, text)',
    'admin_set_commission_pct(uuid, numeric, text)',
    'admin_set_commission_override(uuid, uuid, numeric, text)',
    'admin_remove_commission_override(uuid, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION app_private.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION app_private.%s TO authenticated, service_role', f);
  END LOOP;
END $g$;

CREATE OR REPLACE FUNCTION public.admin_set_financial_permission(_role text, _permission text, _allowed boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_financial_permission(_role, _permission, _allowed, _reason); END $function$;
CREATE OR REPLACE FUNCTION public.admin_set_custom_fees(_user_id uuid, _fees jsonb, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_custom_fees(_user_id, _fees, _reason); END $function$;
CREATE OR REPLACE FUNCTION public.admin_set_commission_pct(_staff uuid, _pct numeric, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_commission_pct(_staff, _pct, _reason); END $function$;
CREATE OR REPLACE FUNCTION public.admin_set_commission_override(_staff uuid, _seller uuid, _pct numeric, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_commission_override(_staff, _seller, _pct, _reason); END $function$;
CREATE OR REPLACE FUNCTION public.admin_remove_commission_override(_id uuid, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_remove_commission_override(_id, _reason); END $function$;

DO $g$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_set_financial_permission(text, text, boolean, text)',
    'admin_set_custom_fees(uuid, jsonb, text)',
    'admin_set_commission_pct(uuid, numeric, text)',
    'admin_set_commission_override(uuid, uuid, numeric, text)',
    'admin_remove_commission_override(uuid, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $g$;
