-- Correções achadas no teste de uso diário de 2026-12-07 (um dia inteiro simulado no banco, com rollback).
-- Tudo aqui já foi aplicado em produção e pode rodar de novo sem efeito.

-- 1) Admin não conseguia ver a chave Pix (nem a conta bancária) do seller: as duas funções liam uma coluna
--    `is_default` que não existe (pix_keys não tem padrão; bank_accounts usa `is_primary`). Na tela de saques o
--    "destino do pagamento" dava erro sempre.
DO $do$
DECLARE _def text; _new text;
BEGIN
  SELECT pg_get_functiondef('app_private.admin_reveal_pix_keys(uuid)'::regprocedure) INTO _def;
  _new := replace(_def, 'p.is_default, p.created_at FROM public.pix_keys p WHERE p.user_id = _user_id;', 'false, p.created_at FROM public.pix_keys p WHERE p.user_id = _user_id ORDER BY p.created_at;');
  IF _new <> _def THEN EXECUTE _new; ELSIF _def LIKE '%p.is_default%' THEN RAISE EXCEPTION 'pix: trecho não encontrado'; END IF;
  SELECT pg_get_functiondef('app_private.admin_reveal_bank_accounts(uuid)'::regprocedure) INTO _def;
  _new := replace(_def, 'b.is_default, b.created_at FROM public.bank_accounts b WHERE b.user_id = _user_id;', 'COALESCE(b.is_primary, false), b.created_at FROM public.bank_accounts b WHERE b.user_id = _user_id ORDER BY b.is_primary DESC NULLS LAST, b.created_at;');
  IF _new <> _def THEN EXECUTE _new; ELSIF _def LIKE '%b.is_default%' THEN RAISE EXCEPTION 'banco: trecho não encontrado'; END IF;
END $do$;

-- 2) Defesa do seller numa disputa nunca gravava: `evidence_urls` é jsonb e a função mandava text[].
-- 3) Comissão do gerente só nascia quando a venda virava exatamente 'completed'. O resto da plataforma trata
--    approved/paid/completed como venda paga (saldo, painéis), então venda 'paid' ou 'approved' não gerava comissão
--    nenhuma. Agora nasce na primeira vez que a venda fica paga (a chave de idempotência impede duplicar) e o
--    estorno cobre as três grafias de chargeback.
DO $do$
DECLARE _def text; _new text;
BEGIN
  SELECT pg_get_functiondef('app_private.seller_respond_dispute(uuid,text,text[])'::regprocedure) INTO _def;
  _new := replace(_def, 'evidence_urls = COALESCE(_evidence,''{}'')', 'evidence_urls = to_jsonb(COALESCE(_evidence, ''{}''::text[]))');
  IF _new <> _def THEN EXECUTE _new; ELSIF _def NOT LIKE '%to_jsonb(COALESCE(_evidence%' THEN RAISE EXCEPTION 'defesa: trecho não encontrado'; END IF;
  SELECT pg_get_functiondef('public.apply_staff_commission_on_tx()'::regprocedure) INTO _def;
  _new := replace(_def, 'IF NEW.status=''completed'' AND (OLD.status IS NULL OR OLD.status<>''completed'') THEN', 'IF NEW.status IN (''approved'',''paid'',''completed'') AND (TG_OP=''INSERT'' OR OLD.status IS NULL OR OLD.status NOT IN (''approved'',''paid'',''completed'')) THEN');
  _new := replace(_new, 'ELSIF NEW.status IN (''refunded'',''chargeback'') THEN', 'ELSIF NEW.status IN (''refunded'',''chargeback'',''chargedback'',''charged_back'') THEN');
  IF _new <> _def THEN EXECUTE _new; ELSIF _def NOT LIKE '%NOT IN (''approved'',''paid'',''completed'')%' THEN RAISE EXCEPTION 'comissão: trecho não encontrado'; END IF;
END $do$;

