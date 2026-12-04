-- Apps e webhooks: correções na fila de eventos das vendas. Já aplicado em produção; repetir não muda nada.
--
-- 1) Venda aprovada só gerava evento para os apps quando o status era exatamente 'completed'. Agora 'approved', 'paid'
--    e 'completed' contam como paga, e o evento sai UMA vez (passar de 'approved' para 'completed' não repete).
--    O webhook tinha o problema inverso: repetia payment.approved a cada troca entre esses três status.
-- 2) O que vai para os apps ganhou o nome do produto, o endereço do comprador (quando a venda tem) e a hora da aprovação.
-- 3) Entrega que ficou marcada como 'processing' porque a função caiu no meio volta para a fila depois de 5 minutos.
-- 4) Chargeback: aceita as três grafias que o livro-caixa já aceita.

CREATE OR REPLACE FUNCTION public.enqueue_app_dispatch_on_tx_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _event text;
  _ai record;
  _payload jsonb;
  _paid constant text[] := ARRAY['approved', 'paid', 'completed'];
  _cb constant text[] := ARRAY['chargeback', 'chargedback', 'charged_back'];
  _product text;
  _addr jsonb;
BEGIN
  IF COALESCE(NEW.is_simulated, false) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      _event := CASE NEW.payment_method WHEN 'pix' THEN 'PixGenerated' WHEN 'boleto' THEN 'BoletoGenerated' ELSE 'InitiateCheckout' END;
    ELSIF NEW.status = ANY(_paid) THEN
      _event := 'Purchase';
    ELSE
      RETURN NEW;
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    _event := CASE
      WHEN NEW.status = ANY(_paid) AND NOT (COALESCE(OLD.status, '') = ANY(_paid)) THEN 'Purchase'
      WHEN NEW.status = 'refunded' THEN 'Refund'
      WHEN NEW.status = ANY(_cb) AND NOT (COALESCE(OLD.status, '') = ANY(_cb)) THEN 'Chargeback'
      ELSE NULL
    END;
  ELSE
    RETURN NEW;
  END IF;

  IF _event IS NULL THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_integrations WHERE user_id = NEW.user_id AND is_active = true) THEN RETURN NEW; END IF;

  SELECT name INTO _product FROM public.products WHERE id = NEW.product_id;
  _addr := CASE WHEN jsonb_typeof(NEW.metadata -> 'address') = 'object' THEN NEW.metadata -> 'address' ELSE NULL END;

  _payload := jsonb_build_object(
    'event', _event,
    'transaction', jsonb_build_object(
      'id', NEW.id,
      'external_id', NEW.external_id,
      'status', NEW.status,
      'amount', NEW.amount,
      'net_amount', NEW.net_amount,
      'payment_method', NEW.payment_method,
      'product_id', NEW.product_id,
      'created_at', NEW.created_at,
      'approved_at', CASE WHEN _event = 'Purchase' THEN to_jsonb(now()) ELSE NULL END
    ),
    'customer', jsonb_build_object(
      'name', NEW.customer_name,
      'email', NEW.customer_email,
      'document', NEW.customer_document,
      'phone', NEW.customer_phone,
      'ip', NEW.buyer_ip,
      'address', _addr
    ),
    'product_name', _product,
    'utm', COALESCE(NEW.metadata -> 'utm', '{}'::jsonb)
  );

  FOR _ai IN
    SELECT id, app_name FROM public.app_integrations
     WHERE user_id = NEW.user_id
       AND is_active = true
       AND (product_id IS NULL OR product_id = NEW.product_id)
       AND app_name IN ('zapi','utmify','activecampaign','notazz','themembers','spedy','astron','memberkit','smsfunnel','voxuy','cademi')
       AND (events ? _event)
  LOOP
    INSERT INTO public.app_deliveries (integration_id, user_id, transaction_id, app_name, event, payload, status, next_retry_at)
    VALUES (_ai.id, NEW.user_id, NEW.id, _ai.app_name, _event, _payload, 'pending', now());
  END LOOP;
  -- Quem entrega é o agendamento de 1 em 1 minuto (apps_dispatcher_every_min). Nada de chamada de rede dentro do gatilho.
  RETURN NEW;
END
$function$;

