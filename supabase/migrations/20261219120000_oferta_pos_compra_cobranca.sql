-- Oferta depois da compra com cobrança de verdade (upsell e downsell).
--
-- Até aqui `get_post_purchase_offer` só devolvia o link que o vendedor cadastrou em Produto > Upsell e a tela
-- abria esse link em outra aba: o servidor não sabia qual produto era a oferta nem quanto cobrar.
--
-- Regra nova: quando o link cadastrado é o checkout de OUTRO produto do mesmo vendedor (ativo, com preço),
-- a etapa vira cobrável. O servidor diz o produto, o preço e as formas liberadas:
--   preço = "preço da oferta" do vendedor quando é menor que o preço do produto; senão, o preço do produto
--           (a oferta nunca cobra mais que o checkout normal daquele produto);
--   list_price = preço normal do produto, só quando é maior que o da oferta (o "de" riscado nunca é inventado);
--   methods = formas ligadas no produto E liberadas na conta do vendedor.
-- Link de fora (página do vendedor, outra plataforma) continua como antes: a tela só abre o endereço.
--
-- A resposta antiga (type, name, price, discount, url, downsell) é mantida igual: tela antiga segue funcionando.
-- Entram `steps` (etapas cobráveis) e `taken` (ofertas desta venda que já viraram cobrança).
--
-- Para a função que vai CRIAR a cobrança (quando houver adquirente): chame
-- `app_private.resolve_post_purchase_charge(venda, etapa)` com service_role. Ela devolve vendedor, produto, preço
-- e a cobrança que já existe para aquela venda e etapa (para não cobrar duas vezes). A transação criada deve levar
-- `metadata.post_purchase = {"parent": "<id da venda>", "step": "upsell" | "downsell"}` e os dados do comprador da venda.

