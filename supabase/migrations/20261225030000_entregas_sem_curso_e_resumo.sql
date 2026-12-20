-- Entregas: venda de produto sem curso não cria entrega, e a lista do admin separa "sem curso" e "sem pagamento"
-- das falhas de verdade (revisão do admin, 2026-12-25; rodada 6, item 3; relatório admin-06, bug B9).
-- Substitui inteiras app_private.process_checkout_delivery (20261125050000), app_private.grant_course_to_product_buyers
-- (20261126080000) e app_private.get_admin_checkout_deliveries_page (20261125120000). Mesmas assinaturas.
--
-- Como era:
--   * process_checkout_delivery criava a linha em checkout_delivery_attempts para TODA venda paga com produto e, sem
--     curso ligado ao produto, a marcava `failed` "Produto sem curso vinculado" (a maioria das vendas de uma gateway);
--   * a lista contava essas linhas em "Falhas" para sempre, e também contava como falha/aguardando a entrega aberta
--     cuja venda foi reembolsada depois (não há o que entregar).
-- Agora:
--   * process_checkout_delivery: produto sem nenhum curso e sem linha de entrega devolve
--     {status:'skipped', reason:'course_not_linked'} SEM gravar nada (nem conferir o e-mail). Se a linha já existe
--     (venda antiga, ou curso apagado depois), ela continua sendo atualizada como antes (failed + contagem) e a
--     resposta é a mesma de antes ({status:'failed', reason:'course_not_linked', delivery_id}).
--   * grant_course_to_product_buyers (curso ligado a um produto): além do que já fazia, cria a entrega das vendas
--     pagas e não simuladas do produto que não tinham linha (porque o produto não tinha curso) e roda a entrega de
--     até 200 delas na hora; as outras ficam `pending` ("Curso ligado depois da venda: entrega na fila") e saem quando
--     o comprador abre a área do aluno (claim_my_pending_deliveries), confirma o e-mail ou o admin reprocessa.
--   * get_admin_checkout_deliveries_page: cada item ganha `state`, a situação para a equipe:
--       revoked | delivered | no_payment (aberta, venda não está paga) | no_course (falhou e o produto não tem curso)
--       | failed (falha que dá para reprocessar) | pending (aguardando: conta do comprador ou fila)
--     `_status` filtra por `state` (aceita os mesmos valores de antes e também 'no_course', 'no_payment' e 'open' =
--     qualquer um dos quatro abertos). O resumo ganha `no_course` e `no_payment`; `failed` e `pending` passam a contar
--     só os que a equipe pode resolver, e `oldest_open` só olha esses dois. A ordem é failed, pending, no_course,
--     no_payment, o resto; dentro de cada grupo, mais novas antes (como antes).
-- As linhas antigas "Produto sem curso vinculado" NÃO são apagadas: aparecem em `no_course` e o gatilho de cursos
-- continua a entregá-las quando um curso for ligado.

