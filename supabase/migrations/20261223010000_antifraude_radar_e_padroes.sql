-- Anti-fraude do admin: radar com vendas em disputa, blacklist pelo último mexido e o mesmo erro de permissão
-- (revisão do admin, 2026-12-23; relatório admin-08, bugs 2, 8 e 16).
-- Como era (20261125140000_admin_antifraud.sql):
--   * _antifraud_radar não contava a venda `disputed` (status de toda venda com disputa aberta): ela saía do divisor e
--     o MED/chargeback em aberto não aparecia em lugar nenhum. O seller só ficava "Em risco" depois de perder.
--   * get_admin_blacklist_page ordenava por created_at: dado reativado ficava na posição antiga da lista.
--   * get_admin_chargeback_radar, get_admin_blacklist_page, get_admin_fraud_trail e get_admin_antifraud_overview
--     recusavam com 'forbidden' (o resto do admin usa assert_admin, 'not authorized').
-- Agora:
--   * Radar: `sales` passa a contar também as vendas em disputa (foram pagas). Cada seller ganha `open_disputes`
--     (vendas em disputa agora) e `open_dispute_amount`, e `risk_rate` = (chargebacks + em disputa) / vendas. A faixa
--     (`level`) passa a usar `risk_rate`: disputa aberta já pesa, sem esperar a derrota. `cb_rate` continua sendo só
--     chargeback / vendas. O resumo ganha `open_disputes` e `open_dispute_amount`. A ordem da lista usa `risk_rate`.
--   * Blacklist: ordem por `updated_at` (o último mexido no topo), ativos antes dos removidos, como antes.
--   * As quatro leituras usam app_private.assert_admin() ('not authorized').
-- _antifraud_radar muda as colunas que devolve, então é apagada e recriada (só é usada pelas duas funções abaixo,
-- que são plpgsql e não dependem dela no catálogo).

DROP FUNCTION IF EXISTS app_private._antifraud_radar(integer);
CREATE FUNCTION app_private._antifraud_radar(_days integer DEFAULT 90)
RETURNS TABLE(user_id uuid, full_name text, email text, frozen boolean, sales bigint, chargebacks bigint, refunds bigint,
              chargeback_amount numeric, cb_rate numeric, refund_rate numeric, level text,
              open_disputes bigint, open_dispute_amount numeric, risk_rate numeric)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH agg AS (
    SELECT t.user_id,
      count(*) FILTER (WHERE t.status IN ('approved','paid','completed','chargeback','chargedback','charged_back','refunded','partially_refunded','disputed')) AS sales,
      count(*) FILTER (WHERE t.status IN ('chargeback','chargedback','charged_back')) AS chargebacks,
      count(*) FILTER (WHERE t.status IN ('refunded','partially_refunded')) AS refunds,
      COALESCE(sum(t.amount) FILTER (WHERE t.status IN ('chargeback','chargedback','charged_back')), 0) AS chargeback_amount,
      count(*) FILTER (WHERE t.status = 'disputed') AS open_disputes,
      COALESCE(sum(t.amount) FILTER (WHERE t.status = 'disputed'), 0) AS open_dispute_amount
    FROM public.transactions t
    WHERE t.is_simulated = false
      AND t.created_at >= now() - make_interval(days => LEAST(GREATEST(COALESCE(_days, 90), 7), 365))
    GROUP BY t.user_id
  ), r AS (
    SELECT a.*, a.chargebacks::numeric * 100 / NULLIF(a.sales, 0) AS raw_cb, a.refunds::numeric * 100 / NULLIF(a.sales, 0) AS raw_rf,
           (a.chargebacks + a.open_disputes)::numeric * 100 / NULLIF(a.sales, 0) AS raw_risk
    FROM agg a WHERE a.sales > 0
  )
  SELECT r.user_id, p.full_name, p.email, COALESCE(p.balance_frozen, false),
         r.sales, r.chargebacks, r.refunds, r.chargeback_amount,
         round(r.raw_cb, 2), round(r.raw_rf, 2),
         CASE WHEN r.sales < 10 THEN 'few' WHEN r.raw_risk > 1.5 THEN 'high' WHEN r.raw_risk > 0.5 THEN 'watch' ELSE 'ok' END,
         r.open_disputes, r.open_dispute_amount, round(r.raw_risk, 2)
  FROM r LEFT JOIN public.profiles p ON p.user_id = r.user_id;
