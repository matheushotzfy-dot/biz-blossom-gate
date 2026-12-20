-- Disputas do admin: fila "pronta para decidir", números da venda e busca de venda melhor (revisão do admin,
-- 2026-12-22; relatório admin-09, M1, M4, B1 e B8, e pedido do coordenador).
-- Como era (20261125160000_admin_disputes.sql):
--   * get_admin_disputes_page não separava as disputas que já dá para decidir (defesa recebida ou prazo vencido), e
--     a confirmação da decisão mostrava só o valor bruto porque a lista não trazia a taxa e o líquido da venda;
--     o `summary` mudava com a busca (buscar algo sem resultado deixava o topo em "Nada em aberto").
--   * admin_search_sales pegava as 15 mais recentes de QUALQUER situação (Pix gerado e vencido, simulada) e não dizia
--     quando havia mais; a venda paga podia ficar de fora.
-- Agora:
--   * get_admin_disputes_page aceita `_status = 'ready'` (aberta ou em análise E com defesa do seller ou prazo vencido),
--     `summary.ready`, e cada item ganha `ready`, `tx_fee_amount`, `tx_fee_refunded_amount`, `tx_net_amount` e
--     `tx_refunded_amount` (`fee_amount` continua sendo a TAXA DE DISPUTA). Novo bloco `program` (active, ready,
--     overdue, held) que NÃO muda com a busca, só com o tipo. Nada que existia mudou de nome.
--   * admin_search_sales (mesma assinatura, continua devolvendo uma lista): vendas pagas e reais primeiro
--     (approved/paid/completed/partially_refunded, não simuladas), depois o resto, e cada item ganha `net_amount`,
--     `fee_amount` e `payable` (pode receber disputa: paga e real).
--   * NOVA admin_search_sales_page(_query, _limit DEFAULT 15): o mesmo, em {items, has_more} (até 50).

