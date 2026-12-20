-- Disputa de reembolso perdida pelo seller cria o repasse ao comprador (revisão do admin, 2026-12-20;
-- relatório admin-09, A1).
-- Como era: ao decidir a favor do cliente uma disputa do tipo `refund`, handle_dispute_balance confirmava o débito
-- do seller (o valor congelado na abertura, mais a taxa quando a regra manda ficar com ela) e marcava a venda como
-- `refunded`, e mais nada: só seller_refund_transaction e admin_refund_transaction chamam enqueue_refund, então não
-- nascia pedido em "Pendentes de aprovação", ninguém era lembrado de devolver o dinheiro ao comprador e não ficava
-- comprovante. Depois disso "Reembolsar venda" recusava a venda (já totalmente reembolsada) e não havia como
-- registrar o repasse.
-- Agora: um gatilho AFTER UPDATE em `disputes` cria o pedido em refund_requests (`pending_confirmation`) quando uma
-- disputa `refund` passa para `resolved_buyer`, com:
--   amount         = valor da disputa (o que ainda não tinha sido reembolsado quando ela abriu);
--   debited_amount = o que saiu do seller por ela (congelado na abertura + taxa não devolvida, se houver);
--   fee_returned   = a taxa devolvida, quando a regra do reembolso devolve a taxa;
--   tx_status_before = 'approved' (é para onde a venda volta se o admin marcar "Não efetivada").
-- A venda ganha metadata.refund_payout_status = 'pending_confirmation' e refund_request_id, como no reembolso comum.
-- "Confirmar" e "Não efetivada" seguem por admin_decide_refund, sem mudança: "Não efetivada" devolve ao seller o
-- debited_amount e a venda volta a `approved` (a disputa continua registrada como decidida a favor do cliente).

CREATE OR REPLACE FUNCTION app_private.dispute_refund_payout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _tx public.transactions%ROWTYPE;
  _held numeric; _kept numeric; _fee_back numeric := 0; _id uuid;
BEGIN
  IF NEW.type <> 'refund' OR NEW.status <> 'resolved_buyer' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;
  SELECT * INTO _tx FROM public.transactions WHERE id = NEW.transaction_id;
  IF NOT FOUND OR COALESCE(_tx.is_simulated, false) OR COALESCE(NEW.amount, 0) <= 0 THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.refund_requests WHERE transaction_id = NEW.transaction_id AND status = 'pending_confirmation') THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO _held FROM public.financial_ledger WHERE idempotency_key = 'dispute_open_' || NEW.id;
  SELECT COALESCE(SUM(amount), 0) INTO _kept FROM public.financial_ledger WHERE idempotency_key = 'dispute_fee_keep_' || NEW.id;
  IF _kept = 0 AND app_private.refund_returns_fee() AND COALESCE(_tx.amount, 0) > 0 THEN
    _fee_back := ROUND(COALESCE(_tx.fee_amount, 0) * NEW.amount / _tx.amount, 2);
  END IF;

  INSERT INTO public.refund_requests(transaction_id, seller_user_id, amount, debited_amount, reason, requested_by, requested_role, tx_status_before, fee_returned)
  VALUES (NEW.transaction_id, NEW.seller_user_id, ROUND(LEAST(NEW.amount, _tx.amount), 2), ROUND(_held + _kept, 2),
          left('Disputa de reembolso decidida a favor do cliente: ' || COALESCE(NULLIF(btrim(NEW.reason), ''), 'sem motivo registrado'), 1000),
          COALESCE(auth.uid(), NEW.admin_user_id, NEW.seller_user_id), 'admin', 'approved', _fee_back)
  RETURNING id INTO _id;

  UPDATE public.transactions
     SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('refund_payout_status', 'pending_confirmation', 'refund_request_id', _id, 'refund_from_dispute', NEW.id)
   WHERE id = NEW.transaction_id;

  INSERT INTO public.dispute_events(dispute_id, actor_id, event, note)
  VALUES (NEW.id, auth.uid(), 'refund_payout_queued', 'Pedido de repasse ao comprador criado em Pendentes de aprovação.');
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION app_private.dispute_refund_payout() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zz_dispute_refund_payout ON public.disputes;
CREATE TRIGGER trg_zz_dispute_refund_payout
  AFTER UPDATE OF status ON public.disputes
  FOR EACH ROW EXECUTE FUNCTION app_private.dispute_refund_payout();
