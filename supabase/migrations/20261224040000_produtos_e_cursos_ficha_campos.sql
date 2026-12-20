-- Produtos e Cursos: campos novos na lista e nas fichas, e as contas de venda iguais nas telas
-- (revisão do admin, 2026-12-24; rodada 5, itens 5 e 6; relatório admin-10, bugs 7, 12 e 21).
-- Substitui inteiras get_admin_products_page, get_admin_product_detail (20261125170000) e get_admin_course_detail
-- (20261125190000). Mesmas assinaturas; todas as chaves de antes continuam, só entram chaves novas.
-- Como era / agora:
--   * lista e ficha de produto não traziam `approved_at` (coluna da 20261220010000): agora trazem.
--   * a ficha só dizia upsell_enabled/downsell_enabled: agora traz `product.upsell` {enabled, type, name, price,
--     discount, url, shown} e `product.downsell` {enabled, name (sempre nulo: o downsell não tem nome gravado),
--     price, delay, url, shown}; `shown` é a mesma regra da oferta pós-compra (ligado, tipo page/popup, link https
--     de até 2.000 caracteres, produto no ar); os dois vêm nulos quando nada foi configurado.
--   * bug 21: Pix/Cartão/Boleto vinham só do produto; agora a ficha traz também `product.account_methods` (o que a
--     conta pode vender) e `product.buyer_methods` (produto E conta: o que o comprador vê).
--   * bug 12: "Vendas por afiliados" contava venda estornada; `affiliate.sales`/`commission` agora só `approved`
--     (igual à aba Afiliados) e entram `affiliate.refunded_sales` e `affiliate.reversed_commission`.
--   * bug 7 (parte de Produtos): chargeback contava só o status `chargeback`; agora conta também `chargedback` e
--     `charged_back`; reembolso conta o valor gravado ou, se a venda está `refunded` sem valor, a venda inteira;
--     "aguardando" e "recusadas" usam a mesma lista do resto; lista e ficha ganham `ever_paid` (já foi paga:
--     vendas + reembolsadas inteiras + chargebacks), para a aprovação ser ever_paid ÷ attempts.
--     As definições ficam em app_private.tx_sale_group / tx_refund_value (as mesmas da 050000 e da 060000).
--   * ficha do curso: cada aula traz `drip_days` (0 = liberada na hora) e `is_free` (já vinha; nulo vira false).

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

