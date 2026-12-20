-- Reembolso repetido depois de "Não efetivada" volta a debitar o seller (revisão do admin, 2026-12-20;
-- relatório admin-05, A1).
-- Como era: o débito do reembolso entra no extrato com a chave `tx_refund_<venda>_<total reembolsado>` e
-- `ON CONFLICT DO NOTHING`. "Não efetivada" (admin_decide_refund 'reverted') devolve o saldo com outro lançamento
-- (`refund_revert:<pedido>`) e zera o refunded_amount, mas a chave antiga continua no extrato. Reembolsar a mesma
-- venda de novo pelo mesmo total repetia a chave: o débito era ignorado em silêncio e enqueue_refund, sem achar o
-- débito, CALCULAVA o valor e mostrava "Descontado do seller R$ X". Confirmar pagava o comprador sem ter tirado do
-- seller; marcar "Não efetivada" de novo dava ao seller um crédito do nada.
-- Agora:
--   * a chave ganha o número do ciclo: cada "Não efetivada" daquela venda abre um ciclo novo
--     (`app_private.refund_cycle_suffix`: '' no primeiro ciclo, `_c1`, `_c2`... depois). Lançamentos antigos não
--     mudam e a proteção contra lançamento em dobro dentro do mesmo ciclo continua;
--   * enqueue_refund falha (e desfaz o reembolso inteiro) quando o débito esperado não entrou no extrato nesta
--     transação, em vez de inventar o número.

CREATE OR REPLACE FUNCTION app_private.refund_cycle_suffix(_tx uuid)
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN n = 0 THEN '' ELSE '_c' || n END
    FROM (SELECT count(*)::int AS n FROM public.financial_ledger
           WHERE transaction_id = _tx AND idempotency_key LIKE 'refund_revert:%') x
$function$;
REVOKE ALL ON FUNCTION app_private.refund_cycle_suffix(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.refund_cycle_suffix(uuid) TO service_role;

-- Troca só as duas linhas da chave em ledger_on_transaction_change (o resto da função fica como está em produção).
CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once('public.ledger_on_transaction_change()'::regprocedure,
  $o$_idem_key := 'tx_refund_'||NEW.id||'_'||to_char(_refund_total,'FM999999999990.00');$o$,
  $n$_idem_key := 'tx_refund_'||NEW.id||'_'||to_char(_refund_total,'FM999999999990.00')||app_private.refund_cycle_suffix(NEW.id);$n$,
  $m$to_char(_refund_total,'FM999999999990.00')||app_private.refund_cycle_suffix$m$);
SELECT pg_temp.patch_once('public.ledger_on_transaction_change()'::regprocedure,
  $o$_idem_key := 'tx_refund_'||NEW.id||'_'||to_char(NEW.refunded_amount,'FM999999999990.00');$o$,
  $n$_idem_key := 'tx_refund_'||NEW.id||'_'||to_char(NEW.refunded_amount,'FM999999999990.00')||app_private.refund_cycle_suffix(NEW.id);$n$,
  $m$to_char(NEW.refunded_amount,'FM999999999990.00')||app_private.refund_cycle_suffix$m$);

CREATE OR REPLACE FUNCTION app_private.enqueue_refund(_tx uuid, _amount numeric, _reason text, _by uuid, _role text, _status_before text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _seller uuid; _debited numeric; _expected numeric; _id uuid;
BEGIN
  SELECT user_id INTO _seller FROM public.transactions WHERE id = _tx;
  -- o débito lançado agora (mesma transação do banco) pelo gatilho ledger_on_transaction_change
  SELECT COALESCE(SUM(amount),0) INTO _debited FROM public.financial_ledger
   WHERE transaction_id = _tx AND entry_type = 'refund' AND created_at >= now();
  -- se outro pedido desta venda já nasceu nesta mesma transação, o débito dele não conta de novo
  _debited := _debited - COALESCE((SELECT SUM(debited_amount) FROM public.refund_requests
                                    WHERE transaction_id = _tx AND created_at >= now()), 0);
  IF _debited <= 0 THEN
    _debited := 0;
    SELECT ROUND((_amount / NULLIF(amount,0)) * COALESCE(net_amount, amount), 2) INTO _expected FROM public.transactions WHERE id = _tx;
    IF COALESCE(_expected, 0) > 0 THEN
      RAISE EXCEPTION 'o débito do reembolso não entrou no extrato do seller; nada foi feito. Avise o suporte técnico.';
    END IF;
  END IF;
  INSERT INTO public.refund_requests(transaction_id, seller_user_id, amount, debited_amount, reason, requested_by, requested_role, tx_status_before)
  VALUES (_tx, _seller, ROUND(_amount,2), COALESCE(_debited,0), left(btrim(_reason),1000), _by, _role, _status_before)
  RETURNING id INTO _id;
  IF app_private.refund_returns_fee() THEN
    UPDATE public.refund_requests r SET fee_returned = COALESCE((SELECT ROUND((_amount / NULLIF(t.amount,0)) * COALESCE(t.fee_amount,0), 2) FROM public.transactions t WHERE t.id = _tx), 0) WHERE r.id = _id;
  END IF;
  UPDATE public.transactions SET metadata = COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('refund_payout_status','pending_confirmation','refund_request_id',_id) WHERE id = _tx;
  RETURN _id;
END $function$;
