-- Cupons: situação na mesma ordem que o seller vê, alerta de cupom que zera o preço também para valor fixo e a mesma
-- conta de venda de Produtos (revisão do admin, 2026-12-24; rodada 5, item 7; relatório admin-10, bugs 18, 19 e 7).
-- Substitui inteiras get_admin_coupons_page e get_admin_coupon_detail (20261125200000). Mesmas assinaturas; as chaves
-- de antes continuam.
-- Como era:
--   * bug 18: a situação era equipe > pausado > expirado > esgotado; o seller vê (couponMeta.ts) equipe > expirado >
--     esgotado > pausado. Cupom pausado e vencido era "Pausado" no admin e "Expirado" no seller.
--   * bug 19: o alerta só via cupom de 100%; cupom de valor fixo que cobre o preço derruba a venda para R$ 0,01 do
--     mesmo jeito (validate_coupon: least(desconto, valor - 0,01)) e passava sem alerta.
--   * bug 7: venda era só approved/paid/completed; reembolso era só o status.
-- Agora:
--   * `state` segue a ordem do seller (os filtros e as contagens acompanham).
--   * itens da lista e `coupon` da ficha ganham `zeroes_price` (100%, ou valor fixo >= preço - 0,01 do produto do
--     cupom; se o cupom vale para todos os produtos, de algum produto no ar do seller); `summary.zero_price` conta os
--     ativos que zeram o preço (`full_discount`, só os de 100%, continua igual); a ficha ganha `coupon.zeroed_products`.
--   * venda = app_private.tx_sale_group = 'paid' (inclui partially_refunded e disputed), reservas = 'pending',
--     perdidas = 'failed', reembolsos = valor reembolsado > 0 (ou venda `refunded`).