-- Só o cálculo do evento muda; o corpo enviado é o mesmo de antes.
CREATE OR REPLACE FUNCTION public.enqueue_webhook_on_tx_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _event text;
  _wc record;
  _payload jsonb;
  _safe_meta jsonb;
  _paid constant text[] := ARRAY['approved', 'paid', 'completed'];
  _cb constant text[] := ARRAY['chargeback', 'chargedback', 'charged_back'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      _event := 'payment.created';
    ELSE
      RETURN NEW;
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    _event := CASE
      WHEN NEW.status = ANY(_paid) AND NOT (COALESCE(OLD.status, '') = ANY(_paid)) THEN 'payment.approved'
      WHEN NEW.status = 'refunded'   THEN 'payment.refunded'
      WHEN NEW.status = ANY(_cb) AND NOT (COALESCE(OLD.status, '') = ANY(_cb)) THEN 'chargeback.received'
      WHEN NEW.status = 'failed'     THEN 'payment.failed'
      WHEN NEW.status = 'expired'    THEN 'payment.expired'
      ELSE NULL
    END;
  ELSE
    RETURN NEW;
  END IF;

  IF _event IS NULL THEN RETURN NEW; END IF;

  _safe_meta := COALESCE(NEW.metadata, '{}'::jsonb)
    - 'acquirer' - 'acquirer_slug' - 'acquirer_id' - 'last_veopag_status' - 'last_veopag_event_at' - 'last_podpay_status'
    - 'last_podpay_event_at' - 'superseded_by_acquirer' - 'superseded_at' - 'veopag_transaction_id' - 'podpay_transaction_id'
    - 'gateway' - 'gateway_name' - 'provider';

  _payload := jsonb_build_object(
    'event', _event,
    'created_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'data', jsonb_build_object(
      'id', NEW.id,
      'external_id', NEW.external_id,
      'status', NEW.status,
      'amount_cents', (NEW.amount * 100)::int,
      'net_amount_cents', (NEW.net_amount * 100)::int,
      'payment_method', NEW.payment_method,
      'processor', 'hotzfy',
      'customer', jsonb_build_object('name', NEW.customer_name, 'email', NEW.customer_email, 'document', NEW.customer_document),
      'metadata', _safe_meta,
      'created_at', NEW.created_at
    )
  );

  FOR _wc IN
    SELECT id, user_id, events FROM public.webhook_configs WHERE user_id = NEW.user_id AND is_active = true
  LOOP
    IF _wc.events IS NULL OR array_length(_wc.events, 1) IS NULL OR _event = ANY(_wc.events) THEN
      INSERT INTO public.webhook_deliveries (webhook_config_id, user_id, transaction_id, event, payload, status, next_retry_at)
      VALUES (_wc.id, _wc.user_id, NEW.id, _event, _payload, 'pending', now());
    END IF;
  END LOOP;
  RETURN NEW;
END
$function$;

-- Fila: além das pendentes, volta a pegar o que ficou em 'processing' há mais de 5 minutos (a função caiu no meio).
CREATE OR REPLACE FUNCTION public.claim_app_deliveries(_limit integer DEFAULT 25)
RETURNS TABLE(id uuid, integration_id uuid, user_id uuid, transaction_id uuid, app_name text, event text, payload jsonb, attempt integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT d.id
      FROM public.app_deliveries d
     WHERE (d.status = 'pending' AND (d.next_retry_at IS NULL OR d.next_retry_at <= now()))
        OR (d.status = 'processing' AND d.updated_at < now() - interval '5 minutes')
     ORDER BY d.created_at ASC
       FOR UPDATE SKIP LOCKED
     LIMIT _limit
  )
  UPDATE public.app_deliveries d
     SET status = 'processing', updated_at = now()
    FROM claimed
   WHERE d.id = claimed.id
  RETURNING d.id, d.integration_id, d.user_id, d.transaction_id, d.app_name, d.event, d.payload, d.attempt;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_webhook_deliveries(_limit integer DEFAULT 20)
RETURNS TABLE(id uuid, webhook_config_id uuid, user_id uuid, transaction_id uuid, event text, payload jsonb, attempt integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT d.id
      FROM public.webhook_deliveries d
     WHERE (d.status = 'pending' AND (d.next_retry_at IS NULL OR d.next_retry_at <= now()))
        OR (d.status = 'processing' AND d.updated_at < now() - interval '5 minutes')
     ORDER BY d.next_retry_at NULLS FIRST
       FOR UPDATE SKIP LOCKED
     LIMIT _limit
  )
  UPDATE public.webhook_deliveries d
     SET status = 'processing', updated_at = now()
    FROM claimed
   WHERE d.id = claimed.id
  RETURNING d.id, d.webhook_config_id, d.user_id, d.transaction_id, d.event, d.payload, d.attempt;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_app_deliveries(integer), public.claim_webhook_deliveries(integer) FROM PUBLIC, anon, authenticated;