CREATE OR REPLACE FUNCTION app_private.process_checkout_delivery(_transaction_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tx public.transactions%ROWTYPE;
  _buyer_id uuid;
  _granted integer;
  _delivery_id uuid;
  _email text;
  _alert_key text;
BEGIN
  SELECT * INTO _tx FROM public.transactions WHERE id = _transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transaction not found'; END IF;
  IF _tx.status NOT IN ('approved','paid','completed') THEN
    RAISE EXCEPTION 'payment is not confirmed';
  END IF;
  IF _tx.product_id IS NULL OR _tx.user_id IS NULL THEN
    RAISE EXCEPTION 'transaction product or seller is missing';
  END IF;

  -- Produto sem curso: não há o que entregar. Só mexe na linha se ela já existir (venda antiga ou curso apagado).
  IF NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.product_id = _tx.product_id) THEN
    UPDATE public.checkout_delivery_attempts
       SET attempt_count = attempt_count + 1, last_attempt_at = now(), status = 'failed',
           last_error = 'Produto sem curso vinculado', updated_at = now()
     WHERE transaction_id = _tx.id AND product_id = _tx.product_id
    RETURNING id INTO _delivery_id;
    IF _delivery_id IS NULL THEN
      RETURN jsonb_build_object('status','skipped','reason','course_not_linked');
    END IF;
    RETURN jsonb_build_object('status','failed','delivery_id',_delivery_id,'reason','course_not_linked');
  END IF;

  _email := lower(btrim(COALESCE(_tx.customer_email, '')));
  IF _email = '' OR length(_email) > 255 THEN
    RAISE EXCEPTION 'customer email is invalid';
  END IF;

  INSERT INTO public.checkout_delivery_attempts(
    transaction_id, product_id, seller_user_id, customer_email, status, attempt_count, last_attempt_at
  ) VALUES (
    _tx.id, _tx.product_id, _tx.user_id, _email, 'pending', 1, now()
  )
  ON CONFLICT (transaction_id, product_id) DO UPDATE SET
    attempt_count = public.checkout_delivery_attempts.attempt_count + 1,
    last_attempt_at = now(),
    updated_at = now()
  RETURNING id INTO _delivery_id;

  -- Só conta com e-mail confirmado recebe acesso: quem digitou o e-mail de outra pessoa não prova que é dela.
  SELECT id INTO _buyer_id
  FROM auth.users
  WHERE lower(email) = _email
    AND email_confirmed_at IS NOT NULL
  ORDER BY created_at ASC
  LIMIT 1;

  IF _buyer_id IS NULL THEN
    UPDATE public.checkout_delivery_attempts
    SET status='pending', last_error='Aguardando conta do comprador com e-mail confirmado', updated_at=now()
    WHERE id=_delivery_id;

    _alert_key := 'delivery_pending:' || _tx.id::text;
    IF NOT EXISTS (
      SELECT 1 FROM public.admin_alerts
      WHERE kind='checkout_delivery_pending'
        AND metadata->>'dedupe_key'=_alert_key
    ) THEN
      INSERT INTO public.admin_alerts(kind,severity,message,metadata)
      VALUES ('checkout_delivery_pending','warning','Pagamento confirmado aguardando conta do comprador',
        jsonb_build_object('dedupe_key',_alert_key,'transaction_id',_tx.id,'product_id',_tx.product_id,'seller_user_id',_tx.user_id));
    END IF;
    RETURN jsonb_build_object('status','pending','delivery_id',_delivery_id);
  END IF;

  -- Todos os cursos do produto (inclusive rascunhos: quando forem publicados o aluno já tem acesso).
  INSERT INTO public.user_access(user_id,course_id,transaction_id,status,granted_at)
  SELECT _buyer_id, c.id, _tx.id, 'active', now()
  FROM public.courses c
  WHERE c.product_id = _tx.product_id
  ON CONFLICT (user_id,course_id) DO UPDATE SET
    transaction_id=EXCLUDED.transaction_id,status='active',granted_at=now(),revoked_at=NULL;
  GET DIAGNOSTICS _granted = ROW_COUNT;

  IF _granted = 0 THEN
    UPDATE public.checkout_delivery_attempts
    SET buyer_user_id=_buyer_id, status='failed', last_error='Produto sem curso vinculado', updated_at=now()
    WHERE id=_delivery_id;
    RETURN jsonb_build_object('status','failed','delivery_id',_delivery_id,'reason','course_not_linked');
  END IF;

  UPDATE public.checkout_delivery_attempts
  SET buyer_user_id=_buyer_id,status='delivered',last_error=NULL,delivered_at=now(),updated_at=now()
  WHERE id=_delivery_id;

  RETURN jsonb_build_object('status','delivered','delivery_id',_delivery_id,'buyer_user_id',_buyer_id,'courses',_granted);
END;
$function$;
REVOKE ALL ON FUNCTION app_private.process_checkout_delivery(uuid) FROM PUBLIC, anon, authenticated;

