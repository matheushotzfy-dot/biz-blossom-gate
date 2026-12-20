-- Entregas: reprocessar várias entregas de uma vez pelo admin (revisão do admin, 2026-12-25; rodada 6, item 3).
-- NOVA app_private.admin_retry_checkout_deliveries(_ids uuid[], _reason text) + casca pública INVOKER de mesma
-- assinatura. Nada existente muda (admin_retry_checkout_delivery, de uma entrega, continua igual).
--
-- Regras:
--   * só admin (assert_admin), senha digitada nos últimos 10 min (assert_recent_auth), motivo de 5 a 500 caracteres;
--   * de 1 a 50 entregas por chamada (ids repetidos e nulos são ignorados; a ordem é a da lista);
--   * só entra quem está em aberto e com a venda paga e com curso no produto (a mesma situação `failed`/`pending`
--     da lista do admin, migration 20261225030000). As outras voltam como `skipped` com o motivo:
--     `delivered`, `revoked`, `no_payment`, `no_course`, ou `not_found` (id que não existe);
--   * cada entrega roda separada: um erro numa não desfaz as outras (volta `error` com a mensagem do servidor);
--   * auditoria: uma linha `checkout_delivery_retry` por entrega tentada (igual à de uma entrega, com `reason` e
--     `batch_id` no detalhe) e uma `checkout_delivery_retry_batch` (entity_type `checkout_delivery`, entity_id =
--     batch_id) com o motivo, os ids pedidos e as contagens.
-- Devolve {batch_id, requested, delivered, pending, failed, skipped, errors, items:[{delivery_id, transaction_id,
--   outcome: delivered|pending|failed|skipped|error, reason?, error?}]}.

CREATE OR REPLACE FUNCTION app_private.admin_retry_checkout_deliveries(_ids uuid[], _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid;
  _clean text := btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]]+', ' ', 'g'));
  _list uuid[];
  _batch uuid := gen_random_uuid();
  _id uuid;
  _d public.checkout_delivery_attempts%ROWTYPE;
  _tx_status text;
  _state text;
  _res jsonb;
  _out text;
  _items jsonb := '[]'::jsonb;
  _cnt jsonb := jsonb_build_object('delivered', 0, 'pending', 0, 'failed', 0, 'skipped', 0, 'error', 0);
BEGIN
  _admin := app_private.assert_admin();
  PERFORM app_private.assert_recent_auth();
  IF length(_clean) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF length(_clean) > 500 THEN _clean := left(_clean, 500); END IF;

  SELECT array_agg(x ORDER BY first_pos) INTO _list
  FROM (SELECT x, min(pos) AS first_pos FROM unnest(_ids) WITH ORDINALITY u(x, pos) WHERE x IS NOT NULL GROUP BY x) s;
  IF _list IS NULL OR cardinality(_list) = 0 THEN RAISE EXCEPTION 'escolha pelo menos uma entrega'; END IF;
  IF cardinality(_list) > 50 THEN RAISE EXCEPTION 'escolha no máximo 50 entregas por vez'; END IF;

  FOREACH _id IN ARRAY _list LOOP
    SELECT * INTO _d FROM public.checkout_delivery_attempts WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN
      _items := _items || jsonb_build_object('delivery_id', _id, 'outcome', 'skipped', 'reason', 'not_found');
      _cnt := jsonb_set(_cnt, '{skipped}', to_jsonb((_cnt->>'skipped')::int + 1));
      CONTINUE;
    END IF;
    SELECT t.status INTO _tx_status FROM public.transactions t WHERE t.id = _d.transaction_id;
    _state := CASE
      WHEN _d.status = 'revoked' THEN 'revoked'
      WHEN _d.status = 'delivered' THEN 'delivered'
      WHEN _tx_status IS NULL OR _tx_status NOT IN ('approved', 'paid', 'completed') THEN 'no_payment'
      WHEN _d.product_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.product_id = _d.product_id) THEN 'no_course'
      ELSE 'open' END;
    IF _state <> 'open' THEN
      _items := _items || jsonb_build_object('delivery_id', _id, 'transaction_id', _d.transaction_id, 'outcome', 'skipped', 'reason', _state);
      _cnt := jsonb_set(_cnt, '{skipped}', to_jsonb((_cnt->>'skipped')::int + 1));
      CONTINUE;
    END IF;

    BEGIN
      _res := app_private.process_checkout_delivery(_d.transaction_id);
      _out := CASE WHEN _res->>'status' IN ('delivered', 'pending', 'failed') THEN _res->>'status' ELSE 'failed' END;
      _items := _items || jsonb_build_array(jsonb_build_object('delivery_id', _id, 'transaction_id', _d.transaction_id, 'outcome', _out)
                       || CASE WHEN _res ? 'reason' THEN jsonb_build_object('reason', _res->>'reason') ELSE '{}'::jsonb END);
      _cnt := jsonb_set(_cnt, ARRAY[_out], to_jsonb((_cnt->>_out)::int + 1));
    EXCEPTION WHEN OTHERS THEN
      _res := jsonb_build_object('status', 'error', 'error', left(SQLERRM, 300));
      _items := _items || jsonb_build_object('delivery_id', _id, 'transaction_id', _d.transaction_id, 'outcome', 'error', 'error', left(SQLERRM, 300));
      _cnt := jsonb_set(_cnt, '{error}', to_jsonb((_cnt->>'error')::int + 1));
    END;
    PERFORM app_private.admin_audit(_admin, 'checkout_delivery_retry', 'transaction', _d.transaction_id::text,
      jsonb_build_object('delivery_id', _id, 'result', _res, 'reason', _clean, 'batch_id', _batch));
  END LOOP;

  PERFORM app_private.admin_audit(_admin, 'checkout_delivery_retry_batch', 'checkout_delivery', _batch::text,
    jsonb_build_object('reason', _clean, 'requested', to_jsonb(_list), 'counts', _cnt));

  RETURN jsonb_build_object(
    'batch_id', _batch,
    'requested', cardinality(_list),
    'delivered', (_cnt->>'delivered')::int,
    'pending', (_cnt->>'pending')::int,
    'failed', (_cnt->>'failed')::int,
    'skipped', (_cnt->>'skipped')::int,
    'errors', (_cnt->>'error')::int,
    'items', _items);
END;
$function$;

REVOKE ALL ON FUNCTION app_private.admin_retry_checkout_deliveries(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_retry_checkout_deliveries(uuid[], text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_retry_checkout_deliveries(_ids uuid[], _reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_retry_checkout_deliveries(_ids, _reason) $function$;

REVOKE ALL ON FUNCTION public.admin_retry_checkout_deliveries(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_retry_checkout_deliveries(uuid[], text) TO authenticated, service_role;
