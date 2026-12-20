-- Comissão de gerente não paga duas vezes (revisão do admin, 2026-12-20; relatório admin-07, bugs 2 e 6).
-- Como era: guard_commission_payout_insert saía logo no começo quando quem inseria era admin, e
-- apply_commission_payout só debitava, sem olhar o saldo. Na aba Comissões o detalhe ficava com o saldo de antes de
-- "Marcar pago", então pagar R$ 100 de um saldo de R$ 100 e registrar outros R$ 100 passava, e o saldo da comissão
-- ficava negativo. Também não havia como recusar um pedido pendente (a tabela aceita `rejected`, nada gravava).
-- Agora:
--   * criar pagamento (pedido do gerente ou registro do admin) confere no servidor: valor > 0 com 2 casas, conta
--     da equipe, e valor + pendentes <= saldo da comissão. Só a chave de serviço passa direto;
--   * marcar como pago confere de novo o saldo na hora (com trava por conta) e só aceita pending -> paid ou
--     pending -> rejected; valor, conta e data não mudam depois de criado;
--   * NOVAS para a tela: admin_create_commission_payout(_staff, _amount, _method, _notes) e
--     admin_decide_commission_payout(_id, _outcome paid|rejected, _note), com senha recente e auditoria
--     (`commission_payout_create`, `commission_payout_paid`, `commission_payout_rejected`). A escrita direta do admin
--     continua aceita nesta fase (agora com as travas acima); a fase 2 (20261220120000) tira a política.

CREATE OR REPLACE FUNCTION public.guard_commission_payout_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _is_admin boolean := public.has_role(auth.uid(), 'admin'::app_role);
BEGIN
  IF auth.role() = 'service_role' OR (auth.uid() IS NULL AND session_user NOT IN ('authenticator', 'anon', 'authenticated')) THEN
    RETURN NEW;
  END IF;
  IF NOT _is_admin THEN
    -- Quem pede só pede para si e só a equipe tem comissão.
    IF auth.uid() IS NULL OR NEW.staff_user_id IS DISTINCT FROM auth.uid() OR app_private.staff_panel_role(auth.uid()) IS NULL THEN
      RAISE EXCEPTION 'access denied';
    END IF;
    NEW.processed_by := NULL;
  ELSE
    IF app_private.staff_panel_role(NEW.staff_user_id) IS NULL THEN
      RAISE EXCEPTION 'esta conta não é da equipe';
    END IF;
    NEW.processed_by := NULL;
  END IF;
  NEW.status := 'pending';
  NEW.processed_at := NULL;
  NEW.created_at := now();
  NEW.method := left(NULLIF(btrim(regexp_replace(COALESCE(NEW.method, ''), '[[:cntrl:]]+', ' ', 'g')), ''), 40);
  NEW.notes := left(NULLIF(btrim(regexp_replace(COALESCE(NEW.notes, ''), '[[:cntrl:]]+', ' ', 'g')), ''), 300);
  IF NEW.amount IS NULL OR NEW.amount <= 0 OR NEW.amount <> round(NEW.amount, 2) THEN
    RAISE EXCEPTION 'invalid_payout_amount';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.staff_user_id::text));
  IF NEW.amount + COALESCE((SELECT sum(amount) FROM public.staff_commission_payouts
        WHERE staff_user_id = NEW.staff_user_id AND status = 'pending'), 0)
     > public.get_staff_commission_balance(NEW.staff_user_id) THEN
    RAISE EXCEPTION 'insufficient_commission_balance';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.apply_commission_payout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _bal numeric;
  _idem text;
