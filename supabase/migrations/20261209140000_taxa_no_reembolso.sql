-- Taxa da plataforma no reembolso: o dono escolhe se devolve ou não (2026-12-09).
-- Como era: no reembolso o seller era debitado só do LÍQUIDO da venda e o comprador recebia o valor cheio, ou
-- seja, a taxa da plataforma sempre voltava (a diferença saía do caixa da plataforma). Os relatórios, porém,
-- continuavam somando essa taxa como receita. Agora:
--   * ligado (padrão, igual a antes): a taxa volta; o seller é debitado do líquido e a taxa devolvida fica
--     registrada em transactions.fee_refunded_amount, que os relatórios descontam;
--   * desligado: a plataforma fica com a taxa; o seller é debitado do líquido + a taxa da parte reembolsada.
-- Vale para reembolsos feitos depois da troca. Chargeback não muda (debita o líquido) e passa a marcar a taxa
-- como devolvida, porque é isso que acontece com o dinheiro.

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS fee_refunded_amount numeric NOT NULL DEFAULT 0;
ALTER TABLE public.refund_requests ADD COLUMN IF NOT EXISTS fee_returned numeric NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION app_private.refund_returns_fee()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT COALESCE((SELECT (value ->> 'enabled')::boolean FROM public.platform_settings WHERE key = 'refund_returns_platform_fee'), true) $$;
REVOKE ALL ON FUNCTION app_private.refund_returns_fee() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.refund_returns_fee() TO authenticated, service_role;

-- Antes do lançamento no extrato: decide, pela regra do momento, quanto da taxa volta neste reembolso.
CREATE OR REPLACE FUNCTION public.mark_fee_refunded()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _delta numeric := 0; _old_paid boolean := OLD.status IN ('approved','paid','completed');
BEGIN
  IF COALESCE(NEW.is_simulated, false) OR COALESCE(NEW.fee_amount, 0) <= 0 OR COALESCE(NEW.amount, 0) <= 0 THEN RETURN NEW; END IF;
  IF NEW.status IN ('chargeback','chargedback','charged_back') AND _old_paid THEN
    NEW.fee_refunded_amount := NEW.fee_amount; RETURN NEW;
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
DROP TRIGGER IF EXISTS trg_05_mark_fee_refunded ON public.transactions;
CREATE TRIGGER trg_05_mark_fee_refunded BEFORE UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.mark_fee_refunded();

