-- Ações do admin com senha recente e auditoria no servidor (revisão do admin, 2026-12-20;
-- relatórios admin-03 bug 14, admin-08 bug 1, admin-12 bug 1, admin-06 bug 11, admin-05 M5 e admin-02 B25).
-- Como era:
--   * admin_freeze_account (congelar/descongelar saldo) só conferia o papel: sem senha recente, sem motivo mínimo,
--     e "descongelar" uma conta já descongelada gerava auditoria e aviso falsos. A tela pedia a senha na aba Sellers
--     e não pedia no Radar; falando direto com a API, qualquer sessão de admin aberta descongelava saldo em análise.
--   * admin_set_seller_acquirer (trocar a adquirente do seller) morava em `public` como SECURITY DEFINER, sem senha,
--     sem admin_audit (só acquirer_failover_events), sem motivo mínimo e aceitava "trocar" para a mesma adquirente.
--   * admin_set_payment_link_status (bloquear link de pagamento) sem senha, sem admin_audit (a tela gravava a auditoria
--     pelo navegador, com erro engolido) e aceitava motivo de 1 caractere.
--   * Recusar saque era um UPDATE direto do navegador e a auditoria um segundo pedido que podia falhar calado.
-- Agora (assinaturas e permissões mantidas; o código privilegiado fica em app_private e o `public` é INVOKER):
--   * admin_freeze_account: senha recente, motivo de 5 a 1000 caracteres, recusa "nada a mudar", admin_audit.
--   * admin_set_seller_acquirer: senha recente, motivo >= 5, recusa "já é essa adquirente", admin_audit
--     `seller_acquirer_set`. A aprovação de pedido da equipe (admin_decide_staff_action) já pedia a senha e segue igual.
--   * admin_set_payment_link_status: bloquear e desbloquear pedem senha recente e motivo >= 5 para bloquear;
--     "marcar para revisão" e "limpar revisão" não pedem senha. admin_audit `payment_link_admin_status` (mesmo nome que
--     a tela gravava; quando a tela parar de gravar, fica um registro só).
--   * NOVAS: admin_reject_withdrawal(_id, _reason) recusa e audita (`withdrawal_reject`) na mesma transação, e
--     admin_set_withdrawal_proof(_id, _path) anexa o comprovante e audita (`withdrawal_proof`). A escrita direta
--     continua aceita por enquanto (trg_01_guard_withdrawal_direct_update) para a tela atual não quebrar; a fase 2
--     (20261220120000) a fecha depois que as telas usarem as funções.

-- ---------------------------------------------------------------- congelar / descongelar saldo
CREATE OR REPLACE FUNCTION app_private.admin_freeze_account(_user_id uuid, _freeze boolean, _reason text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 1000);
  _was boolean;
BEGIN
  IF _user_id IS NULL OR _freeze IS NULL THEN RAISE EXCEPTION 'escolha a conta e a ação'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT COALESCE(balance_frozen, false) INTO _was FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'conta não encontrada'; END IF;
  IF _was = _freeze THEN
    RAISE EXCEPTION '%', CASE WHEN _freeze THEN 'o saldo desta conta já está congelado' ELSE 'o saldo desta conta já está liberado' END;
  END IF;

  UPDATE public.profiles SET balance_frozen = _freeze WHERE user_id = _user_id;

  PERFORM app_private.admin_audit(_caller,
    CASE WHEN _freeze THEN 'freeze_balance' ELSE 'unfreeze_balance' END,
    'profile', _user_id::text,
    jsonb_build_object('freeze', _freeze, 'reason', _r));

  INSERT INTO public.notifications (user_id, title, message, type, created_by)
  VALUES (_user_id,
          CASE WHEN _freeze THEN 'Saldo congelado' ELSE 'Saldo descongelado' END,
          CASE WHEN _freeze
               THEN 'Seu saldo foi congelado pelo time de risco. Saques estão temporariamente bloqueados. Motivo: ' || _r
               ELSE 'Seu saldo foi descongelado. Saques liberados novamente.' END,
          CASE WHEN _freeze THEN 'warning' ELSE 'success' END,
          _caller);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_freeze_account(_user_id uuid, _freeze boolean, _reason text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); PERFORM app_private.admin_freeze_account(_user_id, _freeze, _reason); END $function$;