-- Curso ligado a um produto: entrega o curso novo a quem já comprou (como antes) e cria a entrega das vendas que
-- não tinham linha porque o produto não tinha curso.
CREATE OR REPLACE FUNCTION app_private.grant_course_to_product_buyers()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _row record;
BEGIN
  IF NEW.product_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.product_id IS NOT DISTINCT FROM OLD.product_id THEN RETURN NEW; END IF;

  INSERT INTO public.user_access (user_id, course_id, transaction_id, status, granted_at)
  SELECT DISTINCT ON (b.buyer_id) b.buyer_id, NEW.id, b.transaction_id, 'active', now()
  FROM (
    SELECT d.buyer_user_id AS buyer_id, d.transaction_id, t.created_at
    FROM public.checkout_delivery_attempts d
    JOIN public.transactions t ON t.id = d.transaction_id
    WHERE d.product_id = NEW.product_id AND d.buyer_user_id IS NOT NULL
      AND (d.status = 'delivered' OR (d.status = 'failed' AND d.last_error = 'Produto sem curso vinculado'))
      AND t.product_id = NEW.product_id AND t.status IN ('approved','paid','completed') AND t.is_simulated = false
    UNION ALL
    SELECT ua.user_id, ua.transaction_id, t.created_at
    FROM public.user_access ua
    JOIN public.transactions t ON t.id = ua.transaction_id
    WHERE ua.status = 'active' AND t.product_id = NEW.product_id
      AND t.status IN ('approved','paid','completed') AND t.is_simulated = false
  ) b
  WHERE b.buyer_id <> NEW.user_id
  ORDER BY b.buyer_id, b.created_at DESC
  ON CONFLICT (user_id, course_id) DO NOTHING;

  UPDATE public.checkout_delivery_attempts d
  SET status = 'delivered', last_error = NULL, delivered_at = now(), updated_at = now()
  FROM public.transactions t
  WHERE t.id = d.transaction_id AND d.product_id = NEW.product_id AND d.buyer_user_id IS NOT NULL
    AND d.status = 'failed' AND d.last_error = 'Produto sem curso vinculado'
    AND t.status IN ('approved','paid','completed') AND t.is_simulated = false;

  -- Vendas pagas que não ganharam entrega porque o produto não tinha curso: nasce a linha na fila.
  INSERT INTO public.checkout_delivery_attempts(transaction_id, product_id, seller_user_id, customer_email, status, attempt_count, last_error)
  SELECT t.id, t.product_id, t.user_id, lower(btrim(t.customer_email)), 'pending', 0,
         'Curso ligado depois da venda: entrega na fila'
  FROM public.transactions t
  WHERE t.product_id = NEW.product_id AND t.user_id IS NOT NULL
    AND t.status IN ('approved','paid','completed') AND t.is_simulated = false
    AND btrim(COALESCE(t.customer_email, '')) <> '' AND length(btrim(t.customer_email)) <= 255
    AND NOT EXISTS (SELECT 1 FROM public.checkout_delivery_attempts d WHERE d.transaction_id = t.id AND d.product_id = t.product_id)
  ON CONFLICT (transaction_id, product_id) DO NOTHING;

  -- Entrega já as primeiras 200 (o resto sai pela área do aluno, pela confirmação do e-mail ou pelo admin).
  FOR _row IN
    SELECT d.transaction_id FROM public.checkout_delivery_attempts d
    WHERE d.product_id = NEW.product_id AND d.status = 'pending' AND d.attempt_count = 0
      AND d.last_error = 'Curso ligado depois da venda: entrega na fila'
    LIMIT 200
  LOOP
    BEGIN
      PERFORM app_private.process_checkout_delivery(_row.transaction_id);
    EXCEPTION WHEN OTHERS THEN
      NULL; -- fica na fila
    END;
  END LOOP;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app_private.grant_course_to_product_buyers() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_grant_course_to_product_buyers ON public.courses;
