-- "Não efetivada" depois de reembolso total devolve a parte do coprodutor, do afiliado e a comissão do gerente
-- (revisão do admin, 2026-12-22; levantamento S27, pendente desde a rodada 1).
-- Como era:
--   * Reembolso total chama reverse_transaction_splits: cada split_credit/split_debit/affiliate_credit/affiliate_debit
--     da venda ganha o estorno `rev_<chave>` e affiliate_sales vira `refunded`; o gatilho trg_staff_commission_tx lança
--     o estorno da comissão do gerente (`clawback_refund`).
--   * "Não efetivada" (admin_decide_refund 'reverted') devolvia ao seller o que tinha sido debitado e a venda voltava a
--     paga, mas apply_transaction_splits achava `split_c_`/`aff_c_` já lançados e não fazia nada, e a comissão também
--     não voltava (a chave `comm_accrual_` já existia). Resultado: coprodutor e afiliado perdiam a parte deles, o seller
--     ficava com ela e o gerente perdia a comissão. Valia também para o repasse de disputa de reembolso (20261220060000).
--   * Num SEGUNDO reembolso total da mesma venda nada disso era estornado de novo (as chaves já existiam).
-- Agora:
--   * app_private.reapply_reversed_splits(_tx): para cada estorno `rev_*` da venda que ainda não foi desfeito, lança o
--     lançamento original de novo (mesmo tipo, mesmo valor, mesma conta) com a chave `reapply_<chave do estorno>`, e
--     affiliate_sales volta a `approved`. Num segundo reembolso, reverse_transaction_splits estorna esses lançamentos
--     novos (as chaves `rev_reapply_...` são novas), então cada ciclo fecha certo.
--   * app_private.restore_staff_commission(_tx): para cada estorno de comissão (`clawback_*`) ainda não devolvido, lança
--     `adjustment` positivo com a chave `comm_restore_<chave do estorno>`. O gatilho trg_staff_commission_tx passa a
--     estornar de novo quando há mais devoluções do que estornos (antes bastava existir UM estorno para nunca mais
--     estornar), com a chave do ciclo (`comm_refund_<venda>_<conta>_c<n>`).
--   * admin_decide_refund chama as duas no caminho "Não efetivada", depois de a venda voltar a paga. Só age se a venda
--     voltou mesmo a paga (approved/paid/completed).
-- Não muda: reembolso parcial (não estorna divisões nem comissão, como antes) e chargeback (não tem "Não efetivada").

CREATE OR REPLACE FUNCTION app_private.reapply_reversed_splits(_tx uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  e record; _bal numeric; _type text; _n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id = _tx AND status IN ('approved', 'paid', 'completed')) THEN RETURN 0; END IF;
  FOR e IN
    SELECT l.* FROM public.financial_ledger l
     WHERE l.transaction_id = _tx AND l.idempotency_key LIKE 'rev\_%'
       AND l.entry_type IN ('split_reversal_debit', 'split_reversal_credit', 'affiliate_reversal_debit', 'affiliate_reversal_credit')
       AND NOT EXISTS (SELECT 1 FROM public.financial_ledger x WHERE x.idempotency_key = 'reapply_' || l.idempotency_key)
     ORDER BY l.created_at, l.idempotency_key
  LOOP
    _type := CASE e.entry_type WHEN 'split_reversal_debit' THEN 'split_credit' WHEN 'split_reversal_credit' THEN 'split_debit'
                               WHEN 'affiliate_reversal_debit' THEN 'affiliate_credit' ELSE 'affiliate_debit' END;
    PERFORM pg_advisory_xact_lock(hashtext(e.user_id::text));
    _bal := public.calculate_ledger_balance(e.user_id)
            + CASE WHEN _type IN ('split_credit', 'affiliate_credit') THEN e.amount ELSE -e.amount END;
    INSERT INTO public.financial_ledger(user_id, transaction_id, entry_type, amount, balance_after, description, idempotency_key)
    VALUES (e.user_id, _tx, _type, e.amount, _bal, 'Reembolso não efetivado: ' || regexp_replace(COALESCE(e.description, ''), '^Estorno: ', ''),
            'reapply_' || e.idempotency_key);
    _n := _n + 1;
  END LOOP;
  IF _n > 0 THEN
    UPDATE public.affiliate_sales SET status = 'approved' WHERE transaction_id = _tx AND status = 'refunded';
  END IF;
  RETURN _n;