CREATE OR REPLACE FUNCTION app_private.get_admin_products_page(_status text DEFAULT NULL::text, _class text DEFAULT NULL::text, _search text DEFAULT NULL::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text := COALESCE(NULLIF(btrim(COALESCE(_status, '')), ''), 'live');
  v_class  text := NULLIF(btrim(COALESCE(_class, '')), '');
  v_q      text := NULLIF(btrim(COALESCE(_search, '')), '');
  v_pat    text;
  v_ps     int  := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_off    int  := (GREATEST(COALESCE(_page, 1), 1) - 1) * LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_out    jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  IF v_status NOT IN ('live', 'active', 'pending_review', 'draft', 'inactive', 'deleted') THEN RAISE EXCEPTION 'filtro inválido'; END IF;
  IF v_class = 'all' THEN v_class := NULL; END IF;
  IF v_class IS NOT NULL AND v_class NOT IN ('white', 'gray', 'black') THEN RAISE EXCEPTION 'classificação inválida'; END IF;
  IF v_q IS NOT NULL THEN
    IF length(v_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
    v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH base AS (
    SELECT p.*, pr.full_name AS seller_name, pr.email AS seller_email
      FROM public.products p
      LEFT JOIN public.profiles pr ON pr.user_id = p.user_id
     WHERE v_q IS NULL OR p.name ILIKE v_pat OR pr.full_name ILIKE v_pat OR pr.email ILIKE v_pat OR p.id::text ILIKE v_pat
  ),
  -- in_class: respeita a classificação escolhida, mostra todas as situações (alimenta os números das abas de situação)
  in_class AS (SELECT * FROM base WHERE v_class IS NULL OR classification = v_class),
  -- in_status: respeita a situação escolhida, mostra todas as classificações (alimenta os números do filtro de classificação)
  in_status AS (
    SELECT * FROM base
     WHERE (v_status = 'live' AND deleted_at IS NULL)
        OR (v_status = 'deleted' AND deleted_at IS NOT NULL)
        OR (v_status NOT IN ('live', 'deleted') AND deleted_at IS NULL AND status = v_status)
  ),
  filt AS (SELECT * FROM in_status WHERE v_class IS NULL OR classification = v_class),
  paged AS (
    SELECT f.*, row_number() OVER (ORDER BY (f.status = 'pending_review' AND f.deleted_at IS NULL) DESC,
                      CASE WHEN f.status = 'pending_review' AND f.deleted_at IS NULL THEN f.created_at END ASC NULLS LAST, f.created_at DESC, f.id) AS rn
      FROM filt f
  )
  SELECT jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', x.id, 'name', x.name, 'description', left(COALESCE(x.description, ''), 240), 'price', x.price, 'status', x.status,
        'classification', x.classification, 'rejection_reason', x.rejection_reason, 'image_url', x.image_url, 'checkout_url', x.checkout_url,
        'created_at', x.created_at, 'updated_at', x.updated_at, 'deleted_at', x.deleted_at, 'approved_at', x.approved_at,
        'seller_user_id', x.user_id, 'seller_name', x.seller_name, 'seller_email', x.seller_email,
        'attempts', COALESCE(s.attempts, 0), 'sales', COALESCE(s.sales, 0), 'gross', COALESCE(s.gross, 0),
        'refunds', COALESCE(s.refunds, 0), 'refunded', COALESCE(s.refunded, 0), 'chargebacks', COALESCE(s.chargebacks, 0),
        'ever_paid', COALESCE(s.ever_paid, 0)
      ) ORDER BY x.rn)
      FROM paged x
      LEFT JOIN LATERAL (
        SELECT count(*) AS attempts,
               count(*) FILTER (WHERE t.grp = 'paid') AS sales,
               COALESCE(sum(t.amount) FILTER (WHERE t.grp = 'paid'), 0) AS gross,
               count(*) FILTER (WHERE t.refund_value > 0) AS refunds,
               COALESCE(sum(t.refund_value), 0) AS refunded,
               count(*) FILTER (WHERE t.grp = 'chargeback') AS chargebacks,
               count(*) FILTER (WHERE t.grp IN ('paid', 'refunded', 'chargeback')) AS ever_paid
          FROM (SELECT t0.amount, app_private.tx_sale_group(t0.status) AS grp,
                       app_private.tx_refund_value(t0.status, t0.amount, t0.refunded_amount) AS refund_value
                  FROM public.transactions t0
                 WHERE t0.product_id = x.id AND NOT COALESCE(t0.is_simulated, false)) t
      ) s ON true
      WHERE x.rn > v_off AND x.rn <= v_off + v_ps
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM filt),
    'summary', jsonb_build_object(
      'live', (SELECT count(*) FROM in_class WHERE deleted_at IS NULL),
      'pending_review', (SELECT count(*) FROM in_class WHERE deleted_at IS NULL AND status = 'pending_review'),
      'active', (SELECT count(*) FROM in_class WHERE deleted_at IS NULL AND status = 'active'),
      'draft', (SELECT count(*) FROM in_class WHERE deleted_at IS NULL AND status = 'draft'),
      'inactive', (SELECT count(*) FROM in_class WHERE deleted_at IS NULL AND status = 'inactive'),
      'deleted', (SELECT count(*) FROM in_class WHERE deleted_at IS NOT NULL)
    ),
    'class_counts', jsonb_build_object(
      'all', (SELECT count(*) FROM in_status),
      'white', (SELECT count(*) FROM in_status WHERE classification = 'white'),
      'gray', (SELECT count(*) FROM in_status WHERE classification = 'gray'),
      'black', (SELECT count(*) FROM in_status WHERE classification = 'black')
    ),
    'generated_at', now()
  ) INTO v_out;
  RETURN v_out;
