-- Taxa da plataforma em MED e chargeback: o dono escolhe se devolve ou não (2026-12-09).
-- Como era: perdendo um MED ou chargeback, o seller perdia só o LÍQUIDO da venda (o valor que ficou congelado na
-- abertura) e a taxa da plataforma voltava junto com o dinheiro do comprador. Agora há uma chave própria:
--   * ligado (padrão, igual a antes): a taxa volta e fica registrada em transactions.fee_refunded_amount;
--   * desligado: a plataforma fica com a taxa e o seller é debitado também da taxa (valor inteiro da venda).
-- Disputa do tipo "reembolso" segue a chave do reembolso (refund_returns_platform_fee).

CREATE OR REPLACE FUNCTION app_private.dispute_returns_fee()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT COALESCE((SELECT (value ->> 'enabled')::boolean FROM public.platform_settings WHERE key = 'dispute_returns_platform_fee'), true) $$;
REVOKE ALL ON FUNCTION app_private.dispute_returns_fee() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.dispute_returns_fee() TO authenticated, service_role;

-- Venda paga que vira chargeback direto (sem disputa aberta): a taxa só é marcada como devolvida se a chave mandar.
CREATE OR REPLACE FUNCTION public.mark_fee_refunded()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _delta numeric := 0; _old_paid boolean := OLD.status IN ('approved','paid','completed');
BEGIN
  IF COALESCE(NEW.is_simulated, false) OR COALESCE(NEW.fee_amount, 0) <= 0 OR COALESCE(NEW.amount, 0) <= 0 THEN RETURN NEW; END IF;
  IF NEW.status IN ('chargeback','chargedback','charged_back') AND _old_paid THEN
    IF app_private.dispute_returns_fee() THEN NEW.fee_refunded_amount := NEW.fee_amount; END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'refunded' AND _old_paid THEN
    _delta := COALESCE(NULLIF(NEW.refunded_amount, 0), NEW.amount) - COALESCE(OLD.refunded_amount, 0);
  ELSIF NEW.status IN ('approved','paid','completed') AND COALESCE(NEW.refunded_amount, 0) > COALESCE(OLD.refunded_amount, 0) THEN
    _delta := NEW.refunded_amount - COALESCE(OLD.refunded_amount, 0);
  END IF;
  IF _delta > 0 AND app_private.refund_returns_fee() THEN
    NEW.fee_refunded_amount := LEAST(NEW.fee_amount, COALESCE(OLD.fee_refunded_amount, 0) + ROUND((_delta / NEW.amount) * NEW.fee_amount, 2));
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.patch(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $$;

-- Chargeback direto no extrato: líquido + a taxa que não voltou.
SELECT pg_temp.patch('public.ledger_on_transaction_change()'::regprocedure,
  '''chargeback'',NEW.net_amount,_current_balance-NEW.net_amount,',
  '''chargeback'',NEW.net_amount + GREATEST(COALESCE(NEW.fee_amount,0)-COALESCE(NEW.fee_refunded_amount,0),0),_current_balance-NEW.net_amount-GREATEST(COALESCE(NEW.fee_amount,0)-COALESCE(NEW.fee_refunded_amount,0),0),',
  'COALESCE(NEW.fee_amount,0)-COALESCE(NEW.fee_refunded_amount,0)');

-- Disputa perdida: o líquido já estava congelado desde a abertura. Aqui entra a taxa da parte em disputa:
-- devolvida (só registro, para os relatórios) ou debitada do seller.
SELECT pg_temp.patch('public.handle_dispute_balance()'::regprocedure,
  '      UPDATE public.transactions SET status = CASE WHEN NEW.type = ''refund'' THEN ''refunded'' ELSE ''chargeback'' END,',
  '      _hold := CASE WHEN COALESCE(_tx.is_simulated,false) OR COALESCE(_tx.amount,0) <= 0 THEN 0
                    ELSE ROUND(COALESCE(_tx.fee_amount,0) * (_tx.amount - COALESCE(_tx.refunded_amount,0)) / _tx.amount, 2) END;
      IF _hold > 0 THEN
        IF (CASE WHEN NEW.type = ''refund'' THEN app_private.refund_returns_fee() ELSE app_private.dispute_returns_fee() END) THEN
          UPDATE public.transactions SET fee_refunded_amount = LEAST(fee_amount, COALESCE(fee_refunded_amount,0) + _hold) WHERE id = NEW.transaction_id;
        ELSE
          _bal := public.calculate_ledger_balance(NEW.seller_user_id);
          INSERT INTO public.financial_ledger(user_id, transaction_id, entry_type, amount, balance_after, description, idempotency_key)
          VALUES (NEW.seller_user_id, NEW.transaction_id, CASE WHEN NEW.type = ''refund'' THEN ''refund'' ELSE ''chargeback'' END, _hold, _bal - _hold,
                  ''Taxa da venda não devolvida ('' || CASE WHEN NEW.type IN (''medpix'',''pre_med_pix'') THEN ''MED'' WHEN NEW.type = ''refund'' THEN ''reembolso'' ELSE ''chargeback'' END || '')'', ''dispute_fee_keep_'' || NEW.id)
          ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;
      END IF;
      UPDATE public.transactions SET status = CASE WHEN NEW.type = ''refund'' THEN ''refunded'' ELSE ''chargeback'' END,',
  'dispute_fee_keep_');

CREATE OR REPLACE FUNCTION app_private.get_refund_fee_policy()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _admin uuid := app_private.assert_admin(); _row public.platform_settings%ROWTYPE; _d public.platform_settings%ROWTYPE;
BEGIN
  SELECT * INTO _row FROM public.platform_settings WHERE key = 'refund_returns_platform_fee';
  SELECT * INTO _d FROM public.platform_settings WHERE key = 'dispute_returns_platform_fee';
  RETURN jsonb_build_object('return_fee', app_private.refund_returns_fee(), 'updated_at', _row.updated_at,
    'updated_by', (SELECT COALESCE(NULLIF(p.full_name, ''), p.email) FROM public.profiles p WHERE p.user_id = _row.updated_by),
    'dispute_return_fee', app_private.dispute_returns_fee(), 'dispute_updated_at', _d.updated_at,
    'dispute_updated_by', (SELECT COALESCE(NULLIF(p.full_name, ''), p.email) FROM public.profiles p WHERE p.user_id = _d.updated_by));
END $$;

CREATE OR REPLACE FUNCTION app_private.admin_set_dispute_fee_policy(_return_fee boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _admin uuid := app_private.assert_admin(); _cur boolean := app_private.dispute_returns_fee();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);
BEGIN
  PERFORM app_private.assert_recent_auth();
  IF _return_fee IS NULL THEN RAISE EXCEPTION 'escolha devolver ou não a taxa'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF _cur = _return_fee THEN RAISE EXCEPTION 'a regra já está assim'; END IF;
  INSERT INTO public.platform_settings (key, value, updated_at, updated_by)
  VALUES ('dispute_returns_platform_fee', jsonb_build_object('enabled', _return_fee), now(), _admin)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = _admin;
  PERFORM app_private.admin_audit(_admin, 'dispute_fee_policy_set', 'platform_settings', 'dispute_returns_platform_fee',
    jsonb_build_object('reason', _r, 'return_fee', _return_fee, 'previous', _cur));
  RETURN jsonb_build_object('return_fee', _return_fee);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_dispute_fee_policy(_return_fee boolean, _reason text) RETURNS jsonb LANGUAGE sql SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.admin_set_dispute_fee_policy(_return_fee, _reason) $$;
REVOKE ALL ON FUNCTION app_private.admin_set_dispute_fee_policy(boolean, text), public.admin_set_dispute_fee_policy(boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_dispute_fee_policy(boolean, text), public.admin_set_dispute_fee_policy(boolean, text) TO authenticated, service_role;