-- As funções abaixo já existem e são longas: troca só o trecho necessário, uma vez (se já foi trocado, não faz nada).
CREATE OR REPLACE FUNCTION pg_temp.patch(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $$;

-- Extrato: o débito do seller é o líquido da parte reembolsada + a taxa dessa parte que NÃO voltou.
SELECT pg_temp.patch('public.ledger_on_transaction_change()'::regprocedure,
  '_net_refund := ROUND((_refund_delta/NULLIF(NEW.amount,0))*NEW.net_amount,2);',
  '_net_refund := ROUND((_refund_delta/NULLIF(NEW.amount,0))*NEW.net_amount,2) + GREATEST(ROUND((_refund_delta/NULLIF(NEW.amount,0))*COALESCE(NEW.fee_amount,0),2) - GREATEST(COALESCE(NEW.fee_refunded_amount,0)-COALESCE(OLD.fee_refunded_amount,0),0),0);',
  'fee_refunded_amount');

-- Reembolso feito pelo seller: a conferência de saldo usa o mesmo valor que será debitado.
SELECT pg_temp.patch('app_private.seller_refund_transaction(uuid,numeric,text)'::regprocedure,
  '_net := ROUND((_amt / _tx.amount) * COALESCE(_tx.net_amount,_tx.amount), 2);',
  '_net := ROUND((_amt / _tx.amount) * COALESCE(_tx.net_amount,_tx.amount), 2) + CASE WHEN app_private.refund_returns_fee() THEN 0 ELSE ROUND((_amt / _tx.amount) * COALESCE(_tx.fee_amount,0), 2) END;',
  'refund_returns_fee');

-- Pedido de reembolso guarda quanto de taxa voltou, para desfazer certo se o reembolso não for efetivado.
SELECT pg_temp.patch('app_private.enqueue_refund(uuid,numeric,text,uuid,text,text)'::regprocedure,
  '  UPDATE public.transactions SET metadata',
  '  IF app_private.refund_returns_fee() THEN
    UPDATE public.refund_requests r SET fee_returned = COALESCE((SELECT ROUND((_amount / NULLIF(t.amount,0)) * COALESCE(t.fee_amount,0), 2) FROM public.transactions t WHERE t.id = _tx), 0) WHERE r.id = _id;
  END IF;
  UPDATE public.transactions SET metadata',
  'fee_returned');

SELECT pg_temp.patch('app_private.admin_decide_refund(uuid,text,text,text)'::regprocedure,
  'SET refunded_amount = GREATEST(0, ROUND(COALESCE(refunded_amount,0) - _r.amount, 2)),',
  'SET refunded_amount = GREATEST(0, ROUND(COALESCE(refunded_amount,0) - _r.amount, 2)),
           fee_refunded_amount = GREATEST(0, ROUND(COALESCE(fee_refunded_amount,0) - COALESCE(_r.fee_returned,0), 2)),',
  'fee_refunded_amount');

-- Relatórios financeiros: taxa devolvida não é receita.
DO $do$
DECLARE _def text;
BEGIN
  _def := pg_get_functiondef('app_private.get_financial_metrics(timestamptz,timestamptz,uuid,uuid)'::regprocedure);
  IF position('fee_refunded_amount' in _def) = 0 THEN
    EXECUTE regexp_replace(_def, 'sum\(fee_amount\)(?! FILTER)', 'sum(fee_amount - COALESCE(fee_refunded_amount,0))', 'g');
  END IF;
  _def := pg_get_functiondef('app_private.get_financial_series(timestamptz,timestamptz,uuid,uuid)'::regprocedure);
  IF position('fee_refunded_amount' in _def) = 0 THEN
    EXECUTE replace(_def, 'sum(t.fee_amount)', 'sum(t.fee_amount - COALESCE(t.fee_refunded_amount,0))');
  END IF;
END $do$;

-- Leitura e troca da regra.
CREATE OR REPLACE FUNCTION app_private.get_refund_fee_policy()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _admin uuid := app_private.assert_admin(); _row public.platform_settings%ROWTYPE;
BEGIN
  SELECT * INTO _row FROM public.platform_settings WHERE key = 'refund_returns_platform_fee';
  RETURN jsonb_build_object('return_fee', app_private.refund_returns_fee(), 'updated_at', _row.updated_at,
    'updated_by', (SELECT COALESCE(NULLIF(p.full_name, ''), p.email) FROM public.profiles p WHERE p.user_id = _row.updated_by));
END $$;

CREATE OR REPLACE FUNCTION app_private.admin_set_refund_fee_policy(_return_fee boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _admin uuid := app_private.assert_admin(); _cur boolean := app_private.refund_returns_fee();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);
BEGIN
  PERFORM app_private.assert_recent_auth();
  IF _return_fee IS NULL THEN RAISE EXCEPTION 'escolha devolver ou não a taxa'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF _cur = _return_fee THEN RAISE EXCEPTION 'a regra já está assim'; END IF;
  INSERT INTO public.platform_settings (key, value, updated_at, updated_by)
  VALUES ('refund_returns_platform_fee', jsonb_build_object('enabled', _return_fee), now(), _admin)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = _admin;
  PERFORM app_private.admin_audit(_admin, 'refund_fee_policy_set', 'platform_settings', 'refund_returns_platform_fee',
    jsonb_build_object('reason', _r, 'return_fee', _return_fee, 'previous', _cur));
  RETURN jsonb_build_object('return_fee', _return_fee);
END $$;

CREATE OR REPLACE FUNCTION public.get_refund_fee_policy() RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_refund_fee_policy() $$;
CREATE OR REPLACE FUNCTION public.admin_set_refund_fee_policy(_return_fee boolean, _reason text) RETURNS jsonb LANGUAGE sql SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.admin_set_refund_fee_policy(_return_fee, _reason) $$;
-- O seller só fica sabendo se a taxa volta ou não (para o aviso no popup de reembolso).
CREATE OR REPLACE FUNCTION public.get_refund_fee_rule() RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT CASE WHEN auth.uid() IS NULL THEN NULL ELSE app_private.refund_returns_fee() END $$;

REVOKE ALL ON FUNCTION app_private.get_refund_fee_policy(), app_private.admin_set_refund_fee_policy(boolean, text),
  public.get_refund_fee_policy(), public.admin_set_refund_fee_policy(boolean, text), public.get_refund_fee_rule() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_refund_fee_policy(), app_private.admin_set_refund_fee_policy(boolean, text),
  public.get_refund_fee_policy(), public.admin_set_refund_fee_policy(boolean, text), public.get_refund_fee_rule() TO authenticated, service_role;