END $function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_product_detail(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _p public.products%ROWTYPE;
  _pr public.profiles%ROWTYPE;
  _doc text;
  _up_shown boolean;
BEGIN
  PERFORM app_private.assert_admin();
  SELECT * INTO _p FROM public.products WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'produto não encontrado'; END IF;
  SELECT * INTO _pr FROM public.profiles WHERE user_id = _p.user_id;
  _doc := regexp_replace(COALESCE(_pr.document_number, ''), '\D', '', 'g');
  -- a mesma regra de get_post_purchase_offer (20261209010000): o comprador só vê a oferta se ela passar por isto
  _up_shown := COALESCE(_p.upsell_enabled, false) AND COALESCE(_p.upsell_type, 'none') IN ('page', 'popup')
               AND COALESCE(_p.upsell_url, '') ~* '^https://[^[:space:]]+$' AND length(_p.upsell_url) <= 2000
               AND _p.status = 'active' AND _p.deleted_at IS NULL;

  RETURN jsonb_build_object(
    'product', jsonb_build_object(
      'id', _p.id, 'name', _p.name, 'description', _p.description, 'price', _p.price, 'status', _p.status, 'classification', _p.classification,
      'rejection_reason', _p.rejection_reason, 'image_url', _p.image_url, 'checkout_url', _p.checkout_url, 'page_url', _p.page_url,
      'created_at', _p.created_at, 'updated_at', _p.updated_at, 'deleted_at', _p.deleted_at, 'delivery_type', _p.delivery_type,
      'pix', COALESCE(_p.checkout_pix_enabled, false), 'card', COALESCE(_p.checkout_credit_card_enabled, false), 'boleto', COALESCE(_p.checkout_boleto_enabled, false),
      'timer', CASE WHEN COALESCE(_p.checkout_timer_enabled, false) THEN _p.checkout_timer_minutes ELSE NULL END,
      'guarantee', COALESCE(_p.checkout_guarantee_enabled, false), 'address_required', COALESCE(_p.checkout_address_required, false),
      'affiliate_enabled', _p.affiliate_enabled, 'affiliate_commission', _p.affiliate_commission,
      'co_production_enabled', _p.co_production_enabled, 'upsell_enabled', _p.upsell_enabled, 'downsell_enabled', _p.downsell_enabled,
      'approved_at', _p.approved_at,
      -- o que a conta deixa vender (profiles) e o que o comprador vê de fato (produto E conta)
      'account_methods', jsonb_build_object('pix', COALESCE(_pr.pix_enabled, false), 'card', COALESCE(_pr.credit_card_enabled, false), 'boleto', COALESCE(_pr.boleto_enabled, false)),
      'buyer_methods', jsonb_build_object(
        'pix', COALESCE(_p.checkout_pix_enabled, false) AND COALESCE(_pr.pix_enabled, false),
        'card', COALESCE(_p.checkout_credit_card_enabled, false) AND COALESCE(_pr.credit_card_enabled, false),
        'boleto', COALESCE(_p.checkout_boleto_enabled, false) AND COALESCE(_pr.boleto_enabled, false)),
      'upsell', CASE WHEN COALESCE(_p.upsell_enabled, false) OR NULLIF(btrim(COALESCE(_p.upsell_url, '')), '') IS NOT NULL THEN jsonb_build_object(
        'enabled', COALESCE(_p.upsell_enabled, false), 'type', _p.upsell_type,
        'name', left(NULLIF(btrim(COALESCE(_p.upsell_name, '')), ''), 120),
        'price', CASE WHEN _p.upsell_price > 0 THEN _p.upsell_price END,
        'discount', CASE WHEN _p.upsell_discount BETWEEN 1 AND 90 THEN _p.upsell_discount END,
        'url', NULLIF(btrim(COALESCE(_p.upsell_url, '')), ''), 'shown', _up_shown) END,
      'downsell', CASE WHEN COALESCE(_p.downsell_enabled, false) OR NULLIF(btrim(COALESCE(_p.downsell_url, '')), '') IS NOT NULL THEN jsonb_build_object(
        'enabled', COALESCE(_p.downsell_enabled, false), 'name', NULL::text,
        'price', CASE WHEN _p.downsell_price > 0 THEN _p.downsell_price END,
        'delay', _p.downsell_delay,
        'url', NULLIF(btrim(COALESCE(_p.downsell_url, '')), ''),
        'shown', _up_shown AND COALESCE(_p.downsell_enabled, false) AND COALESCE(_p.downsell_url, '') ~* '^https://[^[:space:]]+$' AND length(_p.downsell_url) <= 2000) END
    ),
    'seller', jsonb_build_object(
      'user_id', _p.user_id, 'name', _pr.full_name, 'email', _pr.email, 'phone', _pr.phone,
      'document_masked', CASE WHEN length(_doc) >= 4 THEN repeat('•', greatest(length(_doc) - 4, 0)) || right(_doc, 4) ELSE NULL END,
      'account_status', _pr.account_status,
      'products_total', (SELECT count(*) FROM public.products WHERE user_id = _p.user_id AND deleted_at IS NULL)
    ),
    'stats', (
      SELECT jsonb_build_object(
        'attempts', count(*),
        'sales', count(*) FILTER (WHERE t.grp = 'paid'),
        'gross', COALESCE(sum(t.amount) FILTER (WHERE t.grp = 'paid'), 0),
        'net', COALESCE(sum(t.net_amount) FILTER (WHERE t.grp = 'paid'), 0),
        'fees', COALESCE(sum(t.fee_amount) FILTER (WHERE t.grp = 'paid'), 0),
        'pending', count(*) FILTER (WHERE t.grp = 'pending'),
        'failed', count(*) FILTER (WHERE t.grp = 'failed'),
        'refunds', count(*) FILTER (WHERE t.refund_value > 0),
        'refunded', COALESCE(sum(t.refund_value), 0),
        'chargebacks', count(*) FILTER (WHERE t.grp = 'chargeback'),
        'chargeback_amount', COALESCE(sum(t.amount) FILTER (WHERE t.grp = 'chargeback'), 0),
        'ever_paid', count(*) FILTER (WHERE t.grp IN ('paid', 'refunded', 'chargeback'))
      )
      FROM (SELECT t0.amount, t0.net_amount, t0.fee_amount, app_private.tx_sale_group(t0.status) AS grp,
                   app_private.tx_refund_value(t0.status, t0.amount, t0.refunded_amount) AS refund_value
              FROM public.transactions t0 WHERE t0.product_id = _id AND NOT COALESCE(t0.is_simulated, false)) t
    ),
    'methods', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('method', m.method, 'count', m.n, 'gross', m.g) ORDER BY m.g DESC)
      FROM (SELECT COALESCE(t.payment_method, 'outro') AS method, count(*) AS n, sum(t.amount) AS g
              FROM public.transactions t
             WHERE t.product_id = _id AND NOT COALESCE(t.is_simulated, false) AND app_private.tx_sale_group(t.status) = 'paid'
             GROUP BY 1) m
    ), '[]'::jsonb),
    'recent_sales', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'status', r.status, 'payment_method', r.payment_method,
                                          'created_at', r.created_at, 'buyer', split_part(btrim(COALESCE(r.customer_name, '')), ' ', 1)) ORDER BY r.created_at DESC)
      FROM (SELECT t.* FROM public.transactions t WHERE t.product_id = _id AND NOT COALESCE(t.is_simulated, false) ORDER BY t.created_at DESC LIMIT 12) r
    ), '[]'::jsonb),
    'bumps', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', bp.name, 'price', bp.price, 'is_active', b.is_active) ORDER BY b.sort_order, b.created_at)
      FROM public.order_bumps b LEFT JOIN public.products bp ON bp.id = b.bump_product_id WHERE b.product_id = _id
    ), '[]'::jsonb),
    'disputes', jsonb_build_object(
      'total', (SELECT count(*) FROM public.disputes d JOIN public.transactions t ON t.id = d.transaction_id WHERE t.product_id = _id),
      'open', (SELECT count(*) FROM public.disputes d JOIN public.transactions t ON t.id = d.transaction_id WHERE t.product_id = _id AND d.status IN ('open', 'in_review')),
      'amount', COALESCE((SELECT sum(d.amount) FROM public.disputes d JOIN public.transactions t ON t.id = d.transaction_id WHERE t.product_id = _id), 0),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', q.id, 'type', q.type, 'status', q.status, 'amount', q.amount, 'created_at', q.created_at) ORDER BY q.created_at DESC)
        FROM (SELECT d.* FROM public.disputes d JOIN public.transactions t ON t.id = d.transaction_id WHERE t.product_id = _id ORDER BY d.created_at DESC LIMIT 8) q
      ), '[]'::jsonb)
    ),
    -- igual à aba Afiliados: venda estornada sai da conta e aparece à parte
    'affiliate', jsonb_build_object(
      'sales', (SELECT count(*) FROM public.affiliate_sales WHERE product_id = _id AND status = 'approved'),
      'commission', COALESCE((SELECT sum(commission_amount) FROM public.affiliate_sales WHERE product_id = _id AND status = 'approved'), 0),
      'refunded_sales', (SELECT count(*) FROM public.affiliate_sales WHERE product_id = _id AND status = 'refunded'),
      'reversed_commission', COALESCE((SELECT sum(commission_amount) FROM public.affiliate_sales WHERE product_id = _id AND status = 'refunded'), 0)
    ),
    'courses', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'is_published', c.is_published) ORDER BY c.created_at) FROM public.courses c WHERE c.product_id = _id), '[]'::jsonb),
    'history', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'details', h.details, 'created_at', h.created_at,
                                          'admin_name', COALESCE(NULLIF(btrim(a.full_name), ''), a.email)) ORDER BY h.created_at DESC)
      FROM (SELECT * FROM public.audit_logs WHERE entity_type = 'product' AND entity_id = _id::text ORDER BY created_at DESC LIMIT 20) h
      LEFT JOIN public.profiles a ON a.user_id = h.admin_user_id
    ), '[]'::jsonb)
  );
