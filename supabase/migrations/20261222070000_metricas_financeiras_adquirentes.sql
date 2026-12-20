-- Métricas financeiras e Adquirentes: o mesmo critério em todos os números (revisão do admin, 2026-12-22; relatório
-- admin-12, bugs 2, 8, 10, 11 e 13).
-- Como era:
--   * get_financial_metrics (20260929070940, remendada em 20261209140000) com filtro de adquirente: as taxas de saque e
--     de disputa entravam no "Lucro da plataforma" da adquirente sem filtro (saque não tem adquirente; disputa não
--     filtrava pela venda). E "Taxas cobradas (percentual + fixa)" descontava a devolução da taxa só do total, não das
--     duas parcelas: o total ficava menor que a soma dos dois cartões ao lado (o mesmo nas linhas por forma).
--   * get_acquirer_overview contava venda simulada, não contava chargeback como venda paga (as Métricas contam) e o
--     "Padrão agora" era a primeira ativa pela ordem mesmo fora do ar.
--   * compute_acquirer_fee (gatilho que carimba a adquirente na venda) filtrava `health_status <> 'down'`, valor que
--     não existe: os valores aceitos são online, degraded, offline e maintenance (CHECK da tabela e AcquirersPanel).
--   * get_financial_series (gráfico "Saídas", 20260929071855) somava tipos que não existem no extrato (`dispute_debit`,
--     `med_loss`), então MED perdido nunca entrava, e só contava saque `completed/paid` enquanto o cartão conta também
--     `approved` (o estado final do saque em cripto).
-- Agora:
--   * get_financial_metrics: `fee_percent` e `fee_fixed` (totais e por forma) já vêm com a devolução descontada na
--     proporção; `dispute_fees` respeita a adquirente; com adquirente escolhida o lucro NÃO soma taxa de saque, e o
--     retorno ganha `scope` {acquirer, withdrawals: 'filtered'|'all_acquirers', profit_includes_withdrawal_fees} para a
--     tela marcar os cartões de saque como "todas as adquirentes". Campos antigos com o mesmo nome.
--   * get_acquirer_overview: mesmos status de venda paga das Métricas, sem simuladas; padrão = primeira ativa que não
--     está offline nem em manutenção.
--   * compute_acquirer_fee: adquirente de reserva só se não estiver offline nem em manutenção. A adquirente atribuída
--     ao seller continua sendo usada enquanto estiver ativa (é escolha explícita do admin).
--   * get_financial_series: "saidas" = reembolsos e chargebacks do extrato + MED perdido (pela data da decisão) + saques
--     completed/paid/approved, os mesmos critérios dos cartões. Com adquirente escolhida os saques ficam fora (não têm
--     adquirente) e o retorno diz `withdrawals_included: false`.