-- ---------------------------------------------------------------- trocar a adquirente do seller
CREATE OR REPLACE FUNCTION app_private.admin_set_seller_acquirer(_seller_id uuid, _new_acquirer_id uuid DEFAULT NULL::uuid, _reason text DEFAULT 'manual seller assignment'::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin_id uuid := app_private.assert_admin();
  _old_acq uuid;
  _new_name text;
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT acquirer_id INTO _old_acq FROM public.profiles WHERE user_id = _seller_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seller não encontrado'; END IF;

  IF _new_acquirer_id IS NOT NULL THEN
    SELECT name INTO _new_name FROM public.acquirers WHERE id = _new_acquirer_id AND is_active = true;
    IF _new_name IS NULL THEN RAISE EXCEPTION 'Adquirente inválida ou inativa'; END IF;
  ELSE
    _new_name := 'Padrão da plataforma';
  END IF;

  IF _old_acq IS NOT DISTINCT FROM _new_acquirer_id THEN
    RAISE EXCEPTION 'esse seller já usa essa adquirente';
  END IF;

  UPDATE public.seller_acquirer_config
     SET is_active = false, updated_at = now(),
         notes = COALESCE(notes || ' | ', '') || 'Desativada por nova atribuição manual.'
   WHERE user_id = _seller_id AND is_active = true
     AND (_new_acquirer_id IS NULL OR acquirer_id <> _new_acquirer_id);

  UPDATE public.profiles SET acquirer_id = _new_acquirer_id, updated_at = now() WHERE user_id = _seller_id;

  IF _new_acquirer_id IS NOT NULL THEN
    INSERT INTO public.seller_acquirer_config (user_id, acquirer_id, is_active, priority, admin_user_id, notes, updated_at)
    VALUES (_seller_id, _new_acquirer_id, true, 100, _admin_id, _r, now())
    ON CONFLICT (user_id, acquirer_id) DO UPDATE
      SET is_active = true,
          priority = GREATEST(public.seller_acquirer_config.priority, 100),
          admin_user_id = EXCLUDED.admin_user_id,
          notes = EXCLUDED.notes,
          updated_at = now();
  END IF;

  INSERT INTO public.acquirer_failover_events(from_acquirer_id, to_acquirer_id, seller_id, reason, trigger_type, success)
  VALUES (_old_acq, _new_acquirer_id, _seller_id, _r, 'manual', true);

  PERFORM app_private.admin_audit(_admin_id, 'seller_acquirer_set', 'profile', _seller_id::text,
    jsonb_build_object('old_acquirer_id', _old_acq, 'new_acquirer_id', _new_acquirer_id, 'new_acquirer_name', _new_name, 'reason', _r));

  RETURN jsonb_build_object('success', true, 'seller_id', _seller_id, 'old_acquirer_id', _old_acq,
                            'new_acquirer_id', _new_acquirer_id, 'new_acquirer_name', _new_name);
END;
$function$;

REVOKE ALL ON FUNCTION app_private.admin_set_seller_acquirer(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_seller_acquirer(uuid, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_set_seller_acquirer(_seller_id uuid, _new_acquirer_id uuid DEFAULT NULL::uuid, _reason text DEFAULT 'manual seller assignment'::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_seller_acquirer(_seller_id, _new_acquirer_id, _reason); END $function$;

-- ---------------------------------------------------------------- moderar link de pagamento
CREATE OR REPLACE FUNCTION app_private.admin_set_payment_link_status(_payment_link_id uuid, _status text, _reason text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _old text;
  _r text := NULLIF(left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500), '');
  v_link public.payment_links;
BEGIN
  IF _status NOT IN ('clear', 'blocked', 'review') THEN RAISE EXCEPTION 'escolha uma situação válida'; END IF;
  SELECT admin_status INTO _old FROM public.payment_links WHERE id = _payment_link_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'link de pagamento não encontrado'; END IF;
  -- bloquear e desbloquear mexem em quem pode receber: senha de novo
  IF _status = 'blocked' OR _old = 'blocked' THEN PERFORM app_private.assert_recent_auth(); END IF;
  IF _status = 'blocked' AND length(COALESCE(_r, '')) < 5 THEN RAISE EXCEPTION 'explique o motivo do bloqueio (mínimo 5 caracteres)'; END IF;

  UPDATE public.payment_links
     SET admin_status = _status,
         admin_block_reason = CASE WHEN _status = 'blocked' THEN _r ELSE NULL END,
         admin_blocked_at = CASE WHEN _status = 'blocked' THEN now() ELSE NULL END,
         admin_blocked_by = CASE WHEN _status = 'blocked' THEN _admin ELSE NULL END
   WHERE id = _payment_link_id
  RETURNING * INTO v_link;

  INSERT INTO public.payment_link_events (payment_link_id, seller_user_id, event_type, actor_type, actor_id, metadata)
  VALUES (v_link.id, v_link.user_id, 'admin_status_' || _status, 'admin', _admin, jsonb_build_object('reason', _r));

  PERFORM app_private.admin_audit(_admin, 'payment_link_admin_status', 'payment_link', v_link.id::text,
    jsonb_build_object('status', _status, 'previous', _old, 'reason', _r, 'seller', v_link.user_id));

  RETURN to_jsonb(v_link);
END;
$function$;

-- ---------------------------------------------------------------- recusar saque e anexar comprovante (novas)
CREATE OR REPLACE FUNCTION app_private.admin_reject_withdrawal(_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _w public.withdrawals%ROWTYPE;
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT * INTO _w FROM public.withdrawals WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'saque não encontrado'; END IF;
  IF _w.status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'este saque já foi decidido'; END IF;

  UPDATE public.withdrawals
     SET status = 'rejected', rejection_reason = _r, processed_by = _admin, processed_at = now()
   WHERE id = _id;

  PERFORM app_private.admin_audit(_admin, 'withdrawal_reject', 'withdrawal', _id::text,
    jsonb_build_object('reason', _r, 'amount', _w.amount, 'seller', _w.user_id, 'type', _w.withdrawal_type));
  RETURN jsonb_build_object('id', _id, 'status', 'rejected');
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_set_withdrawal_proof(_id uuid, _path text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _w public.withdrawals%ROWTYPE;
  _p text := btrim(COALESCE(_path, ''));
BEGIN
  IF _p = '' OR length(_p) > 500 OR _p ~ '(^/|\.\.)' THEN RAISE EXCEPTION 'arquivo do comprovante inválido'; END IF;
  SELECT * INTO _w FROM public.withdrawals WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'saque não encontrado'; END IF;
  UPDATE public.withdrawals SET payment_proof_url = _p WHERE id = _id;
  PERFORM app_private.admin_audit(_admin, 'withdrawal_proof', 'withdrawal', _id::text,
    jsonb_build_object('path', _p, 'previous', _w.payment_proof_url, 'seller', _w.user_id));
  RETURN jsonb_build_object('id', _id, 'payment_proof_url', _p);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_reject_withdrawal(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.admin_set_withdrawal_proof(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_reject_withdrawal(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.admin_set_withdrawal_proof(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_reject_withdrawal(_id uuid, _reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_reject_withdrawal(_id, _reason) $function$;
CREATE OR REPLACE FUNCTION public.admin_set_withdrawal_proof(_id uuid, _path text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_set_withdrawal_proof(_id, _path) $function$;

REVOKE ALL ON FUNCTION public.admin_reject_withdrawal(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_withdrawal_proof(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_withdrawal(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_withdrawal_proof(uuid, text) TO authenticated, service_role;