CREATE OR REPLACE FUNCTION app_private.get_admin_disputes_page(_type text DEFAULT NULL::text, _status text DEFAULT NULL::text, _search text DEFAULT NULL::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_type   text := NULLIF(btrim(COALESCE(_type, '')), '');
  v_status text := NULLIF(btrim(COALESCE(_status, '')), '');
  v_q      text := NULLIF(btrim(COALESCE(_search, '')), '');
  v_pat    text;
  v_ps     int  := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_off    int  := (GREATEST(COALESCE(_page, 1), 1) - 1) * LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_out    jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  IF v_type IS NOT NULL AND v_type NOT IN ('medpix', 'pre_med_pix', 'refund', 'chargeback') THEN RAISE EXCEPTION 'tipo inválido'; END IF;
  IF v_status IS NOT NULL AND v_status NOT IN ('active', 'ready', 'seller', 'buyer', 'all') THEN RAISE EXCEPTION 'filtro inválido'; END IF;
  IF v_q IS NOT NULL THEN
    IF length(v_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
    v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH base AS (
    SELECT d.*, p.full_name AS seller_name, p.email AS seller_email
      FROM public.disputes d
      LEFT JOIN public.profiles p ON p.user_id = d.seller_user_id
     WHERE v_q IS NULL OR p.full_name ILIKE v_pat OR p.email ILIKE v_pat OR d.buyer_name ILIKE v_pat OR d.buyer_email ILIKE v_pat
        OR d.transaction_id::text ILIKE v_pat OR d.id::text ILIKE v_pat
  ),
  typed AS (SELECT * FROM base WHERE v_type IS NULL OR type = v_type),
  by_status AS (
    SELECT * FROM base
     WHERE v_status IS NULL OR v_status = 'all'
        OR (v_status = 'active' AND status IN ('open', 'in_review'))
        OR (v_status = 'ready' AND status IN ('open', 'in_review') AND (seller_response IS NOT NULL OR response_deadline < now()))
        OR (v_status = 'seller' AND status = 'resolved_seller')
        OR (v_status = 'buyer' AND status = 'resolved_buyer')
  ),
  filt AS (
    SELECT * FROM typed
     WHERE v_status IS NULL OR v_status = 'all'
        OR (v_status = 'active' AND status IN ('open', 'in_review'))
        OR (v_status = 'ready' AND status IN ('open', 'in_review') AND (seller_response IS NOT NULL OR response_deadline < now()))
        OR (v_status = 'seller' AND status = 'resolved_seller')
        OR (v_status = 'buyer' AND status = 'resolved_buyer')
  ),
  paged AS (
    SELECT f.*, row_number() OVER (
             ORDER BY (f.status IN ('open', 'in_review')) DESC,
                      CASE WHEN f.status IN ('open', 'in_review') THEN f.response_deadline END ASC NULLS LAST,
                      f.created_at DESC, f.id) AS rn
      FROM filt f
  )
  SELECT jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', x.id, 'transaction_id', x.transaction_id, 'seller_user_id', x.seller_user_id, 'seller_name', x.seller_name, 'seller_email', x.seller_email,
        'type', x.type, 'status', x.status, 'reason', x.reason, 'amount', x.amount, 'buyer_name', x.buyer_name, 'buyer_email', x.buyer_email,
        'created_at', x.created_at, 'response_deadline', x.response_deadline, 'seller_response', x.seller_response, 'seller_responded_at', x.seller_responded_at,
        'admin_notes', x.admin_notes, 'fee_amount', x.fee_amount, 'resolved_at', x.resolved_at, 'external_ref', x.external_ref,
        'evidence', CASE WHEN jsonb_typeof(x.evidence_urls) = 'array' THEN x.evidence_urls ELSE '[]'::jsonb END,
        'held_amount', COALESCE((SELECT l.amount FROM public.financial_ledger l WHERE l.idempotency_key = 'dispute_open_' || x.id), 0),
        'payment_method', t.payment_method, 'tx_amount', t.amount, 'product_name', pr.name,
        'tx_fee_amount', t.fee_amount, 'tx_fee_refunded_amount', COALESCE(t.fee_refunded_amount, 0),
        'tx_net_amount', t.net_amount, 'tx_refunded_amount', COALESCE(t.refunded_amount, 0),
        'ready', x.status IN ('open', 'in_review') AND (x.seller_response IS NOT NULL OR x.response_deadline < now())
      ) ORDER BY x.rn)
        FROM paged x
        LEFT JOIN public.transactions t ON t.id = x.transaction_id
        LEFT JOIN public.products pr ON pr.id = t.product_id
       WHERE x.rn > v_off AND x.rn <= v_off + v_ps), '[]'::jsonb),
    'total', (SELECT count(*) FROM filt),
    'summary', jsonb_build_object(
      'all', (SELECT count(*) FROM typed),
      'active', (SELECT count(*) FROM typed WHERE status IN ('open', 'in_review')),
      'open', (SELECT count(*) FROM typed WHERE status = 'open'),
      'in_review', (SELECT count(*) FROM typed WHERE status = 'in_review'),
      'seller', (SELECT count(*) FROM typed WHERE status = 'resolved_seller'),
      'buyer', (SELECT count(*) FROM typed WHERE status = 'resolved_buyer'),
      'overdue', (SELECT count(*) FROM typed WHERE status IN ('open', 'in_review') AND seller_response IS NULL AND response_deadline < now()),
      'ready', (SELECT count(*) FROM typed WHERE status IN ('open', 'in_review') AND (seller_response IS NOT NULL OR response_deadline < now())),
      'soon', (SELECT count(*) FROM typed WHERE status IN ('open', 'in_review') AND seller_response IS NULL AND response_deadline >= now() AND response_deadline < now() + interval '48 hours'),
      'held', COALESCE((SELECT sum(l.amount) FROM typed t2 JOIN public.financial_ledger l ON l.idempotency_key = 'dispute_open_' || t2.id WHERE t2.status IN ('open', 'in_review')), 0),
      'active_amount', COALESCE((SELECT sum(amount) FROM typed WHERE status IN ('open', 'in_review')), 0),
      'lost_amount', COALESCE((SELECT sum(amount) FROM typed WHERE status = 'resolved_buyer'), 0),
      'fees', COALESCE((SELECT sum(fee_amount) FROM typed WHERE status = 'resolved_buyer'), 0)
    ),
    'type_counts', jsonb_build_object(
      'all', (SELECT count(*) FROM by_status),
      'medpix', (SELECT count(*) FROM by_status WHERE type = 'medpix'),
      'pre_med_pix', (SELECT count(*) FROM by_status WHERE type = 'pre_med_pix'),
      'refund', (SELECT count(*) FROM by_status WHERE type = 'refund'),
      'chargeback', (SELECT count(*) FROM by_status WHERE type = 'chargeback')
    ),
    'program', (SELECT jsonb_build_object(
        'active', count(*) FILTER (WHERE d.status IN ('open', 'in_review')),
        'ready', count(*) FILTER (WHERE d.status IN ('open', 'in_review') AND (d.seller_response IS NOT NULL OR d.response_deadline < now())),
        'overdue', count(*) FILTER (WHERE d.status IN ('open', 'in_review') AND d.seller_response IS NULL AND d.response_deadline < now()),
        'held', COALESCE((SELECT sum(l.amount) FROM public.disputes d2 JOIN public.financial_ledger l ON l.idempotency_key = 'dispute_open_' || d2.id
                           WHERE d2.status IN ('open', 'in_review') AND (v_type IS NULL OR d2.type = v_type)), 0))
      FROM public.disputes d WHERE v_type IS NULL OR d.type = v_type),
    'generated_at', now()
  ) INTO v_out;
  RETURN v_out;
