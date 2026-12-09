-- Oferta depois da compra (upsell e downsell). O vendedor já configurava em Produto > Upsell, mas nenhuma tela mostrava.
-- A tela de pagamento aprovado e a /obrigado pedem a oferta pelo id da compra: só responde para venda paga dos
-- últimos 7 dias, de produto no ar, com upsell ligado e link https. Só devolve o que o comprador vai ver.
CREATE OR REPLACE FUNCTION app_private.get_post_purchase_offer(_transaction_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _p record;
BEGIN
  IF _transaction_id IS NULL THEN RETURN NULL; END IF;
  SELECT p.upsell_enabled, p.upsell_type, p.upsell_name, p.upsell_price, p.upsell_discount, p.upsell_url,
         p.downsell_enabled, p.downsell_url, p.downsell_price
    INTO _p
    FROM public.transactions t JOIN public.products p ON p.id = t.product_id
   WHERE t.id = _transaction_id AND t.status IN ('approved', 'paid', 'completed')
     AND t.created_at > now() - interval '7 days' AND NOT COALESCE(t.is_simulated, false)
     AND p.deleted_at IS NULL AND p.status = 'active';
  IF NOT FOUND OR NOT COALESCE(_p.upsell_enabled, false) OR COALESCE(_p.upsell_type, 'none') NOT IN ('page', 'popup')
     OR COALESCE(_p.upsell_url, '') !~* '^https://[^[:space:]]+$' OR length(_p.upsell_url) > 2000 THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'type', _p.upsell_type,
    'name', left(NULLIF(btrim(COALESCE(_p.upsell_name, '')), ''), 120),
    'price', CASE WHEN _p.upsell_price > 0 THEN _p.upsell_price END,
    'discount', CASE WHEN _p.upsell_discount BETWEEN 1 AND 90 THEN _p.upsell_discount END,
    'url', _p.upsell_url,
    'downsell', CASE WHEN COALESCE(_p.downsell_enabled, false) AND COALESCE(_p.downsell_url, '') ~* '^https://[^[:space:]]+$' AND length(_p.downsell_url) <= 2000
                     THEN jsonb_build_object('url', _p.downsell_url, 'price', CASE WHEN _p.downsell_price > 0 THEN _p.downsell_price END) END);
END $$;

CREATE OR REPLACE FUNCTION public.get_post_purchase_offer(_transaction_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_post_purchase_offer($1) $$;

REVOKE ALL ON FUNCTION app_private.get_post_purchase_offer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.get_post_purchase_offer(uuid) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_post_purchase_offer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_post_purchase_offer(uuid) TO anon, authenticated;