CREATE OR REPLACE FUNCTION app_private.get_financial_metrics(_from timestamp with time zone, _to timestamp with time zone, _seller uuid, _acquirer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _v uuid := app_private.assert_metrics_viewer(); _paid text[] := ARRAY['approved','paid','completed','partially_refunded','refunded','chargeback','chargedback'];
  _tot jsonb; _methods jsonb; _daily jsonb; _out jsonb; _wd jsonb; _all int;
BEGIN
  IF _to <= _from OR _to - _from > interval '400 days' THEN RAISE EXCEPTION 'período inválido'; END IF;
  SELECT count(*) INTO _all FROM public.transactions t WHERE t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)
    AND (_seller IS NULL OR t.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer);
  SELECT jsonb_build_object(
    'count', count(*), 'gross', COALESCE(sum(amount),0), 'platform_fee', COALESCE(sum(fee_amount - COALESCE(fee_refunded_amount,0)),0),
    'fee_percent', COALESCE(sum(round(COALESCE(fee_percent_amount,0) * CASE WHEN COALESCE(fee_amount,0) > 0 THEN GREATEST(1 - COALESCE(fee_refunded_amount,0) / fee_amount, 0) ELSE 1 END, 2)),0), 'fee_fixed', COALESCE(sum(CASE WHEN COALESCE(fee_percent_amount,0) + COALESCE(fee_fixed_amount,0) = COALESCE(fee_amount,0) THEN GREATEST(COALESCE(fee_amount,0) - COALESCE(fee_refunded_amount,0), 0) - round(COALESCE(fee_percent_amount,0) * CASE WHEN COALESCE(fee_amount,0) > 0 THEN GREATEST(1 - COALESCE(fee_refunded_amount,0) / fee_amount, 0) ELSE 1 END, 2) ELSE round(COALESCE(fee_fixed_amount,0) * CASE WHEN COALESCE(fee_amount,0) > 0 THEN GREATEST(1 - COALESCE(fee_refunded_amount,0) / fee_amount, 0) ELSE 1 END, 2) END),0),
    'acquirer_fee', COALESCE(sum(acquirer_fee_amount),0), 'seller_net', COALESCE(sum(net_amount),0),
    'discounts', COALESCE(sum(discount_amount),0), 'all_count', _all,
    'conversion', CASE WHEN _all > 0 THEN round(count(*)::numeric * 100 / _all, 2) ELSE 0 END)
  INTO _tot FROM public.transactions t
  WHERE t.status = ANY(_paid) AND t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)
    AND (_seller IS NULL OR t.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer);

  SELECT COALESCE(jsonb_agg(m ORDER BY m->>'method'),'[]'::jsonb) INTO _methods FROM (
    SELECT jsonb_build_object('method', COALESCE(payment_method,'outro'), 'count', count(*), 'gross', sum(amount), 'fee', sum(fee_amount - COALESCE(fee_refunded_amount,0)),
      'fee_percent', sum(round(COALESCE(fee_percent_amount,0) * CASE WHEN COALESCE(fee_amount,0) > 0 THEN GREATEST(1 - COALESCE(fee_refunded_amount,0) / fee_amount, 0) ELSE 1 END, 2)), 'fee_fixed', sum(CASE WHEN COALESCE(fee_percent_amount,0) + COALESCE(fee_fixed_amount,0) = COALESCE(fee_amount,0) THEN GREATEST(COALESCE(fee_amount,0) - COALESCE(fee_refunded_amount,0), 0) - round(COALESCE(fee_percent_amount,0) * CASE WHEN COALESCE(fee_amount,0) > 0 THEN GREATEST(1 - COALESCE(fee_refunded_amount,0) / fee_amount, 0) ELSE 1 END, 2) ELSE round(COALESCE(fee_fixed_amount,0) * CASE WHEN COALESCE(fee_amount,0) > 0 THEN GREATEST(1 - COALESCE(fee_refunded_amount,0) / fee_amount, 0) ELSE 1 END, 2) END), 'acquirer_fee', COALESCE(sum(acquirer_fee_amount),0)) m
    FROM public.transactions t
    WHERE t.status = ANY(_paid) AND t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)
      AND (_seller IS NULL OR t.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)
    GROUP BY COALESCE(payment_method,'outro')) s;

  SELECT COALESCE(jsonb_agg(d ORDER BY d->>'day'),'[]'::jsonb) INTO _daily FROM (
    SELECT jsonb_build_object('day', to_char(date_trunc('day', created_at AT TIME ZONE 'America/Sao_Paulo'),'YYYY-MM-DD'),
      'gross', sum(amount), 'fee', sum(fee_amount - COALESCE(fee_refunded_amount,0)), 'profit', sum(fee_amount - COALESCE(fee_refunded_amount,0)) - COALESCE(sum(acquirer_fee_amount),0), 'count', count(*)) d
    FROM public.transactions t
    WHERE t.status = ANY(_paid) AND t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)
      AND (_seller IS NULL OR t.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)
    GROUP BY 1 - 1 + 0, date_trunc('day', created_at AT TIME ZONE 'America/Sao_Paulo')) s;

  SELECT jsonb_build_object(
    'refunds', COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'refund'),0),
    'chargebacks', COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'chargeback'),0),
    'dispute_holds', COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'dispute_hold'),0),
    'dispute_releases', COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'dispute_release'),0),
    'adjust_credit', COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'adjustment_credit'),0),
    'adjust_debit', COALESCE(sum(l.amount) FILTER (WHERE l.entry_type = 'adjustment_debit'),0))
  INTO _out FROM public.financial_ledger l
  LEFT JOIN public.transactions t ON t.id = l.transaction_id
  WHERE l.created_at >= _from AND l.created_at < _to AND (_seller IS NULL OR l.user_id = _seller)
    AND (_acquirer IS NULL OR t.acquirer_id = _acquirer);

  _out := _out || jsonb_build_object(
    'med_lost', (SELECT COALESCE(sum(d.amount),0) FROM public.disputes d LEFT JOIN public.transactions t ON t.id = d.transaction_id
       WHERE d.type IN ('medpix','pre_med_pix') AND d.status = 'resolved_buyer' AND d.resolved_at >= _from AND d.resolved_at < _to
         AND (_seller IS NULL OR d.seller_user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)),
    'med_open', (SELECT COALESCE(sum(d.amount),0) FROM public.disputes d LEFT JOIN public.transactions t ON t.id = d.transaction_id
       WHERE d.type IN ('medpix','pre_med_pix') AND d.status IN ('open','in_review')
         AND (_seller IS NULL OR d.seller_user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)),
    'dispute_fees', (SELECT COALESCE(sum(d.fee_amount),0) FROM public.disputes d LEFT JOIN public.transactions t ON t.id = d.transaction_id
       WHERE d.status = 'resolved_buyer' AND d.resolved_at >= _from AND d.resolved_at < _to AND (_seller IS NULL OR d.seller_user_id = _seller)
         AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)));

  SELECT jsonb_build_object(
    'paid_count', count(*) FILTER (WHERE status IN ('completed','paid','approved')),
    'paid_amount', COALESCE(sum(amount) FILTER (WHERE status IN ('completed','paid','approved')),0),
    'fee', COALESCE(sum(fee_amount) FILTER (WHERE status IN ('completed','paid','approved')),0),
    'pending_count', count(*) FILTER (WHERE status IN ('pending','processing')),
    'pending_amount', COALESCE(sum(amount) FILTER (WHERE status IN ('pending','processing')),0),
    'rejected_count', count(*) FILTER (WHERE status IN ('rejected','failed','cancelled')))
  INTO _wd FROM public.withdrawals w
  WHERE w.created_at >= _from AND w.created_at < _to AND (_seller IS NULL OR w.user_id = _seller);

  RETURN jsonb_build_object('totals', _tot || jsonb_build_object(
      'platform_profit', (_tot->>'platform_fee')::numeric - (_tot->>'acquirer_fee')::numeric
                         + CASE WHEN _acquirer IS NULL THEN (_wd->>'fee')::numeric ELSE 0 END + (_out->>'dispute_fees')::numeric),
    'methods', _methods, 'daily', _daily, 'outflows', _out, 'withdrawals', _wd,
    'scope', jsonb_build_object('acquirer', _acquirer, 'withdrawals', CASE WHEN _acquirer IS NULL THEN 'filtered' ELSE 'all_acquirers' END,
                                'profit_includes_withdrawal_fees', _acquirer IS NULL));
