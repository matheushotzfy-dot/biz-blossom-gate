-- Disputas do admin: referência do banco ao abrir, análise só na carteira e venda com reembolso pendente
-- (revisão do admin, 2026-12-22; relatório admin-09 B17 e pedidos do coordenador 9 a 11).
-- Como era (20261125160000_admin_disputes.sql e 20260929064611):
--   * admin_open_dispute não aceitava a referência do banco/adquirente (só system_open_med gravava external_ref).
--   * admin_set_dispute_review deixava qualquer conta com a permissão financeira `dispute_review` (semeada ligada para
--     gerente) pôr QUALQUER disputa em análise, de seller fora da carteira dela.
--   * open_dispute_core abria disputa numa venda com reembolso aguardando confirmação. O valor congelado saía do que
--     faltava reembolsar; se depois o reembolso fosse marcado "Não efetivada", o saldo voltava ao seller com a venda em
--     disputa, e uma derrota na disputa só debitava a parte congelada.
-- Agora:
--   * admin_open_dispute(_transaction_id, _type, _reason, _deadline_days DEFAULT 7, _external_ref DEFAULT NULL): a de
--     quatro parâmetros sai e entra esta (a chamada de hoje continua valendo). `_external_ref` (3 a 120 caracteres) é
--     gravado na disputa e não pode repetir ("essa referência já está em outra disputa").
--   * Pelo admin, abrir disputa em venda com reembolso aguardando confirmação é recusado ("decida antes o reembolso
--     pendente desta venda em Pendentes de aprovação"). Pela adquirente (system_open_med) continua abrindo, porque o MED
--     existe no banco de qualquer jeito, e o histórico da disputa ganha a anotação `refund_pending_at_open`.
--   * admin_set_dispute_review: o admin passa sempre; quem não é admin só põe em análise disputa de seller da própria
--     carteira ativa (app_private.staff_reaches_seller), senão "disputa fora da sua carteira".

DROP FUNCTION IF EXISTS public.admin_open_dispute(uuid, text, text, integer);
DROP FUNCTION IF EXISTS app_private.admin_open_dispute(uuid, text, text, integer);

CREATE OR REPLACE FUNCTION app_private.admin_open_dispute(_transaction_id uuid, _type text, _reason text, _deadline_days integer DEFAULT 7, _external_ref text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _ref text := NULLIF(left(btrim(regexp_replace(COALESCE(_external_ref, ''), '[[:cntrl:]<>]+', ' ', 'g')), 120), '');
  _id uuid;
BEGIN
  IF _ref IS NOT NULL THEN
    IF length(_ref) < 3 THEN RAISE EXCEPTION 'a referência do banco precisa de pelo menos 3 caracteres'; END IF;
    IF EXISTS (SELECT 1 FROM public.disputes WHERE external_ref = _ref) THEN RAISE EXCEPTION 'essa referência já está em outra disputa'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.refund_requests WHERE transaction_id = _transaction_id AND status = 'pending_confirmation') THEN
    RAISE EXCEPTION 'decida antes o reembolso pendente desta venda em Pendentes de aprovação';
  END IF;
  _id := app_private.open_dispute_core(_transaction_id, _type, _reason, _deadline_days, _admin, _ref);
  PERFORM app_private.admin_audit(_admin, 'dispute_open', 'dispute', _id::text,
    jsonb_build_object('transaction_id', _transaction_id, 'type', _type, 'external_ref', _ref));
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION app_private.admin_open_dispute(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_open_dispute(uuid, text, text, integer, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_open_dispute(_transaction_id uuid, _type text, _reason text, _deadline_days integer DEFAULT 7, _external_ref text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_open_dispute(_transaction_id, _type, _reason, _deadline_days, _external_ref); END $function$;
REVOKE ALL ON FUNCTION public.admin_open_dispute(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_open_dispute(uuid, text, text, integer, text) TO authenticated, service_role;

-- MED vindo da adquirente em venda com reembolso pendente: abre, mas deixa anotado
CREATE OR REPLACE FUNCTION app_private.note_refund_pending_on_dispute()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.refund_requests WHERE transaction_id = NEW.transaction_id AND status = 'pending_confirmation') THEN
    INSERT INTO public.dispute_events(dispute_id, actor_id, event, note)
    VALUES (NEW.id, NULL, 'refund_pending_at_open',
            'A venda tinha um reembolso aguardando confirmação quando a disputa abriu. Confira em Pendentes de aprovação antes de decidir.');
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app_private.note_refund_pending_on_dispute() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_zz_note_refund_pending_on_dispute ON public.disputes;
CREATE TRIGGER trg_zz_note_refund_pending_on_dispute AFTER INSERT ON public.disputes
  FOR EACH ROW EXECUTE FUNCTION app_private.note_refund_pending_on_dispute();

-- análise só na carteira de quem não é admin
CREATE OR REPLACE FUNCTION app_private.admin_set_dispute_review(_dispute_id uuid, _note text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := auth.uid(); _seller uuid;
BEGIN
  IF _uid IS NULL OR NOT app_private.has_financial_permission(_uid, 'dispute_review') THEN RAISE EXCEPTION 'not authorized'; END IF;
  SELECT seller_user_id INTO _seller FROM public.disputes WHERE id = _dispute_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'disputa não encontrada'; END IF;
  IF NOT public.has_role(_uid, 'admin'::app_role) AND NOT app_private.staff_reaches_seller(_uid, _seller) THEN
    RAISE EXCEPTION 'disputa fora da sua carteira';
  END IF;
  UPDATE public.disputes SET status = 'in_review' WHERE id = _dispute_id AND status = 'open';
  IF NOT FOUND THEN RAISE EXCEPTION 'disputa não está aberta'; END IF;
  INSERT INTO public.dispute_events(dispute_id, actor_id, event, note) VALUES (_dispute_id, _uid, 'in_review', left(btrim(COALESCE(_note, '')), 2000));
  PERFORM app_private.admin_audit(_uid, 'dispute_review', 'dispute', _dispute_id::text, '{}'::jsonb);
END $function$;