-- Uma definição só do que é venda (relatório admin-10, bug 7). Só olha o próprio argumento, sem tabela: fica sem
-- SET search_path de propósito, para o Postgres poder embutir a expressão nas consultas grandes (ranking de 366 dias).
--   paid       = paga e ainda conta como venda: approved, paid, completed, partially_refunded, disputed (em disputa
--                continua venda até perder)
--   refunded   = devolvida inteira; chargeback = chargeback, chargedback, charged_back
--   pending    = pending, processing, waiting_payment, authorized
--   failed     = failed, refused, declined, expired, cancelled, canceled, rejected, error
--   "já foi paga" (aprovação) = paid + refunded + chargeback
CREATE OR REPLACE FUNCTION app_private.tx_sale_group(_status text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $f$
  SELECT CASE
    WHEN _status IN ('approved', 'paid', 'completed', 'partially_refunded', 'disputed') THEN 'paid'
    WHEN _status IN ('chargeback', 'chargedback', 'charged_back') THEN 'chargeback'
    WHEN _status = 'refunded' THEN 'refunded'
    WHEN _status IN ('pending', 'processing', 'waiting_payment', 'authorized') THEN 'pending'
    WHEN _status IN ('failed', 'refused', 'declined', 'expired', 'cancelled', 'canceled', 'rejected', 'error') THEN 'failed'
    ELSE 'other' END
$f$;
-- Quanto foi devolvido da venda: o reembolsado gravado; venda marcada como reembolsada sem o valor gravado conta inteira.
CREATE OR REPLACE FUNCTION app_private.tx_refund_value(_status text, _amount numeric, _refunded numeric) RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $f$
  SELECT CASE WHEN COALESCE(_refunded, 0) > 0 THEN _refunded WHEN _status = 'refunded' THEN COALESCE(_amount, 0) ELSE 0 END
$f$;
REVOKE ALL ON FUNCTION app_private.tx_sale_group(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.tx_refund_value(text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.tx_sale_group(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.tx_refund_value(text, numeric, numeric) TO authenticated, service_role;

-- Cupom que derruba o preço para R$ 0,01 (validate_coupon: desconto limitado a valor - 0,01).
CREATE OR REPLACE FUNCTION app_private.coupon_zeroes_price(_type text, _value numeric, _product uuid, _seller uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public'
AS $f$
  SELECT CASE
    WHEN _type = 'percentage' THEN COALESCE(_value, 0) >= 100
    ELSE EXISTS (SELECT 1 FROM public.products p
                  WHERE p.user_id = _seller AND (_product IS NULL OR p.id = _product)
                    AND p.deleted_at IS NULL AND (p.status = 'active' OR p.id = _product)
                    AND COALESCE(_value, 0) >= p.price - 0.01)
  END
$f$;
REVOKE ALL ON FUNCTION app_private.coupon_zeroes_price(text, numeric, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.coupon_zeroes_price(text, numeric, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.get_admin_coupons_page(_status text DEFAULT 'all'::text, _search text DEFAULT NULL::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text := COALESCE(NULLIF(btrim(COALESCE(_status, '')), ''), 'all');
  v_q      text := NULLIF(btrim(COALESCE(_search, '')), '');
  v_pat    text;
  v_ps     int  := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_off    int  := (GREATEST(COALESCE(_page, 1), 1) - 1) * LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_out    jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  IF v_status NOT IN ('all', 'active', 'paused', 'expired', 'exhausted') THEN RAISE EXCEPTION 'filtro inválido'; END IF;
  IF v_q IS NOT NULL THEN
    IF length(v_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
    v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH base AS (
    SELECT c.*, p.name AS product_name, (p.deleted_at IS NOT NULL) AS product_deleted,
           pr.full_name AS seller_name, pr.email AS seller_email,
           CASE WHEN c.admin_hold_at IS NOT NULL THEN 'held'
                WHEN c.expires_at IS NOT NULL AND c.expires_at < now() THEN 'expired'
                WHEN c.max_uses IS NOT NULL AND c.current_uses >= c.max_uses THEN 'exhausted'
                WHEN NOT c.is_active THEN 'paused'
                ELSE 'active' END AS state,
           app_private.coupon_zeroes_price(c.discount_type, c.discount_value, c.product_id, c.user_id) AS zeroes_price
      FROM public.coupons c
      LEFT JOIN public.products p ON p.id = c.product_id
      LEFT JOIN public.profiles pr ON pr.user_id = c.user_id
     WHERE v_q IS NULL OR c.code ILIKE v_pat OR COALESCE(p.name, '') ILIKE v_pat
        OR COALESCE(pr.full_name, '') ILIKE v_pat OR COALESCE(pr.email, '') ILIKE v_pat OR c.id::text ILIKE v_pat
  ),
  filt AS (
    SELECT * FROM base
     WHERE v_status = 'all'
        OR (v_status = 'paused' AND state IN ('held', 'paused'))
        OR state = v_status
  ),
  paged AS (
    SELECT f.*, row_number() OVER (ORDER BY (f.state = 'active') DESC, f.created_at DESC, f.id) AS rn FROM filt f
  ),
  page AS (SELECT * FROM paged WHERE rn > v_off AND rn <= v_off + v_ps),
  tx AS (
    SELECT t.coupon_id,
           count(*) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid') AS sales,
           count(DISTINCT lower(btrim(t.customer_email))) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid' AND COALESCE(btrim(t.customer_email), '') <> '') AS buyers,
           COALESCE(sum(t.discount_amount) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid'), 0) AS discount,
           COALESCE(sum(t.amount) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid'), 0) AS gross,
           count(*) FILTER (WHERE app_private.tx_sale_group(t.status) = 'pending') AS open_reservations
      FROM public.transactions t
     WHERE t.coupon_id IN (SELECT id FROM page) AND NOT COALESCE(t.is_simulated, false)
     GROUP BY t.coupon_id
  ),
  all_tx AS (
    SELECT count(*) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid') AS sales,
           count(DISTINCT lower(btrim(t.customer_email))) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid' AND COALESCE(btrim(t.customer_email), '') <> '') AS buyers,
           COALESCE(sum(t.discount_amount) FILTER (WHERE app_private.tx_sale_group(t.status) = 'paid'), 0) AS discount
      FROM public.transactions t
     WHERE t.coupon_id IN (SELECT id FROM base) AND NOT COALESCE(t.is_simulated, false)
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'state', p.state, 'discount_type', p.discount_type, 'discount_value', p.discount_value,
        'apply_to_bumps', p.apply_to_bumps, 'max_uses', p.max_uses, 'current_uses', p.current_uses, 'is_active', p.is_active,
        'expires_at', p.expires_at, 'created_at', p.created_at, 'hold_reason', p.admin_hold_reason, 'hold_at', p.admin_hold_at,
        'product_id', p.product_id, 'product_name', p.product_name, 'product_deleted', COALESCE(p.product_deleted, false),
        'seller_user_id', p.user_id, 'seller_name', p.seller_name, 'seller_email', p.seller_email,
        'sales', COALESCE(x.sales, 0), 'buyers', COALESCE(x.buyers, 0), 'discount', COALESCE(x.discount, 0), 'gross', COALESCE(x.gross, 0),
        'open_reservations', COALESCE(x.open_reservations, 0), 'zeroes_price', p.zeroes_price
      ) ORDER BY p.rn) FROM page p LEFT JOIN tx x ON x.coupon_id = p.id), '[]'::jsonb),
    'total', (SELECT count(*) FROM filt),
    'summary', (SELECT jsonb_build_object(
        'all', count(*),
        'active', count(*) FILTER (WHERE state = 'active'),
        'paused', count(*) FILTER (WHERE state IN ('held', 'paused')),
        'expired', count(*) FILTER (WHERE state = 'expired'),
        'exhausted', count(*) FILTER (WHERE state = 'exhausted'),
        'held', count(*) FILTER (WHERE state = 'held'),
        -- cupom de 100% no ar: entrega o produto de graça
        'full_discount', count(*) FILTER (WHERE state = 'active' AND discount_type = 'percentage' AND discount_value >= 100),
        -- cupom no ar que derruba o preço para R$ 0,01: 100% ou valor fixo que cobre o preço (bug 19)
        'zero_price', count(*) FILTER (WHERE state = 'active' AND zeroes_price),
        'sales', (SELECT sales FROM all_tx), 'buyers', (SELECT buyers FROM all_tx), 'discount', (SELECT discount FROM all_tx)
      ) FROM base),
    'generated_at', now())
  INTO v_out;
  RETURN v_out;
END
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_coupon_detail(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _c public.coupons%ROWTYPE;
  _p public.products%ROWTYPE;
  _pr public.profiles%ROWTYPE;
  _state text;
BEGIN
  PERFORM app_private.assert_admin();
  SELECT * INTO _c FROM public.coupons WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'cupom não encontrado'; END IF;
  SELECT * INTO _p FROM public.products WHERE id = _c.product_id;
  SELECT * INTO _pr FROM public.profiles WHERE user_id = _c.user_id;
  -- a mesma ordem que o seller vê (couponMeta.ts): equipe > expirado > esgotado > pausado
  _state := CASE WHEN _c.admin_hold_at IS NOT NULL THEN 'held'
                 WHEN _c.expires_at IS NOT NULL AND _c.expires_at < now() THEN 'expired'
                 WHEN _c.max_uses IS NOT NULL AND _c.current_uses >= _c.max_uses THEN 'exhausted'
                 WHEN NOT _c.is_active THEN 'paused'
                 ELSE 'active' END;

  RETURN jsonb_build_object(
    'coupon', jsonb_build_object(
      'id', _c.id, 'code', _c.code, 'state', _state, 'discount_type', _c.discount_type, 'discount_value', _c.discount_value,
      'apply_to_bumps', _c.apply_to_bumps, 'max_uses', _c.max_uses, 'current_uses', _c.current_uses, 'is_active', _c.is_active,
      'expires_at', _c.expires_at, 'created_at', _c.created_at, 'hold_reason', _c.admin_hold_reason, 'hold_at', _c.admin_hold_at,
      'zeroes_price', app_private.coupon_zeroes_price(_c.discount_type, _c.discount_value, _c.product_id, _c.user_id),
      -- produtos no ar do seller que o cupom derruba para R$ 0,01 (o do cupom, ou todos se vale para todos)
      'zeroed_products', (SELECT count(*) FROM public.products p WHERE p.user_id = _c.user_id AND p.status = 'active' AND p.deleted_at IS NULL
                             AND (_c.product_id IS NULL OR p.id = _c.product_id)
                             AND (( _c.discount_type = 'percentage' AND _c.discount_value >= 100) OR (_c.discount_type <> 'percentage' AND _c.discount_value >= p.price - 0.01)))),
    'product', CASE WHEN _c.product_id IS NULL THEN NULL
                    ELSE jsonb_build_object('id', _c.product_id, 'name', _p.name, 'price', _p.price, 'deleted', _p.id IS NULL OR _p.deleted_at IS NOT NULL) END,
    'seller', jsonb_build_object('user_id', _c.user_id, 'name', COALESCE(NULLIF(_pr.full_name, ''), _pr.email, 'Seller sem nome'), 'email', _pr.email, 'account_status', _pr.account_status),
    -- venda simulada fica fora de todos os números (igual à lista); só é contada à parte
    'stats', (SELECT jsonb_build_object(
        'sales', count(*) FILTER (WHERE NOT t.sim AND t.grp = 'paid'),
        'buyers', count(DISTINCT lower(btrim(t.customer_email))) FILTER (WHERE NOT t.sim AND t.grp = 'paid' AND COALESCE(btrim(t.customer_email), '') <> ''),
        'discount', COALESCE(sum(t.discount_amount) FILTER (WHERE NOT t.sim AND t.grp = 'paid'), 0),
        'gross', COALESCE(sum(t.amount) FILTER (WHERE NOT t.sim AND t.grp = 'paid'), 0),
        'refunds', count(*) FILTER (WHERE NOT t.sim AND app_private.tx_refund_value(t.status, t.amount, t.refunded_amount) > 0),
        'chargebacks', count(*) FILTER (WHERE NOT t.sim AND t.grp = 'chargeback'),
        'open_reservations', count(*) FILTER (WHERE NOT t.sim AND t.grp = 'pending'),
        'lost', count(*) FILTER (WHERE NOT t.sim AND t.grp = 'failed'),
        'simulated', count(*) FILTER (WHERE t.sim)
      ) FROM (SELECT t0.*, COALESCE(t0.is_simulated, false) AS sim, app_private.tx_sale_group(t0.status) AS grp FROM public.transactions t0 WHERE t0.coupon_id = _id) t),
    'sales', COALESCE((
      SELECT jsonb_agg(s ORDER BY s.created_at DESC) FROM (
        SELECT t.id, t.status, t.amount, COALESCE(t.discount_amount, 0) AS discount_amount, t.payment_method, t.created_at,
               NULLIF(btrim(COALESCE(t.customer_name, '')), '') AS buyer_name, NULLIF(btrim(COALESCE(t.customer_email, '')), '') AS buyer_email,
               COALESCE(t.is_simulated, false) AS simulated
          FROM public.transactions t WHERE t.coupon_id = _id
         ORDER BY t.created_at DESC LIMIT 50) s), '[]'::jsonb),
    'history', COALESCE((
      SELECT jsonb_agg(h ORDER BY h.created_at DESC) FROM (
        SELECT a.id, a.action, a.created_at, a.details, NULLIF(COALESCE(ap.full_name, ap.email), '') AS admin_name
          FROM public.audit_logs a LEFT JOIN public.profiles ap ON ap.user_id = a.admin_user_id
         WHERE a.entity_type = 'coupon' AND a.entity_id = _id::text
         ORDER BY a.created_at DESC LIMIT 20) h), '[]'::jsonb)
  );
END
$function$;