END $function$;

CREATE OR REPLACE FUNCTION app_private.get_acquirer_overview(_from timestamp with time zone, _to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _v uuid := app_private.assert_metrics_viewer(); _default uuid; _r jsonb;
BEGIN
  SELECT id INTO _default FROM public.acquirers WHERE is_active AND COALESCE(health_status,'online') NOT IN ('offline','maintenance') ORDER BY priority NULLS LAST, created_at LIMIT 1;
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'priority')::int NULLS LAST),'[]'::jsonb) INTO _r FROM (
    SELECT jsonb_build_object('id',a.id,'name',a.name,'is_active',a.is_active,'priority',a.priority,'allow_failover',a.allow_failover,
      'health_status',a.health_status,'is_default',a.id = _default,
      'fee_percent',a.transaction_fee_percentage,'fee_fixed',a.transaction_fee_fixed,
      'sellers',(SELECT count(*) FROM public.profiles p WHERE p.acquirer_id = a.id),
      'tx_total',(SELECT count(*) FROM public.transactions t WHERE t.acquirer_id = a.id AND t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)),
      'tx_paid',(SELECT count(*) FROM public.transactions t WHERE t.acquirer_id = a.id AND t.created_at >= _from AND t.created_at < _to AND t.status = ANY(ARRAY['approved','paid','completed','partially_refunded','refunded','chargeback','chargedback']) AND NOT COALESCE(t.is_simulated,false)),
      'gross',(SELECT COALESCE(sum(amount),0) FROM public.transactions t WHERE t.acquirer_id = a.id AND t.created_at >= _from AND t.created_at < _to AND t.status = ANY(ARRAY['approved','paid','completed','partially_refunded','refunded','chargeback','chargedback']) AND NOT COALESCE(t.is_simulated,false)),
      'acquirer_fee',(SELECT COALESCE(sum(acquirer_fee_amount),0) FROM public.transactions t WHERE t.acquirer_id = a.id AND t.created_at >= _from AND t.created_at < _to AND t.status = ANY(ARRAY['approved','paid','completed','partially_refunded','refunded','chargeback','chargedback']) AND NOT COALESCE(t.is_simulated,false))) x
    FROM public.acquirers a) s;
  RETURN jsonb_build_object('default_id',_default,'sellers_on_default',(SELECT count(*) FROM public.profiles WHERE acquirer_id IS NULL),'acquirers',_r);
END $function$;