END $function$;

CREATE OR REPLACE FUNCTION app_private.search_sales_rows(_query text, _limit integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_q   text := btrim(COALESCE(_query, ''));
  v_pat text;
  v_dig text := regexp_replace(btrim(COALESCE(_query, '')), '\D', '', 'g');
  v_lim int := LEAST(GREATEST(COALESCE(_limit, 15), 1), 50);
  v_uuid boolean;
BEGIN
  IF length(v_q) < 3 OR length(v_q) > 120 THEN RAISE EXCEPTION 'digite de 3 a 120 caracteres para buscar'; END IF;
  v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_uuid := v_q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'amount', s.amount, 'refunded_amount', COALESCE(s.refunded_amount, 0), 'status', s.status, 'payment_method', s.payment_method,
      'customer_name', s.customer_name, 'customer_email', s.customer_email, 'created_at', s.created_at, 'is_simulated', COALESCE(s.is_simulated, false),
      'net_amount', s.net_amount, 'fee_amount', s.fee_amount, 'payable', s.payable,
      'seller_name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email), 'product_name', pr.name,
      'open_dispute', EXISTS (SELECT 1 FROM public.disputes d WHERE d.transaction_id = s.id AND d.status IN ('open', 'in_review')),
      'pending_refund', EXISTS (SELECT 1 FROM public.refund_requests r WHERE r.transaction_id = s.id AND r.status = 'pending_confirmation')
    ) ORDER BY s.payable DESC, s.created_at DESC, s.id)
      FROM (
        SELECT t.*, (t.status IN ('approved', 'paid', 'completed', 'partially_refunded') AND NOT COALESCE(t.is_simulated, false)) AS payable
          FROM public.transactions t
         WHERE (v_uuid AND t.id = v_q::uuid)
            OR (NOT v_uuid AND (
                  t.id::text ILIKE v_pat OR t.customer_email ILIKE v_pat OR t.customer_name ILIKE v_pat OR t.external_id = v_q
                  OR (length(v_dig) IN (11, 14) AND regexp_replace(COALESCE(t.customer_document, ''), '\D', '', 'g') = v_dig)))
         ORDER BY (t.status IN ('approved', 'paid', 'completed', 'partially_refunded') AND NOT COALESCE(t.is_simulated, false)) DESC, t.created_at DESC, t.id
         LIMIT v_lim + 1
      ) s
      LEFT JOIN public.profiles p ON p.user_id = s.user_id
      LEFT JOIN public.products pr ON pr.id = s.product_id), '[]'::jsonb);
END $function$;
REVOKE ALL ON FUNCTION app_private.search_sales_rows(text, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.admin_search_sales(_query text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _rows jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  _rows := app_private.search_sales_rows(_query, 15);
  RETURN COALESCE((SELECT jsonb_agg(e ORDER BY n) FROM jsonb_array_elements(_rows) WITH ORDINALITY x(e, n) WHERE n <= 15), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_search_sales_page(_query text, _limit integer DEFAULT 15)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _lim int := LEAST(GREATEST(COALESCE(_limit, 15), 1), 50); _rows jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  _rows := app_private.search_sales_rows(_query, _lim);
  RETURN jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(e ORDER BY n) FROM jsonb_array_elements(_rows) WITH ORDINALITY x(e, n) WHERE n <= _lim), '[]'::jsonb),
    'has_more', jsonb_array_length(_rows) > _lim);
END $function$;
REVOKE ALL ON FUNCTION app_private.admin_search_sales_page(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_search_sales_page(text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_search_sales_page(_query text, _limit integer DEFAULT 15)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_search_sales_page(_query, _limit) $function$;
REVOKE ALL ON FUNCTION public.admin_search_sales_page(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_search_sales_page(text, integer) TO authenticated, service_role;