CREATE TRIGGER trg_grant_course_to_product_buyers
  AFTER INSERT OR UPDATE OF product_id ON public.courses
  FOR EACH ROW EXECUTE FUNCTION app_private.grant_course_to_product_buyers();

-- Lista do admin com a situação para a equipe.
CREATE OR REPLACE FUNCTION app_private.get_admin_checkout_deliveries_page(_search text DEFAULT NULL::text, _status text DEFAULT 'all'::text, _page integer DEFAULT 1, _page_size integer DEFAULT 50)
 RETURNS jsonb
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
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'forbidden'; END IF;

  WITH raw AS (
    SELECT d.id, d.transaction_id, d.product_id, d.seller_user_id, d.buyer_user_id, d.customer_email, d.status,
           d.attempt_count, d.last_error, d.delivered_at, d.last_attempt_at, d.created_at,
           pr.name AS product_name, sp.full_name AS seller_name, sp.email AS seller_email,
           t.amount AS tx_amount, t.status AS tx_status
    FROM public.checkout_delivery_attempts d
    LEFT JOIN public.products pr ON pr.id = d.product_id
    LEFT JOIN public.profiles sp ON sp.user_id = d.seller_user_id
    LEFT JOIN public.transactions t ON t.id = d.transaction_id
    WHERE v_like IS NULL
       OR d.customer_email ILIKE v_like
       OR d.transaction_id::text ILIKE v_like
       OR COALESCE(pr.name, '') ILIKE v_like
       OR COALESCE(sp.full_name, '') ILIKE v_like
       OR COALESCE(sp.email, '') ILIKE v_like
  ), base AS (
    SELECT r.*,
      CASE
        WHEN r.status = 'revoked' THEN 'revoked'
        WHEN r.status = 'delivered' THEN 'delivered'
        WHEN r.tx_status IS NULL OR r.tx_status NOT IN ('approved', 'paid', 'completed') THEN 'no_payment'
        WHEN r.status = 'failed' AND (r.product_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.product_id = r.product_id)) THEN 'no_course'
        WHEN r.status = 'failed' THEN 'failed'
        ELSE 'pending'
      END AS state
    FROM raw r
  ), filtered AS (
    SELECT * FROM base b
    WHERE _status IS NULL OR _status = 'all' OR b.state = _status
       OR (_status = 'open' AND b.state IN ('failed', 'pending', 'no_course', 'no_payment'))
  ), paged AS (
    SELECT * FROM filtered f
    ORDER BY CASE f.state WHEN 'failed' THEN 0 WHEN 'pending' THEN 1 WHEN 'no_course' THEN 2 WHEN 'no_payment' THEN 3 ELSE 4 END, f.created_at DESC, f.id
    LIMIT v_size OFFSET (v_page - 1) * v_size
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged) ORDER BY CASE paged.state WHEN 'failed' THEN 0 WHEN 'pending' THEN 1 WHEN 'no_course' THEN 2 WHEN 'no_payment' THEN 3 ELSE 4 END, paged.created_at DESC, paged.id) FROM paged), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'summary', jsonb_build_object(
      'total',      (SELECT count(*) FROM base),
      'pending',    (SELECT count(*) FROM base b WHERE b.state = 'pending'),
      'failed',     (SELECT count(*) FROM base b WHERE b.state = 'failed'),
      'no_course',  (SELECT count(*) FROM base b WHERE b.state = 'no_course'),
      'no_payment', (SELECT count(*) FROM base b WHERE b.state = 'no_payment'),
      'delivered',  (SELECT count(*) FROM base b WHERE b.state = 'delivered'),
      'revoked',    (SELECT count(*) FROM base b WHERE b.state = 'revoked'),
      'oldest_open', (SELECT min(b.created_at) FROM base b WHERE b.state IN ('pending', 'failed'))
    )
  ) INTO result;
  RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.get_admin_checkout_deliveries_page(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_checkout_deliveries_page(text, text, integer, integer) TO authenticated, service_role;