-- ───────── 1. Qual produto do vendedor o link aponta ─────────
CREATE OR REPLACE FUNCTION app_private.post_purchase_target(_seller uuid, _main_product uuid, _url text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT p.id
    FROM public.products p
   CROSS JOIN LATERAL (
     SELECT (regexp_match(COALESCE(_url, ''), '^https://[^/?#[:space:]]+/(?:pay|checkout)/([A-Za-z0-9_-]{1,64})/?(?:[?#][^[:space:]]*)?$'))[1] AS slug
   ) s
   CROSS JOIN LATERAL (
     SELECT regexp_replace(regexp_replace(btrim(COALESCE(p.checkout_url, '')), '[?#].*$', ''), '/+$', '') AS u
   ) c
   WHERE s.slug IS NOT NULL
     AND length(COALESCE(_url, '')) <= 2000
     AND p.user_id = _seller
     AND p.id <> _main_product
     AND p.status = 'active' AND p.deleted_at IS NULL AND p.price > 0
     AND (c.u = s.slug OR c.u = '/' || s.slug
          OR right(c.u, length(s.slug) + 5) = '/pay/' || s.slug
          OR right(c.u, length(s.slug) + 10) = '/checkout/' || s.slug)
   ORDER BY p.created_at
   LIMIT 1;
$$;

-- ───────── 2. Uma etapa cobrável (ou NULL) ─────────
CREATE OR REPLACE FUNCTION app_private.post_purchase_step(_transaction_id uuid, _step text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _t record;
  _p record;
  _url text;
  _offer_price numeric;
  _target uuid;
  _price numeric;
  _methods text[];
BEGIN
  IF _transaction_id IS NULL OR _step IS NULL OR _step NOT IN ('upsell', 'downsell') THEN RETURN NULL; END IF;

  SELECT t.user_id AS seller_id, t.product_id,
         p.upsell_enabled, p.upsell_type, p.upsell_price, p.upsell_url,
         p.downsell_enabled, p.downsell_url, p.downsell_price
    INTO _t
    FROM public.transactions t JOIN public.products p ON p.id = t.product_id
   WHERE t.id = _transaction_id AND t.status IN ('approved', 'paid', 'completed')
     AND t.created_at > now() - interval '7 days' AND NOT COALESCE(t.is_simulated, false)
     AND NOT (t.metadata ? 'post_purchase')            -- a venda de uma oferta não abre outra oferta
     AND p.deleted_at IS NULL AND p.status = 'active';
  IF NOT FOUND OR NOT COALESCE(_t.upsell_enabled, false) OR COALESCE(_t.upsell_type, 'none') NOT IN ('page', 'popup') THEN
    RETURN NULL;
  END IF;

  IF _step = 'upsell' THEN
    _url := _t.upsell_url; _offer_price := _t.upsell_price;
  ELSE
    IF NOT COALESCE(_t.downsell_enabled, false) THEN RETURN NULL; END IF;
    _url := _t.downsell_url; _offer_price := _t.downsell_price;
  END IF;

  _target := app_private.post_purchase_target(_t.seller_id, _t.product_id, _url);
  IF _target IS NULL THEN RETURN NULL; END IF;

  SELECT p.id, p.name, p.description, p.image_url, p.price,
         (COALESCE(p.checkout_pix_enabled, false) AND COALESCE(pr.pix_enabled, false)) AS pix,
         (COALESCE(p.checkout_credit_card_enabled, false) AND COALESCE(pr.credit_card_enabled, false)) AS card,
         (COALESCE(p.checkout_boleto_enabled, false) AND COALESCE(pr.boleto_enabled, false)) AS boleto
    INTO _p
    FROM public.products p JOIN public.profiles pr ON pr.user_id = p.user_id
   WHERE p.id = _target;
  IF NOT FOUND THEN RETURN NULL; END IF;

  _price := round((CASE WHEN _offer_price > 0 AND _offer_price < _p.price THEN _offer_price ELSE _p.price END)::numeric, 2);
  _methods := array_remove(ARRAY[
    CASE WHEN _p.pix THEN 'pix' END,
    CASE WHEN _p.card THEN 'credit_card' END,
    CASE WHEN _p.boleto THEN 'boleto' END]::text[], NULL);
  IF _price IS NULL OR _price <= 0 OR COALESCE(array_length(_methods, 1), 0) = 0 THEN RETURN NULL; END IF;

  RETURN jsonb_build_object(
    'kind', 'charge',
    'step', _step,
    'seller_id', _t.seller_id,
    'product_id', _p.id,
    'name', left(COALESCE(NULLIF(btrim(COALESCE(_p.name, '')), ''), 'Oferta'), 120),
    'description', left(NULLIF(btrim(COALESCE(_p.description, '')), ''), 600),
    'image_url', CASE WHEN COALESCE(_p.image_url, '') ~* '^https://[^[:space:]]+$' THEN _p.image_url END,
    'price', _price,
    'list_price', CASE WHEN _p.price > _price THEN round(_p.price::numeric, 2) END,
    'methods', to_jsonb(_methods),
    'url', _url);
END $$;

-- ───────── 3. Para a função que cria a cobrança (só service_role) ─────────
CREATE OR REPLACE FUNCTION app_private.resolve_post_purchase_charge(_transaction_id uuid, _step text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _offer jsonb;
  _existing jsonb;
BEGIN
  _offer := app_private.post_purchase_step(_transaction_id, _step);
  IF _offer IS NULL THEN RETURN NULL; END IF;
  -- Cobrança que já existe para esta venda e etapa: paga primeiro, depois a aberta mais nova.
  SELECT jsonb_build_object('transaction_id', c.id, 'status', c.status)
    INTO _existing
    FROM public.transactions c
   WHERE c.metadata ? 'post_purchase'
     AND c.metadata->'post_purchase'->>'parent' = _transaction_id::text
     AND c.metadata->'post_purchase'->>'step' = _step
     AND c.status IN ('approved', 'paid', 'completed', 'pending')
   ORDER BY (c.status <> 'pending') DESC, c.created_at DESC
   LIMIT 1;
  RETURN _offer || jsonb_build_object('existing', _existing);
END $$;

-- ───────── 4. O que a tela de confirmação lê ─────────
CREATE OR REPLACE FUNCTION app_private.get_post_purchase_offer(_transaction_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _p record;
  _taken jsonb;
BEGIN
  IF _transaction_id IS NULL THEN RETURN NULL; END IF;
  SELECT p.upsell_enabled, p.upsell_type, p.upsell_name, p.upsell_price, p.upsell_discount, p.upsell_url,
         p.downsell_enabled, p.downsell_url, p.downsell_price
    INTO _p
    FROM public.transactions t JOIN public.products p ON p.id = t.product_id
   WHERE t.id = _transaction_id AND t.status IN ('approved', 'paid', 'completed')
     AND t.created_at > now() - interval '7 days' AND NOT COALESCE(t.is_simulated, false)
     AND NOT (t.metadata ? 'post_purchase')
     AND p.deleted_at IS NULL AND p.status = 'active';
  IF NOT FOUND OR NOT COALESCE(_p.upsell_enabled, false) OR COALESCE(_p.upsell_type, 'none') NOT IN ('page', 'popup')
     OR COALESCE(_p.upsell_url, '') !~* '^https://[^[:space:]]+$' OR length(_p.upsell_url) > 2000 THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'step', c.metadata->'post_purchase'->>'step', 'transaction_id', c.id, 'status', c.status) ORDER BY c.created_at), '[]'::jsonb)
    INTO _taken
    FROM (
      SELECT id, status, metadata, created_at
        FROM public.transactions
       WHERE metadata ? 'post_purchase'
         AND metadata->'post_purchase'->>'parent' = _transaction_id::text
         AND status IN ('approved', 'paid', 'completed', 'pending')
         AND created_at > now() - interval '7 days'
       ORDER BY created_at DESC
       LIMIT 10
    ) c;

  RETURN jsonb_build_object(
    'type', _p.upsell_type,
    'name', left(NULLIF(btrim(COALESCE(_p.upsell_name, '')), ''), 120),
    'price', CASE WHEN _p.upsell_price > 0 THEN _p.upsell_price END,
    'discount', CASE WHEN _p.upsell_discount BETWEEN 1 AND 90 THEN _p.upsell_discount END,
    'url', _p.upsell_url,
    'downsell', CASE WHEN COALESCE(_p.downsell_enabled, false) AND COALESCE(_p.downsell_url, '') ~* '^https://[^[:space:]]+$' AND length(_p.downsell_url) <= 2000
                     THEN jsonb_build_object('url', _p.downsell_url, 'price', CASE WHEN _p.downsell_price > 0 THEN _p.downsell_price END) END,
    'steps', jsonb_strip_nulls(jsonb_build_object(
      'upsell', app_private.post_purchase_step(_transaction_id, 'upsell') - 'seller_id',
      'downsell', app_private.post_purchase_step(_transaction_id, 'downsell') - 'seller_id')),
    'taken', _taken);
END $$;

CREATE OR REPLACE FUNCTION public.get_post_purchase_offer(_transaction_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_post_purchase_offer($1) $$;

-- As ofertas pagas de uma venda são procuradas pelo id da venda guardado no metadata.
CREATE INDEX IF NOT EXISTS idx_transactions_post_purchase_parent
  ON public.transactions ((metadata->'post_purchase'->>'parent'))
  WHERE metadata ? 'post_purchase';

REVOKE ALL ON FUNCTION app_private.post_purchase_target(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.post_purchase_step(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.resolve_post_purchase_charge(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.resolve_post_purchase_charge(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION app_private.get_post_purchase_offer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.get_post_purchase_offer(uuid) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_post_purchase_offer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_post_purchase_offer(uuid) TO anon, authenticated;