-- 4) Funcionário lê as observações que escreve (a política de leitura ainda era só da carteira do gerente).
DROP POLICY IF EXISTS "Assigned staff read scoped seller notes" ON public.seller_notes;
CREATE POLICY "Assigned staff read scoped seller notes" ON public.seller_notes FOR SELECT TO authenticated
  USING (public.has_staff_permission(auth.uid(), 'sellers.edit') AND app_private.staff_reaches_seller(auth.uid(), seller_user_id) AND created_at >= app_private.staff_seller_since(auth.uid(), seller_user_id));
GRANT EXECUTE ON FUNCTION app_private.staff_seller_since(uuid, uuid) TO authenticated;

-- 5) O seller passa a enxergar o prazo e a própria defesa das disputas (a tela "Disputas" do painel usa isto).
CREATE OR REPLACE VIEW public.disputes_seller WITH (security_invoker = true) AS
 SELECT id, seller_user_id, transaction_id, type, status, amount, reason, created_at, updated_at, resolved_at,
        CASE WHEN buyer_name IS NOT NULL THEN "left"(buyer_name, 2) || '***' ELSE NULL::text END AS buyer_name_masked,
        CASE WHEN buyer_email IS NOT NULL THEN ("left"(split_part(buyer_email, '@', 1), 2) || '***@') || split_part(buyer_email, '@', 2) ELSE NULL::text END AS buyer_email_masked,
        CASE WHEN buyer_phone IS NOT NULL THEN "left"(buyer_phone, 4) || '****' ELSE NULL::text END AS buyer_phone_masked,
        response_deadline, seller_response, seller_responded_at, won_by_seller, fee_amount
   FROM public.disputes
  WHERE seller_user_id = auth.uid() OR app_private.has_role(auth.uid(), 'admin'::public.app_role);

-- 6) "Desconto concedido" do cupom só somava quando a venda virava exatamente 'completed' (mesmo defeito da
--    comissão). Agora soma quando a venda fica paga e devolve no reembolso/chargeback; venda em disputa ou com
--    reembolso parcial continua contando até a decisão.
CREATE OR REPLACE FUNCTION public.reserve_coupon_on_tx()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _updated int;
  _released constant text[] := ARRAY['refunded','chargeback','chargedback','charged_back','failed','cancelled','canceled','expired','rejected','refused','error'];
  _counted constant text[] := ARRAY['approved','paid','completed','disputed','partially_refunded'];
BEGIN
  IF TG_OP = 'INSERT' AND NEW.coupon_id IS NOT NULL THEN
    UPDATE public.coupons
       SET current_uses = current_uses + 1,
           total_discount_amount = CASE WHEN NEW.status = ANY(_counted) THEN total_discount_amount + COALESCE(NEW.discount_amount, 0) ELSE total_discount_amount END
     WHERE id = NEW.coupon_id
       AND is_active = true
       AND (expires_at IS NULL OR expires_at > now())
       AND (max_uses IS NULL OR current_uses < max_uses);
    GET DIAGNOSTICS _updated = ROW_COUNT;
    IF _updated = 0 THEN
      RAISE EXCEPTION 'Cupom esgotado, expirado ou inválido' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.coupon_id IS NOT NULL AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = ANY(_released) AND NOT (COALESCE(OLD.status, '') = ANY(_released)) THEN
      UPDATE public.coupons
         SET current_uses = GREATEST(current_uses - 1, 0),
             total_discount_amount = CASE WHEN OLD.status = ANY(_counted) THEN GREATEST(total_discount_amount - COALESCE(NEW.discount_amount, 0), 0) ELSE total_discount_amount END
       WHERE id = NEW.coupon_id;
    ELSIF OLD.status = ANY(_released) AND NOT (COALESCE(NEW.status, '') = ANY(_released)) THEN
      UPDATE public.coupons
         SET current_uses = current_uses + 1,
             total_discount_amount = CASE WHEN NEW.status = ANY(_counted) THEN total_discount_amount + COALESCE(NEW.discount_amount, 0) ELSE total_discount_amount END
       WHERE id = NEW.coupon_id;
    ELSIF NEW.status = ANY(_counted) AND NOT (COALESCE(OLD.status, '') = ANY(_counted)) THEN
      UPDATE public.coupons
         SET total_discount_amount = total_discount_amount + COALESCE(NEW.discount_amount, 0)
       WHERE id = NEW.coupon_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