BEGIN
  IF NEW.staff_user_id IS DISTINCT FROM OLD.staff_user_id OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'valor e conta do pagamento não mudam depois de criado';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'pending' OR NEW.status NOT IN ('paid', 'rejected') THEN
      RAISE EXCEPTION 'este pagamento já foi decidido';
    END IF;
  END IF;

  IF OLD.status = 'pending' AND NEW.status = 'paid' THEN
    _idem := 'comm_payout_' || NEW.id;
    IF EXISTS (SELECT 1 FROM public.staff_commissions_ledger WHERE idempotency_key = _idem) THEN
      RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext(NEW.staff_user_id::text));
    _bal := public.get_staff_commission_balance(NEW.staff_user_id);
    IF NEW.amount > _bal THEN
      RAISE EXCEPTION 'insufficient_commission_balance';
    END IF;
    INSERT INTO public.staff_commissions_ledger
      (staff_user_id, type, base_amount, pct, amount, balance_after, description, idempotency_key)
    VALUES
      (NEW.staff_user_id, 'payout', NEW.amount, 0, -NEW.amount, _bal - NEW.amount,
       COALESCE('Pagamento manual: ' || NEW.method, 'Pagamento de comissão'), _idem);
    NEW.processed_at := now();
    NEW.processed_by := auth.uid();
  ELSIF OLD.status = 'pending' AND NEW.status = 'rejected' THEN
    NEW.processed_at := now();
    NEW.processed_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.admin_create_commission_payout(_staff uuid, _amount numeric, _method text DEFAULT NULL, _notes text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _admin uuid := app_private.assert_admin(); _id uuid;
BEGIN
  INSERT INTO public.staff_commission_payouts(staff_user_id, amount, method, notes, status)
  VALUES (_staff, round(COALESCE(_amount, 0), 2), _method, _notes, 'pending')
  RETURNING id INTO _id;
  PERFORM app_private.admin_audit(_admin, 'commission_payout_create', 'staff_commission_payout', _id::text,
    jsonb_build_object('staff_user_id', _staff, 'amount', round(_amount, 2), 'method', _method));
  RETURN jsonb_build_object('id', _id, 'status', 'pending');
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_decide_commission_payout(_id uuid, _outcome text, _note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _admin uuid := app_private.assert_admin(); _p public.staff_commission_payouts%ROWTYPE;
  _n text := NULLIF(left(btrim(regexp_replace(COALESCE(_note, ''), '[[:cntrl:]<>]+', ' ', 'g')), 300), '');
BEGIN
  IF _outcome NOT IN ('paid', 'rejected') THEN RAISE EXCEPTION 'decisão inválida'; END IF;
  IF _outcome = 'rejected' AND length(COALESCE(_n, '')) < 5 THEN RAISE EXCEPTION 'explique o motivo da recusa (mínimo 5 caracteres)'; END IF;
  SELECT * INTO _p FROM public.staff_commission_payouts WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'pagamento não encontrado'; END IF;
  IF _p.status <> 'pending' THEN RAISE EXCEPTION 'este pagamento já foi decidido'; END IF;
  UPDATE public.staff_commission_payouts
     SET status = _outcome,
         notes = CASE WHEN _n IS NULL THEN notes ELSE left(concat_ws(' | ', notes, _n), 300) END
   WHERE id = _id;
  PERFORM app_private.admin_audit(_admin, 'commission_payout_' || _outcome, 'staff_commission_payout', _id::text,
    jsonb_build_object('staff_user_id', _p.staff_user_id, 'amount', _p.amount, 'note', _n));
  RETURN jsonb_build_object('id', _id, 'status', _outcome);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_create_commission_payout(uuid, numeric, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.admin_decide_commission_payout(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_create_commission_payout(uuid, numeric, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.admin_decide_commission_payout(uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_create_commission_payout(_staff uuid, _amount numeric, _method text DEFAULT NULL, _notes text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_create_commission_payout(_staff, _amount, _method, _notes); END $function$;
CREATE OR REPLACE FUNCTION public.admin_decide_commission_payout(_id uuid, _outcome text, _note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_decide_commission_payout(_id, _outcome, _note); END $function$;

REVOKE ALL ON FUNCTION public.admin_create_commission_payout(uuid, numeric, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_decide_commission_payout(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_commission_payout(uuid, numeric, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_decide_commission_payout(uuid, text, text) TO authenticated, service_role;