END $function$;

CREATE OR REPLACE FUNCTION app_private.restore_staff_commission(_tx uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE c record; _bal numeric; _n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id = _tx AND status IN ('approved', 'paid', 'completed')) THEN RETURN 0; END IF;
  FOR c IN
    SELECT s.* FROM public.staff_commissions_ledger s
     WHERE s.transaction_id = _tx AND s.type LIKE 'clawback%'
       AND NOT EXISTS (SELECT 1 FROM public.staff_commissions_ledger x WHERE x.idempotency_key = 'comm_restore_' || s.idempotency_key)
     ORDER BY s.created_at, s.idempotency_key
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(c.staff_user_id::text));
    _bal := public.get_staff_commission_balance(c.staff_user_id);
    INSERT INTO public.staff_commissions_ledger(staff_user_id, seller_user_id, transaction_id, type, base_amount, pct, amount, balance_after, description, idempotency_key)
    VALUES (c.staff_user_id, c.seller_user_id, _tx, 'adjustment', c.base_amount, c.pct, abs(c.amount), _bal + abs(c.amount),
            'Reembolso não efetivado: comissão devolvida', 'comm_restore_' || c.idempotency_key);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $function$;

REVOKE ALL ON FUNCTION app_private.reapply_reversed_splits(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.restore_staff_commission(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

-- "Não efetivada" devolve divisões e comissão
SELECT pg_temp.patch_once('app_private.admin_decide_refund(uuid,text,text,text)'::regprocedure,
  E'''reverted''),\n           updated_at = now()\n     WHERE id = _r.transaction_id;\n  ELSE',
  E'''reverted''),\n           updated_at = now()\n     WHERE id = _r.transaction_id;\n    PERFORM app_private.reapply_reversed_splits(_r.transaction_id);\n    PERFORM app_private.restore_staff_commission(_r.transaction_id);\n  ELSE',
  'reapply_reversed_splits');

-- estorno de comissão em cada ciclo (estornos > devoluções)
SELECT pg_temp.patch_once('public.apply_staff_commission_on_tx()'::regprocedure,
  $o$IF NOT FOUND OR EXISTS(SELECT 1 FROM public.staff_commissions_ledger WHERE transaction_id=NEW.id AND type LIKE 'clawback%') THEN RETURN NEW; END IF;$o$,
  $n$IF NOT FOUND OR (SELECT count(*) FROM public.staff_commissions_ledger WHERE transaction_id=NEW.id AND type LIKE 'clawback%')
                  > (SELECT count(*) FROM public.staff_commissions_ledger WHERE transaction_id=NEW.id AND idempotency_key LIKE 'comm\_restore\_%') THEN RETURN NEW; END IF;$n$,
  $m$comm\_restore\_%') THEN RETURN NEW$m$);
SELECT pg_temp.patch_once('public.apply_staff_commission_on_tx()'::regprocedure,
  $o$_idem:=CASE WHEN NEW.status='refunded' THEN 'comm_refund_' ELSE 'comm_cb_' END||NEW.id||'_'||_staff;$o$,
  $n$_idem:=CASE WHEN NEW.status='refunded' THEN 'comm_refund_' ELSE 'comm_cb_' END||NEW.id||'_'||_staff
          ||COALESCE((SELECT '_c'||count(*) FROM public.staff_commissions_ledger WHERE transaction_id=NEW.id AND idempotency_key LIKE 'comm\_restore\_%' HAVING count(*) > 0), '');$n$,
  $m$'_c'||count(*) FROM public.staff_commissions_ledger$m$);
