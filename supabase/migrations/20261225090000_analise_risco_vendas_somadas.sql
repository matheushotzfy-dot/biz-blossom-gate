-- Análise de risco por IA: as vendas do período passam a ser somadas no banco (revisão do admin, 2026-12-25;
-- rodada 6, item 6; relatório admin-06, bug B13). Usada pela edge function analyze-seller-risk (que também foi
-- corrigida para não mandar texto livre ao modelo; vale só quando o dono publicar a função).
-- Como era: a função lia `transactions` com limit(2000) e sem ordem; seller com mais vendas no período era analisado
-- por um pedaço qualquer, sem aviso.
-- NOVA public.seller_risk_sales_summary(_seller, _from, _to): soma TODAS as vendas não simuladas do seller no
-- período [_from, _to) e devolve {total, paid_count, paid_amount, refunded_count, refunded_amount,
-- chargeback_count, disputed_count, by_method{pix, credit_card, boleto}, complete: true}. Venda paga =
-- approved/paid/completed; reembolsada = status refunded ou refunded_amount > 0; chargeback =
-- chargeback/chargedback/charged_back; em disputa = disputed. Só a chave de serviço chama (sem EXECUTE para
-- authenticated/anon): não é tela, é a edge function.
CREATE OR REPLACE FUNCTION public.seller_risk_sales_summary(_seller uuid, _from timestamptz, _to timestamptz)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'total', count(*),
    'paid_count', count(*) FILTER (WHERE t.status IN ('approved', 'paid', 'completed')),
    'paid_amount', COALESCE(sum(t.amount) FILTER (WHERE t.status IN ('approved', 'paid', 'completed')), 0),
    'refunded_count', count(*) FILTER (WHERE t.status = 'refunded' OR COALESCE(t.refunded_amount, 0) > 0),
    'refunded_amount', COALESCE(sum(COALESCE(t.refunded_amount, 0)), 0),
    'chargeback_count', count(*) FILTER (WHERE t.status IN ('chargeback', 'chargedback', 'charged_back')),
    'disputed_count', count(*) FILTER (WHERE t.status = 'disputed'),
    'by_method', jsonb_build_object(
      'pix', count(*) FILTER (WHERE t.payment_method = 'pix'),
      'credit_card', count(*) FILTER (WHERE t.payment_method = 'credit_card'),
      'boleto', count(*) FILTER (WHERE t.payment_method = 'boleto')),
    'complete', true)
  FROM public.transactions t
  WHERE t.user_id = _seller AND t.is_simulated = false AND t.created_at >= _from AND t.created_at < _to
$function$;
REVOKE ALL ON FUNCTION public.seller_risk_sales_summary(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seller_risk_sales_summary(uuid, timestamptz, timestamptz) TO service_role;
