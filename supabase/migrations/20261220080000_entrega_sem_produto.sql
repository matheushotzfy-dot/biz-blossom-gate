-- Entrega do produto nunca desfaz a aprovação da venda (revisão do admin, 2026-12-20; relatório admin-06, B1).
-- Como era: o gatilho trg_grant_access_on_payment (AFTER UPDATE em transactions) chamava
-- app_private.process_checkout_delivery sem tratar erro, e a função levanta exceção quando a venda não tem produto
-- ('transaction product or seller is missing') ou quando o e-mail do comprador é inválido. O erro desfazia o UPDATE
-- que marcava a venda como paga. Venda por link de pagamento, cobrança avulsa e venda por API não têm produto, então
-- no dia em que houver adquirente nenhuma delas viraria aprovada (o webhook do adquirente falharia em loop).
-- Agora o gatilho:
--   * não chama a entrega quando a venda não tem produto (não há nada a entregar);
--   * se a entrega falhar por qualquer outro motivo, guarda o erro em admin_alerts (`checkout_delivery_error`, um
--     por venda) e deixa a venda seguir paga. A entrega pode ser refeita depois pela tela de Entregas
--     (process_checkout_delivery continua levantando erro quando chamada direto, como antes).

CREATE OR REPLACE FUNCTION public.grant_access_on_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _key text;
BEGIN
  IF NEW.status IN ('approved','paid','completed')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND OLD.status NOT IN ('approved','paid','completed') THEN
    IF NEW.product_id IS NULL THEN
      RETURN NEW;
    END IF;
    BEGIN
      PERFORM app_private.process_checkout_delivery(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      _key := 'delivery_error:' || NEW.id::text;
      IF NOT EXISTS (SELECT 1 FROM public.admin_alerts WHERE kind = 'checkout_delivery_error' AND metadata->>'dedupe_key' = _key) THEN
        INSERT INTO public.admin_alerts(kind, severity, message, metadata)
        VALUES ('checkout_delivery_error', 'warning', 'Venda paga sem entrega: ' || left(SQLERRM, 200),
                jsonb_build_object('dedupe_key', _key, 'transaction_id', NEW.id, 'product_id', NEW.product_id,
                                   'seller_user_id', NEW.user_id, 'error', left(SQLERRM, 500)));
      END IF;
    END;
  END IF;
  RETURN NEW;
END;
$function$;
