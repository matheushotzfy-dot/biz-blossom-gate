-- Links de pagamento do seller: o filtro "Todos" deixa de trazer os arquivados.
--
-- Antes, `_status = 'all'` devolvia tudo, inclusive os links arquivados. Como o banco não deixa apagar link que
-- tem histórico (payment_link_events), todo link "removido" vira arquivado e ficava para sempre na lista
-- principal. Agora "Todos" = todos os que não foram arquivados; os arquivados continuam no filtro "Arquivados".
-- O JSON ganha a chave `archived` (quantos estão arquivados), para a tela mostrar "N de M" só com os links vivos.
-- Mesma assinatura, mesmas permissões, só leitura. A tela funciona com a versão antiga e com esta.
--
-- Como testar (transação desfeita, como o seller):
--   BEGIN;
--   SET LOCAL ROLE authenticated;
--   SELECT set_config('request.jwt.claims', json_build_object('sub', '<id de um seller com link arquivado>', 'role', 'authenticated')::text, true);
--   SELECT jsonb_array_length(r->'items') AS itens, r->>'filtered_total' AS filtrados, r->>'total' AS total, r->>'archived' AS arquivados
--     FROM public.get_my_payment_links_page(NULL, 'all', 1, 50) r;        -- nenhum item com archived_at
--   SELECT r->>'filtered_total' FROM public.get_my_payment_links_page(NULL, 'archived', 1, 50) r;  -- = arquivados
--   ROLLBACK;
CREATE OR REPLACE FUNCTION app_private.get_my_payment_links_page(
  _search text DEFAULT NULL,
  _status text DEFAULT 'all',
  _page integer DEFAULT 1,
  _page_size integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_page integer := GREATEST(COALESCE(_page, 1), 1);
  v_page_size integer := LEAST(GREATEST(COALESCE(_page_size, 20), 1), 50);
  v_status text := COALESCE(_status, 'all');
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF v_status NOT IN ('all', 'active', 'paused', 'blocked', 'review', 'archived', 'expired') THEN
    RAISE EXCEPTION 'invalid status filter';
  END IF;

  WITH mine AS (
    SELECT p.*
    FROM public.payment_links p
    WHERE p.user_id = v_user_id
      AND (
        NULLIF(btrim(COALESCE(_search, '')), '') IS NULL
        OR p.title ILIKE '%' || btrim(_search) || '%'
        OR p.slug ILIKE '%' || btrim(_search) || '%'
      )
      AND (
        (v_status = 'all' AND p.archived_at IS NULL)
        OR (v_status = 'active' AND p.is_active AND p.archived_at IS NULL AND p.admin_status = 'clear' AND (p.expires_at IS NULL OR p.expires_at > now()) AND (p.max_uses IS NULL OR p.current_uses < p.max_uses))
        OR (v_status = 'paused' AND NOT p.is_active AND p.archived_at IS NULL)
        OR (v_status = 'blocked' AND p.admin_status = 'blocked' AND p.archived_at IS NULL)
        OR (v_status = 'review' AND p.admin_status = 'review' AND p.archived_at IS NULL)
        OR (v_status = 'archived' AND p.archived_at IS NOT NULL)
        OR (v_status = 'expired' AND p.archived_at IS NULL AND (p.expires_at <= now() OR (p.max_uses IS NOT NULL AND p.current_uses >= p.max_uses)))
      )
  ), paged AS (
    SELECT *
    FROM mine
    ORDER BY created_at DESC, id
    LIMIT v_page_size OFFSET (v_page - 1) * v_page_size
  ), totals AS (
    SELECT
      count(*)::integer AS total,
      count(*) FILTER (WHERE archived_at IS NOT NULL)::integer AS archived,
      COALESCE(sum(total_revenue), 0)::numeric AS revenue,
      COALESCE(sum(clicks), 0)::bigint AS clicks,
      COALESCE(sum(current_uses), 0)::bigint AS uses,
      count(*) FILTER (
        WHERE is_active AND archived_at IS NULL AND admin_status = 'clear'
          AND (expires_at IS NULL OR expires_at > now())
          AND (max_uses IS NULL OR current_uses < max_uses)
      )::integer AS active
    FROM public.payment_links
    WHERE user_id = v_user_id
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged) ORDER BY created_at DESC, id) FROM paged), '[]'::jsonb),
    'filtered_total', (SELECT count(*) FROM mine),
    'total', totals.total,
    'archived', totals.archived,
    'revenue', totals.revenue,
    'clicks', totals.clicks,
    'uses', totals.uses,
    'active', totals.active
  )
  INTO v_result
  FROM totals;

  RETURN COALESCE(v_result, jsonb_build_object('items', '[]'::jsonb, 'filtered_total', 0, 'total', 0, 'archived', 0, 'revenue', 0, 'clicks', 0, 'uses', 0, 'active', 0));
END;
$$;

REVOKE ALL ON FUNCTION app_private.get_my_payment_links_page(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_my_payment_links_page(text, text, integer, integer) TO authenticated, service_role;