$function$;
REVOKE ALL ON FUNCTION app_private._antifraud_radar(integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.get_admin_chargeback_radar(_days integer DEFAULT 90, _level text DEFAULT 'all'::text, _search text DEFAULT NULL::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
  v_size int := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_page int := GREATEST(COALESCE(_page, 1), 1);
  v_like text := CASE WHEN NULLIF(trim(COALESCE(_search, '')), '') IS NULL THEN NULL
                      ELSE '%' || replace(replace(replace(trim(_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
BEGIN
  PERFORM app_private.assert_admin();
  WITH base AS (
    SELECT * FROM app_private._antifraud_radar(_days) r
    WHERE v_like IS NULL OR COALESCE(r.full_name, '') ILIKE v_like OR COALESCE(r.email, '') ILIKE v_like
  ), filtered AS (
    SELECT * FROM base b WHERE _level IS NULL OR _level = 'all' OR b.level = _level
  ), paged AS (
    SELECT * FROM filtered f
    ORDER BY CASE f.level WHEN 'high' THEN 0 WHEN 'watch' THEN 1 WHEN 'ok' THEN 2 ELSE 3 END, f.risk_rate DESC, f.chargebacks DESC, f.user_id
    LIMIT v_size OFFSET (v_page - 1) * v_size
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged) ORDER BY CASE paged.level WHEN 'high' THEN 0 WHEN 'watch' THEN 1 WHEN 'ok' THEN 2 ELSE 3 END, paged.risk_rate DESC, paged.chargebacks DESC, paged.user_id) FROM paged), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'summary', jsonb_build_object(
      'sellers', (SELECT count(*) FROM base),
      'high',    (SELECT count(*) FROM base b WHERE b.level = 'high'),
      'watch',   (SELECT count(*) FROM base b WHERE b.level = 'watch'),
      'ok',      (SELECT count(*) FROM base b WHERE b.level = 'ok'),
      'few',     (SELECT count(*) FROM base b WHERE b.level = 'few'),
      'sales',   COALESCE((SELECT sum(b.sales) FROM base b), 0),
      'chargebacks', COALESCE((SELECT sum(b.chargebacks) FROM base b), 0),
      'chargeback_amount', COALESCE((SELECT sum(b.chargeback_amount) FROM base b), 0),
      'open_disputes', COALESCE((SELECT sum(b.open_disputes) FROM base b), 0),
      'open_dispute_amount', COALESCE((SELECT sum(b.open_dispute_amount) FROM base b), 0)
    )
  ) INTO result;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_blacklist_page(_search text DEFAULT NULL::text, _type text DEFAULT 'all'::text, _status text DEFAULT 'active'::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
  v_size int := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_page int := GREATEST(COALESCE(_page, 1), 1);
  v_like text := CASE WHEN NULLIF(trim(COALESCE(_search, '')), '') IS NULL THEN NULL
                      ELSE '%' || replace(replace(replace(trim(_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
BEGIN
  PERFORM app_private.assert_admin();
  WITH base AS (
    SELECT b.id, b.entry_type, b.entry_value, b.reason, b.is_active, b.created_at, b.updated_at,
           COALESCE(NULLIF(ap.full_name, ''), ap.email) AS added_by_name
    FROM public.global_blacklist b
    LEFT JOIN public.profiles ap ON ap.user_id = b.added_by
    WHERE (_type IS NULL OR _type = 'all' OR b.entry_type = _type)
      AND (v_like IS NULL OR b.entry_value ILIKE v_like OR b.reason ILIKE v_like)
  ), filtered AS (
    SELECT * FROM base b WHERE _status IS NULL OR _status = 'all' OR (_status = 'active' AND b.is_active) OR (_status = 'removed' AND NOT b.is_active)
  ), paged AS (
    SELECT * FROM filtered f ORDER BY f.is_active DESC, f.updated_at DESC, f.created_at DESC, f.id LIMIT v_size OFFSET (v_page - 1) * v_size
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged) ORDER BY paged.is_active DESC, paged.updated_at DESC, paged.created_at DESC, paged.id) FROM paged), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'summary', jsonb_build_object(
      'all',     (SELECT count(*) FROM base),
      'active',  (SELECT count(*) FROM base b WHERE b.is_active),
      'removed', (SELECT count(*) FROM base b WHERE NOT b.is_active)
    )
  ) INTO result;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_fraud_trail(_search text DEFAULT NULL::text, _type text DEFAULT 'all'::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
  v_size int := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_page int := GREATEST(COALESCE(_page, 1), 1);
  v_like text := CASE WHEN NULLIF(trim(COALESCE(_search, '')), '') IS NULL THEN NULL
                      ELSE '%' || replace(replace(replace(trim(_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
  v_day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo';
BEGIN
  PERFORM app_private.assert_admin();
  WITH base AS (
    SELECT f.id, f.created_at, f.block_type, f.block_reason, f.matched_type,
           CASE WHEN f.matched_type IN ('cpf', 'cnpj', 'document') AND f.matched_value IS NOT NULL
                THEN '***' || right(regexp_replace(f.matched_value, '\D', '', 'g'), 4) ELSE f.matched_value END AS matched_value /* doc mascarado */,
           f.customer_email,
           CASE WHEN f.customer_document IS NULL THEN NULL ELSE '***' || right(f.customer_document, 4) END AS customer_document,
           f.customer_ip, f.seller_user_id,
           COALESCE(NULLIF(sp.full_name, ''), sp.email) AS seller_name, pr.name AS product_name,
           CASE WHEN f.metadata->>'action' = 'flag' THEN 'flagged' ELSE 'blocked' END AS outcome
    FROM public.fraud_logs f
    LEFT JOIN public.profiles sp ON sp.user_id = f.seller_user_id
    LEFT JOIN public.products pr ON pr.id = f.product_id
    WHERE v_like IS NULL OR COALESCE(f.customer_email, '') ILIKE v_like OR COALESCE(f.customer_ip, '') ILIKE v_like
       OR f.block_reason ILIKE v_like OR COALESCE(f.matched_value, '') ILIKE v_like OR COALESCE(sp.full_name, '') ILIKE v_like
  ), filtered AS (
    SELECT * FROM base b WHERE _type IS NULL OR _type = 'all' OR b.block_type = _type
  ), paged AS (
    SELECT * FROM filtered f ORDER BY f.created_at DESC, f.id LIMIT v_size OFFSET (v_page - 1) * v_size
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged) ORDER BY paged.created_at DESC, paged.id) FROM paged), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'summary', jsonb_build_object(
      'all',       (SELECT count(*) FROM base),
      'blacklist', (SELECT count(*) FROM base b WHERE b.block_type = 'blacklist'),
      'velocity',  (SELECT count(*) FROM base b WHERE b.block_type = 'velocity'),
      'manual',    (SELECT count(*) FROM base b WHERE b.block_type = 'manual'),
      'today',     (SELECT count(*) FROM base b WHERE b.created_at >= v_day_start AND b.outcome = 'blocked')
    )
  ) INTO result;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_antifraud_overview(_days integer DEFAULT 90)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo';
BEGIN
  PERFORM app_private.assert_admin();
  RETURN jsonb_build_object(
    'blacklist_active', (SELECT count(*) FROM public.global_blacklist WHERE is_active),
    'rules_enabled',    (SELECT count(*) FROM public.velocity_rules WHERE is_enabled),
    'rules_total',      (SELECT count(*) FROM public.velocity_rules),
    'blocked_today',    (SELECT count(*) FROM public.fraud_logs WHERE created_at >= v_day_start AND COALESCE(metadata->>'action', 'block') <> 'flag'),
    'sellers_high',     (SELECT count(*) FROM app_private._antifraud_radar(_days) r WHERE r.level = 'high'),
    'sellers_watch',    (SELECT count(*) FROM app_private._antifraud_radar(_days) r WHERE r.level = 'watch')
  );
END;
$function$;