END $function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_course_detail(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _c public.courses%ROWTYPE;
  _p public.products%ROWTYPE;
  _pr public.profiles%ROWTYPE;
BEGIN
  PERFORM app_private.assert_admin();
  SELECT * INTO _c FROM public.courses WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'curso não encontrado'; END IF;
  SELECT * INTO _p FROM public.products WHERE id = _c.product_id;
  SELECT * INTO _pr FROM public.profiles WHERE user_id = _c.user_id;

  RETURN jsonb_build_object(
    'course', jsonb_build_object(
      'id', _c.id, 'title', _c.title, 'description', left(COALESCE(_c.description, ''), 600), 'category', _c.category, 'thumbnail_url', _c.thumbnail_url,
      'is_published', _c.is_published, 'hold_reason', _c.admin_hold_reason, 'hold_at', _c.admin_hold_at, 'created_at', _c.created_at, 'updated_at', _c.updated_at),
    'product', CASE WHEN _p.id IS NULL THEN NULL ELSE jsonb_build_object('id', _p.id, 'name', _p.name, 'status', _p.status, 'deleted', _p.deleted_at IS NOT NULL) END,
    'seller', jsonb_build_object('user_id', _c.user_id, 'name', COALESCE(NULLIF(_pr.full_name, ''), _pr.email, 'Seller sem nome'), 'email', _pr.email, 'account_status', _pr.account_status),
    'stats', jsonb_build_object(
      'modules', (SELECT count(*) FROM public.modules WHERE course_id = _id),
      'lessons', (SELECT count(*) FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id),
      'minutes', (SELECT COALESCE(sum(l.duration_minutes), 0) FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id),
      'free_lessons', (SELECT count(*) FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id AND l.is_free),
      'without_video', (SELECT count(*) FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id AND COALESCE(btrim(l.video_url), '') = ''),
      'students', (SELECT count(*) FROM public.user_access WHERE course_id = _id AND status = 'active'),
      'revoked', (SELECT count(*) FROM public.user_access WHERE course_id = _id AND status <> 'active'),
      'with_progress', (SELECT count(DISTINCT up.user_id) FROM public.user_progress up JOIN public.lessons l ON l.id = up.lesson_id JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id),
      'active_7d', (SELECT count(DISTINCT up.user_id) FROM public.user_progress up JOIN public.lessons l ON l.id = up.lesson_id JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id AND up.updated_at > now() - interval '7 days'),
      'certificates', (SELECT count(*) FROM public.certificates WHERE course_id = _id),
      'comments', (SELECT count(*) FROM public.lesson_comments lc JOIN public.lessons l ON l.id = lc.lesson_id JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _id)),
    'modules', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title,
        'lessons', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', l.id, 'title', l.title, 'minutes', l.duration_minutes, 'is_free', COALESCE(l.is_free, false), 'drip_days', COALESCE(l.drip_days, 0), 'video_url', NULLIF(btrim(COALESCE(l.video_url, '')), ''),
            'attachments', (SELECT count(*) FROM public.lesson_attachments la WHERE la.lesson_id = l.id)
          ) ORDER BY l.sort_order, l.created_at) FROM public.lessons l WHERE l.module_id = m.id), '[]'::jsonb)
      ) ORDER BY m.sort_order, m.created_at)
      FROM public.modules m WHERE m.course_id = _id), '[]'::jsonb),
    'history', COALESCE((
      SELECT jsonb_agg(h ORDER BY h.created_at DESC) FROM (
        SELECT a.id, a.action, a.created_at, a.details, NULLIF(COALESCE(ap.full_name, ap.email), '') AS admin_name
          FROM public.audit_logs a LEFT JOIN public.profiles ap ON ap.user_id = a.admin_user_id
         WHERE a.entity_type = 'course' AND a.entity_id = _id::text
         ORDER BY a.created_at DESC LIMIT 20) h), '[]'::jsonb)
  );
END
$function$;
