-- Admin > Links de pagamento: link vencido e link esgotado deixam de contar como "Abertos" (revisão do admin,
-- 2026-12-25; rodada 6, item 1; relatório admin-06, bug B10).
-- Substitui inteira app_private.get_admin_payment_links_page (20261125110000). Mesma assinatura; a casca pública
-- (LANGUAGE sql, INVOKER) continua a mesma.
-- Como era: o grupo `active` (filtro e resumo) era "ligado, não arquivado, não bloqueado", então um link com
-- `expires_at` no passado ou com `current_uses >= max_uses` entrava em "Abertos", enquanto a tela o pintava de
-- "Vencido" ou "Esgotado" (linksModel.linkSituation).
-- Agora, na mesma ordem de precedência da tela (bloqueado > arquivado > pausado > vencido > esgotado > aberto):
--   active    = ligado, não arquivado, não bloqueado, não vencido e não esgotado (inclui "em revisão", que funciona)
--   expired   = NOVO: ligado, não arquivado, não bloqueado, com `expires_at <= now()`
--   exhausted = NOVO: ligado, não arquivado, não bloqueado, não vencido, com `max_uses > 0` e `current_uses >= max_uses`
--   paused, blocked, review, archived: iguais a antes.
-- `_status` aceita também 'expired' e 'exhausted'. O resumo ganha `summary.expired` e `summary.exhausted`.
-- `max_uses` 0 ou nulo é "sem limite", como na tela.

CREATE OR REPLACE FUNCTION app_private.get_admin_payment_links_page(
  _search text DEFAULT NULL::text,
  _status text DEFAULT 'all'::text,
  _billing_type text DEFAULT 'all'::text,
  _page integer DEFAULT 1,
  _page_size integer DEFAULT 50
) RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  result jsonb;
  v_size int := LEAST(GREATEST(COALESCE(_page_size, 50), 1), 100);
  v_page int := GREATEST(COALESCE(_page, 1), 1);
  v_like text := CASE WHEN NULLIF(trim(COALESCE(_search, '')), '') IS NULL THEN NULL
                      ELSE '%' || replace(replace(replace(trim(_search), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
  v_now timestamptz := now();
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'forbidden'; END IF;

  WITH base AS (
    SELECT p.*, pr.full_name AS seller_name, pr.email AS seller_email,
      CASE
        WHEN p.admin_status = 'blocked' THEN 'blocked'
        WHEN p.archived_at IS NOT NULL THEN 'archived'
        WHEN NOT p.is_active THEN 'paused'
        WHEN p.expires_at IS NOT NULL AND p.expires_at <= v_now THEN 'expired'
        WHEN COALESCE(p.max_uses, 0) > 0 AND p.current_uses >= p.max_uses THEN 'exhausted'
        ELSE 'active'
      END AS situation
    FROM public.payment_links p
    LEFT JOIN public.profiles pr ON pr.user_id = p.user_id
    WHERE (v_like IS NULL OR p.title ILIKE v_like OR p.slug ILIKE v_like OR COALESCE(pr.full_name, '') ILIKE v_like OR COALESCE(pr.email, '') ILIKE v_like)
      AND (_billing_type IS NULL OR _billing_type = 'all' OR p.billing_type = _billing_type)
  ), filtered AS (
    SELECT * FROM base b
    WHERE _status IS NULL OR _status = 'all'
       OR (_status = 'blocked'   AND b.admin_status = 'blocked')
       OR (_status = 'review'    AND b.admin_status = 'review')
       OR (_status = 'archived'  AND b.archived_at IS NOT NULL)
       OR (_status = 'active'    AND b.situation = 'active')
       OR (_status = 'paused'    AND b.situation = 'paused')
       OR (_status = 'expired'   AND b.situation = 'expired')
       OR (_status = 'exhausted' AND b.situation = 'exhausted')
  ), paged AS (
    SELECT f.*,
      (SELECT count(*) FROM public.transactions t WHERE t.payment_link_id = f.id AND t.status = 'pending') AS pending_count,
      (SELECT COALESCE(sum(t.net_amount), 0) FROM public.transactions t WHERE t.payment_link_id = f.id AND t.status IN ('approved', 'completed', 'paid')) AS net_revenue,
      (SELECT max(t.created_at) FROM public.transactions t WHERE t.payment_link_id = f.id) AS last_payment_at
    FROM filtered f
    ORDER BY f.created_at DESC, f.id
    LIMIT v_size OFFSET (v_page - 1) * v_size
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged) - 'situation' ORDER BY paged.created_at DESC, paged.id) FROM paged), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'summary', jsonb_build_object(
      'total',     (SELECT count(*) FROM base),
      'active',    (SELECT count(*) FROM base b WHERE b.situation = 'active'),
      'paused',    (SELECT count(*) FROM base b WHERE b.situation = 'paused'),
      'expired',   (SELECT count(*) FROM base b WHERE b.situation = 'expired'),
      'exhausted', (SELECT count(*) FROM base b WHERE b.situation = 'exhausted'),
      'blocked',   (SELECT count(*) FROM base b WHERE b.admin_status = 'blocked'),
      'review',    (SELECT count(*) FROM base b WHERE b.admin_status = 'review'),
      'archived',  (SELECT count(*) FROM base b WHERE b.archived_at IS NOT NULL),
      'net_revenue', (SELECT COALESCE(sum(t.net_amount), 0) FROM public.transactions t WHERE t.payment_link_id IN (SELECT id FROM base) AND t.status IN ('approved', 'completed', 'paid'))
    )
  ) INTO result;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.get_admin_payment_links_page(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_payment_links_page(text, text, text, integer, integer) TO authenticated, service_role;