CREATE OR REPLACE FUNCTION public.compute_acquirer_fee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE acq_pct numeric; acq_fixed numeric;
BEGIN
  IF NEW.acquirer_id IS NULL THEN
    SELECT p.acquirer_id INTO NEW.acquirer_id FROM public.profiles p
     JOIN public.acquirers a ON a.id = p.acquirer_id AND a.is_active
     WHERE p.user_id = NEW.user_id LIMIT 1;
  END IF;
  IF NEW.acquirer_id IS NULL THEN  -- platform default, then backups by priority
    SELECT a.id INTO NEW.acquirer_id FROM public.acquirers a
     WHERE a.is_active AND COALESCE(a.health_status,'online') NOT IN ('offline','maintenance')
       AND (a.supported_methods IS NULL OR cardinality(a.supported_methods) = 0 OR lower(COALESCE(NEW.payment_method,'')) = ANY(a.supported_methods))
     ORDER BY a.priority NULLS LAST, a.created_at LIMIT 1;
  END IF;
  IF NEW.acquirer_id IS NOT NULL AND (NEW.acquirer_fee_amount IS NULL OR NEW.acquirer_fee_amount = 0) THEN
    SELECT COALESCE(a.transaction_fee_percentage,0), COALESCE(a.transaction_fee_fixed,0) INTO acq_pct, acq_fixed FROM public.acquirers a WHERE a.id = NEW.acquirer_id;
    IF acq_pct IS NOT NULL THEN NEW.acquirer_fee_amount := ROUND(((NEW.amount * acq_pct / 100.0) + acq_fixed)::numeric, 2); END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app_private.get_financial_series(_from timestamp with time zone, _to timestamp with time zone, _seller uuid, _acquirer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _v uuid := app_private.assert_metrics_viewer();
  _paid text[] := ARRAY['approved','paid','completed','partially_refunded','refunded','chargeback','chargedback'];
  _days jsonb; _sellers jsonb;
BEGIN
  IF _to <= _from OR _to - _from > interval '400 days' THEN RAISE EXCEPTION 'período inválido'; END IF;
  WITH d AS (
    SELECT g::date AS dy FROM generate_series(date_trunc('day', _from AT TIME ZONE 'America/Sao_Paulo'), date_trunc('day', (_to - interval '1 second') AT TIME ZONE 'America/Sao_Paulo'), interval '1 day') g
  ), tin AS (
    SELECT (t.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS dy, sum(t.amount) AS gross, sum(t.fee_amount - COALESCE(t.fee_refunded_amount,0)) AS fee, COALESCE(sum(t.acquirer_fee_amount),0) AS acq
    FROM transactions t WHERE t.status = ANY(_paid) AND t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)
      AND (_seller IS NULL OR t.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer) GROUP BY 1
  ), tout AS (
    SELECT dy, sum(v) AS outflow FROM (
      SELECT (l.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS dy, abs(l.amount) AS v
        FROM financial_ledger l LEFT JOIN transactions t ON t.id = l.transaction_id
       WHERE l.entry_type IN ('refund','chargeback') AND l.created_at >= _from AND l.created_at < _to
         AND (_seller IS NULL OR l.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)
      UNION ALL
      SELECT (d.resolved_at AT TIME ZONE 'America/Sao_Paulo')::date, d.amount
        FROM disputes d LEFT JOIN transactions t ON t.id = d.transaction_id
       WHERE d.type IN ('medpix','pre_med_pix') AND d.status = 'resolved_buyer' AND d.resolved_at >= _from AND d.resolved_at < _to
         AND (_seller IS NULL OR d.seller_user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)
    ) o GROUP BY 1
  ), wd AS (
    SELECT (w.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS dy, sum(w.amount) AS paid
    FROM withdrawals w WHERE w.status IN ('completed','paid','approved') AND w.created_at >= _from AND w.created_at < _to
      AND (_seller IS NULL OR w.user_id = _seller) AND _acquirer IS NULL GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', to_char(d.dy,'YYYY-MM-DD'),
     'entradas', COALESCE(tin.gross,0), 'saidas', COALESCE(tout.outflow,0) + COALESCE(wd.paid,0),
     'taxas', COALESCE(tin.fee,0), 'custo_adquirente', COALESCE(tin.acq,0)) ORDER BY d.dy),'[]') INTO _days
  FROM d LEFT JOIN tin USING(dy) LEFT JOIN tout USING(dy) LEFT JOIN wd USING(dy);

  SELECT COALESCE(jsonb_agg(x.s ORDER BY (x.s->>'entradas')::numeric DESC),'[]') INTO _sellers FROM (
    SELECT jsonb_build_object('seller', t.user_id, 'name', COALESCE(p.full_name, p.email, 'Seller'),
      'entradas', sum(t.amount), 'taxas', sum(t.fee_amount - COALESCE(t.fee_refunded_amount,0)), 'vendas', count(*)) AS s
    FROM transactions t LEFT JOIN profiles p ON p.user_id = t.user_id
    WHERE t.status = ANY(_paid) AND t.created_at >= _from AND t.created_at < _to AND NOT COALESCE(t.is_simulated,false)
      AND (_seller IS NULL OR t.user_id = _seller) AND (_acquirer IS NULL OR t.acquirer_id = _acquirer)
    GROUP BY t.user_id, p.full_name, p.email ORDER BY sum(t.amount) DESC LIMIT 10) x;
  RETURN jsonb_build_object('days', _days, 'sellers', _sellers, 'withdrawals_included', _acquirer IS NULL);
END $function$;
