-- Comissão do gerente: uma parte da TAXA que a venda gerou, não do valor da venda.
--
-- Antes: comissão = % do líquido do seller (transactions.net_amount).
-- Agora: comissão = % de transactions.fee_amount, a taxa que a plataforma cobrou naquela venda
-- (percentual + valor fixo). Exemplo: venda de R$ 100 com taxa de 5% + R$ 1,99 gera R$ 6,99 de taxa;
-- gerente com 20% recebe R$ 1,40.
--
-- Regras que continuam: só gerente ganha (resolve_commission_staff), uma comissão por venda
-- (idempotency_key), reembolso total e chargeback devolvem a comissão inteira daquela venda.
-- Regra nova: venda sem taxa (fee_amount nulo ou zero) não gera comissão, e a comissão nunca passa da taxa.
-- Quem cria o pagamento precisa gravar fee_amount até o momento em que a venda é aprovada.

ALTER TABLE public.staff_commission_config ALTER COLUMN base SET DEFAULT 'fee_amount';
UPDATE public.staff_commission_config SET base = 'fee_amount' WHERE base IS DISTINCT FROM 'fee_amount';

CREATE OR REPLACE FUNCTION public.apply_staff_commission_on_tx()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _staff uuid; _pct numeric; _base numeric; _amount numeric; _bal numeric; _idem text; _type text; _original public.staff_commissions_ledger%ROWTYPE;
BEGIN
 IF COALESCE(NEW.is_simulated,false) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
 IF NEW.status IN ('approved','paid','completed') AND (TG_OP='INSERT' OR OLD.status IS NULL OR OLD.status NOT IN ('approved','paid','completed')) THEN
   _staff:=public.resolve_commission_staff(NEW.user_id); IF _staff IS NULL THEN RETURN NEW; END IF;
   _pct:=LEAST(COALESCE(public.resolve_commission_pct(_staff,NEW.user_id),0),100); IF _pct<=0 THEN RETURN NEW; END IF;
   -- Base: a taxa cobrada nesta venda. Sem taxa não há comissão.
   _base:=GREATEST(COALESCE(NEW.fee_amount,0)-COALESCE(NEW.fee_refunded_amount,0),0);
   _amount:=round((_base*_pct/100)::numeric,2);
   IF _amount<=0 THEN RETURN NEW; END IF;
   _type:='accrual'; _idem:='comm_accrual_'||NEW.id||'_'||_staff;
 ELSIF NEW.status IN ('refunded','chargeback','chargedback','charged_back') THEN
   SELECT * INTO _original FROM public.staff_commissions_ledger WHERE transaction_id=NEW.id AND type='accrual' ORDER BY created_at ASC LIMIT 1;
   IF NOT FOUND OR EXISTS(SELECT 1 FROM public.staff_commissions_ledger WHERE transaction_id=NEW.id AND type LIKE 'clawback%') THEN RETURN NEW; END IF;
   _staff:=_original.staff_user_id; _pct:=_original.pct;
   _type:=CASE WHEN NEW.status='refunded' THEN 'clawback_refund' ELSE 'clawback_chargeback' END;
   _idem:=CASE WHEN NEW.status='refunded' THEN 'comm_refund_' ELSE 'comm_cb_' END||NEW.id||'_'||_staff;
   _amount:=-abs(_original.amount);
 ELSE RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.staff_commissions_ledger WHERE idempotency_key=_idem) THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(_staff::text)); _bal:=public.get_staff_commission_balance(_staff);
 INSERT INTO public.staff_commissions_ledger(staff_user_id,seller_user_id,transaction_id,type,base_amount,pct,amount,balance_after,description,idempotency_key)
 VALUES(_staff,NEW.user_id,NEW.id,_type,CASE WHEN _type='accrual' THEN _base ELSE _original.base_amount END,_pct,_amount,_bal+_amount,
   CASE _type WHEN 'accrual' THEN 'Comissão sobre a taxa da venda' WHEN 'clawback_refund' THEN 'Estorno: comissão original revertida' ELSE 'Chargeback: comissão original revertida' END,_idem);
 RETURN NEW;
END $function$;

-- configure_staff gravava a base antiga ('net_amount') na configuração. Troca só esse trecho da função
-- que existe, sem reescrever o resto; se o trecho não estiver lá, a migration para.
DO $$
DECLARE d text; old_part text := $q$VALUES(_user_id,_commission,'net_amount',true) ON CONFLICT(user_id) DO UPDATE SET base_pct=_commission;$q$;
  new_part text := $q$VALUES(_user_id,_commission,'fee_amount',true) ON CONFLICT(user_id) DO UPDATE SET base_pct=_commission, base='fee_amount';$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'app_private' AND p.proname = 'configure_staff';
  IF d IS NULL THEN RAISE EXCEPTION 'app_private.configure_staff não existe'; END IF;
  IF position(new_part in d) > 0 THEN RETURN; END IF;
  IF position(old_part in d) = 0 THEN RAISE EXCEPTION 'configure_staff não tem o trecho esperado da comissão'; END IF;
  EXECUTE replace(d, old_part, new_part);
END $$;

-- Saldo da comissão: era "o balance_after do lançamento mais recente", ordenado por created_at. Como created_at é a hora
-- em que a transação do banco começou, dois lançamentos na mesma transação (ou duas vendas aprovadas quase juntas)
-- podiam sair fora de ordem e o saldo perdia um deles (achado no teste desta migration: 1,40 + 2,40 dava 1,40).
-- Agora o saldo é a soma dos lançamentos, que não depende de ordem.
CREATE OR REPLACE FUNCTION public.get_staff_commission_balance(_staff uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT sum(amount) FROM public.staff_commissions_ledger WHERE staff_user_id = _staff), 0);
$function$;
CREATE INDEX IF NOT EXISTS idx_staff_commissions_ledger_staff ON public.staff_commissions_ledger (staff_user_id);

COMMENT ON COLUMN public.staff_commission_config.base_pct IS 'Parte (em %) da taxa de cada venda paga da carteira que vai para o gerente.';
COMMENT ON COLUMN public.staff_commissions_ledger.base_amount IS 'Na comissão de venda: a taxa (fee_amount) que a venda gerou. Lançamentos anteriores a 2026-12-14 guardavam o líquido do seller.';
