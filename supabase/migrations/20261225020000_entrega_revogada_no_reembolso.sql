-- Entregas: reembolso total e disputa perdida marcam a entrega como `revoked` (revisão do admin, 2026-12-25;
-- rodada 6, item 2; relatório admin-06, bug B8).
-- Substitui inteira app_private.revoke_access_for_tx (20261128090000). Mesma assinatura.
-- Como era: a função revogava `user_access`, mas nada mudava `checkout_delivery_attempts.status`; a entrega ficava
-- "Entregue" depois do reembolso e o filtro "Revogadas" nunca tinha linha.
-- Agora, além do que já fazia (passar o acesso para outra compra paga do mesmo e-mail e produto, se houver, e
-- revogar o resto), a entrega ENTREGUE desta venda vira `revoked` com `last_error` explicando o que houve:
--   * 'Venda desfeita: acesso retirado'                                  (não sobrou outra compra)
--   * 'Venda desfeita: o acesso seguiu pela outra compra paga do mesmo e-mail' (sobrou outra compra)
-- Entrega que ainda não tinha sido feita (pending/failed) fica como está: a lista do admin a mostra como "sem
-- pagamento" (migration 20261225030000) e a tentativa automática já recusa venda não paga.
-- Se a venda voltar a ser paga ("Não efetivada"), `process_checkout_delivery` refaz a mesma linha (delivered).
-- Correção dos dados antigos: entrega `delivered` cuja venda está reembolsada ou em chargeback e que não tem mais
-- nenhum acesso ativo apontando para a venda vira `revoked` (com o mesmo texto).

CREATE OR REPLACE FUNCTION app_private.revoke_access_for_tx(_tx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _t public.transactions%ROWTYPE; _other uuid;
BEGIN
  SELECT * INTO _t FROM public.transactions WHERE id = _tx;
  IF FOUND AND _t.product_id IS NOT NULL AND btrim(COALESCE(_t.customer_email, '')) <> '' THEN
    SELECT o.id INTO _other FROM public.transactions o
     WHERE o.id <> _tx AND o.product_id = _t.product_id
       AND lower(btrim(o.customer_email)) = lower(btrim(_t.customer_email))
       AND o.status IN ('approved', 'paid', 'completed') AND o.is_simulated = false
     ORDER BY o.created_at DESC LIMIT 1;
  END IF;
  IF _other IS NOT NULL THEN
    UPDATE public.user_access SET transaction_id = _other WHERE transaction_id = _tx AND status = 'active';
  END IF;
  UPDATE public.user_access SET status = 'revoked', revoked_at = now() WHERE transaction_id = _tx AND status IS DISTINCT FROM 'revoked';
  UPDATE public.checkout_delivery_attempts
     SET status = 'revoked',
         last_error = CASE WHEN _other IS NULL THEN 'Venda desfeita: acesso retirado'
                           ELSE 'Venda desfeita: o acesso seguiu pela outra compra paga do mesmo e-mail' END,
         updated_at = now()
   WHERE transaction_id = _tx AND status = 'delivered';
END $function$;
REVOKE ALL ON FUNCTION app_private.revoke_access_for_tx(uuid) FROM PUBLIC, anon, authenticated;

-- Dados antigos: entregue, venda desfeita e nenhum acesso ativo da venda.
UPDATE public.checkout_delivery_attempts d
   SET status = 'revoked', last_error = 'Venda desfeita: acesso retirado', updated_at = now()
  FROM public.transactions t
 WHERE t.id = d.transaction_id
   AND d.status = 'delivered'
   AND t.status IN ('refunded', 'chargeback', 'chargedback', 'charged_back')
   AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.transaction_id = d.transaction_id AND ua.status = 'active');
