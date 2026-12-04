-- Reserva de saldo (retenção): uma parte de cada venda fica presa por alguns dias antes de cair no saldo.
-- Regra geral da plataforma, por forma de pagamento (Pix, cartão, boleto) e, quando preciso, própria de um seller.
--
-- Como convive com o prazo do cartão (D+N, que já existia): a venda no cartão continua 100% presa até o D+N.
-- Se a reserva do cartão dura mais que o D+N, no D+N libera o que passa da reserva e a reserva fica até o dia dela.
-- `transactions.retained_amount` e `retained_until` continuam sendo "quanto está preso agora" e "quando sai o próximo
-- pedaço", então saldo, antecipação, disputas e telas não mudam. `reserve_amount`/`reserve_until` guardam a parte que é reserva.

SET LOCAL lock_timeout = '6s';

CREATE TABLE IF NOT EXISTS public.reserve_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,                                   -- nulo = regra da plataforma
  general_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (general_pct >= 0 AND general_pct <= 100),
  general_days integer NOT NULL DEFAULT 30 CHECK (general_days BETWEEN 1 AND 365),
  pix_pct numeric(5,2) CHECK (pix_pct IS NULL OR (pix_pct >= 0 AND pix_pct <= 100)),
  pix_days integer CHECK (pix_days IS NULL OR pix_days BETWEEN 1 AND 365),
  card_pct numeric(5,2) CHECK (card_pct IS NULL OR (card_pct >= 0 AND card_pct <= 100)),
  card_days integer CHECK (card_days IS NULL OR card_days BETWEEN 1 AND 365),
  boleto_pct numeric(5,2) CHECK (boleto_pct IS NULL OR (boleto_pct >= 0 AND boleto_pct <= 100)),
  boleto_days integer CHECK (boleto_days IS NULL OR boleto_days BETWEEN 1 AND 365),
  -- 'manual' = a equipe definiu para este seller; 'kept' = cópia da regra antiga, feita quando a regra geral mudou só para contas novas.
  origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'kept')),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS reserve_settings_user_key ON public.reserve_settings (user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS reserve_settings_global_key ON public.reserve_settings ((true)) WHERE user_id IS NULL;
ALTER TABLE public.reserve_settings ENABLE ROW LEVEL SECURITY;
-- Sem política: ninguém lê nem escreve direto. Tudo passa pelas funções abaixo.
REVOKE ALL ON public.reserve_settings FROM PUBLIC, anon, authenticated;
INSERT INTO public.reserve_settings (user_id, general_pct, general_days)
SELECT NULL, 0, 30 WHERE NOT EXISTS (SELECT 1 FROM public.reserve_settings WHERE user_id IS NULL);

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS reserve_amount numeric NOT NULL DEFAULT 0;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS reserve_until timestamptz;

-- ───────────────────────── a regra que vale para um seller ─────────────────────────

-- Linha em vigor: a do seller, se houver; senão a da plataforma.
CREATE OR REPLACE FUNCTION app_private.reserve_row(_user_id uuid)
RETURNS public.reserve_settings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT r FROM public.reserve_settings r
   WHERE r.user_id = _user_id OR r.user_id IS NULL
   ORDER BY (r.user_id IS NULL) LIMIT 1;
$function$;

-- Porcentagem e dias para uma forma de pagamento (o que a forma não define segue o geral). Forma desconhecida segue o geral.
CREATE OR REPLACE FUNCTION app_private.reserve_rule(_user_id uuid, _method text, OUT pct numeric, OUT days integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _r public.reserve_settings := app_private.reserve_row(_user_id);
BEGIN
  IF _r.id IS NULL THEN pct := 0; days := 30; RETURN; END IF;
  pct := COALESCE(CASE _method WHEN 'pix' THEN _r.pix_pct WHEN 'credit_card' THEN _r.card_pct WHEN 'boleto' THEN _r.boleto_pct END, _r.general_pct);
  days := COALESCE(CASE _method WHEN 'pix' THEN _r.pix_days WHEN 'credit_card' THEN _r.card_days WHEN 'boleto' THEN _r.boleto_days END, _r.general_days);
END
$function$;

CREATE OR REPLACE FUNCTION app_private.reserve_json(_r public.reserve_settings)
RETURNS jsonb LANGUAGE sql IMMUTABLE
AS $function$
  SELECT jsonb_build_object('general_pct', _r.general_pct, 'general_days', _r.general_days,
    'pix_pct', _r.pix_pct, 'pix_days', _r.pix_days, 'card_pct', _r.card_pct, 'card_days', _r.card_days,
    'boleto_pct', _r.boleto_pct, 'boleto_days', _r.boleto_days);
$function$;

-- ───────────────────────── aplicar na venda ─────────────────────────

-- Substitui apply_card_release_hold. Calcula quando a venda nasce e, se ela nasceu sem valor líquido ou sem nada preso,
-- de novo quando é paga (a regra que vale é a do momento em que o valor foi calculado; mudar a regra não mexe em venda antiga).
CREATE OR REPLACE FUNCTION public.apply_balance_hold()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _net numeric := COALESCE(NEW.net_amount, 0);
  _base timestamptz;
  _pct numeric; _days integer; _card_days integer;
  _reserve numeric;
BEGIN
  IF COALESCE(NEW.is_simulated, false) OR COALESCE(NEW.retention_released, false) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Só recalcula no momento em que a venda vira paga e ainda não tem nada preso.
    IF NOT (NEW.status IN ('approved', 'paid', 'completed') AND COALESCE(OLD.status, '') NOT IN ('approved', 'paid', 'completed')) THEN RETURN NEW; END IF;
    IF COALESCE(NEW.retained_amount, 0) > 0 OR COALESCE(NEW.reserve_amount, 0) > 0 THEN RETURN NEW; END IF;
    _base := now();
  ELSE
    _base := COALESCE(NEW.created_at, now());
  END IF;
  IF _net <= 0 THEN RETURN NEW; END IF;

  SELECT r.pct, r.days INTO _pct, _days FROM app_private.reserve_rule(NEW.user_id, NEW.payment_method) r;
  _reserve := LEAST(_net, round(_net * COALESCE(_pct, 0) / 100, 2));

  IF NEW.payment_method = 'credit_card' THEN
    _card_days := public.get_card_release_days(NEW.user_id);
    -- Valor preso informado à mão é preservado, como antes.
    IF COALESCE(NEW.retained_amount, 0) = 0 THEN NEW.retained_amount := _net; END IF;
    IF NEW.retained_until IS NULL THEN NEW.retained_until := _base + make_interval(days => _card_days); END IF;
    -- A reserva só acrescenta algo se durar mais que o prazo do cartão.
    IF _reserve > 0 AND _days > _card_days THEN
      NEW.reserve_amount := LEAST(_reserve, NEW.retained_amount);
      NEW.reserve_until := _base + make_interval(days => _days);
    END IF;
  ELSIF _reserve > 0 AND COALESCE(NEW.retained_amount, 0) = 0 THEN
    NEW.retained_amount := _reserve;
    NEW.retained_until := _base + make_interval(days => _days);
    NEW.reserve_amount := _reserve;
    NEW.reserve_until := NEW.retained_until;
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS trg_apply_card_release_hold ON public.transactions;
DROP TRIGGER IF EXISTS trg_apply_balance_hold ON public.transactions;
-- O nome começa com "trg_a" de propósito: roda antes dos outros gatilhos BEFORE e, por ser BEFORE, antes do livro-caixa (AFTER).
CREATE TRIGGER trg_apply_balance_hold BEFORE INSERT OR UPDATE OF status ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.apply_balance_hold();
DROP FUNCTION IF EXISTS public.apply_card_release_hold();

-- ───────────────────────── liberar o que venceu ─────────────────────────

-- Mesmo nome (o agendamento de 5 em 5 minutos já chama esta função). Agora libera em duas etapas quando a venda tem
-- reserva que dura mais que o prazo do cartão.
CREATE OR REPLACE FUNCTION public.release_due_card_holds()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tx record;
  _bal numeric;
  _count integer := 0;
  _idem text;
  _part numeric;
BEGIN
  FOR _tx IN
    SELECT id, user_id, retained_amount, reserve_amount, reserve_until, payment_method
      FROM public.transactions
     WHERE status IN ('approved', 'paid', 'completed')
       AND retention_released = false
       AND retained_amount > 0
       AND retained_until IS NOT NULL
       AND retained_until <= now()
     ORDER BY retained_until ASC
     LIMIT 500
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(_tx.user_id::text));
    IF _tx.reserve_amount > 0 AND _tx.reserve_until IS NOT NULL AND _tx.reserve_until > now() AND _tx.retained_amount > _tx.reserve_amount THEN
      -- Primeira etapa: sai o que não é reserva; a reserva continua presa até o dia dela.
      _part := _tx.retained_amount - _tx.reserve_amount;
      _idem := 'tx_holdrelease_' || _tx.id;
      IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE idempotency_key = _idem) THEN
        _bal := public.get_ledger_balance(_tx.user_id);
        INSERT INTO public.financial_ledger (user_id, transaction_id, entry_type, amount, balance_after, description, idempotency_key)
        VALUES (_tx.user_id, _tx.id, 'retention_release', _part, _bal + _part, 'Liberação do prazo do cartão', _idem);
      END IF;
      UPDATE public.transactions SET retained_amount = _tx.reserve_amount, retained_until = _tx.reserve_until WHERE id = _tx.id;
    ELSE
      _idem := 'tx_retrelease_' || _tx.id;
      IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE idempotency_key = _idem) THEN
        _bal := public.get_ledger_balance(_tx.user_id);
        INSERT INTO public.financial_ledger (user_id, transaction_id, entry_type, amount, balance_after, description, idempotency_key)
        VALUES (_tx.user_id, _tx.id, 'retention_release', _tx.retained_amount, _bal + _tx.retained_amount,
                CASE WHEN _tx.reserve_amount > 0 THEN 'Liberação da reserva de saldo' ELSE 'Liberação de retenção (cartão)' END, _idem);
      END IF;
      UPDATE public.transactions SET retention_released = true WHERE id = _tx.id;
    END IF;
    _count := _count + 1;
  END LOOP;
  RETURN _count;
END
$function$;
REVOKE ALL ON FUNCTION public.release_due_card_holds() FROM PUBLIC, anon, authenticated;

-- ───────────────────────── o seller vê a própria regra ─────────────────────────

CREATE OR REPLACE FUNCTION public.get_my_reserve()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _me uuid := auth.uid(); _out jsonb := '{}'::jsonb; _m text; _pct numeric; _days integer;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  FOREACH _m IN ARRAY ARRAY['pix', 'credit_card', 'boleto'] LOOP
    SELECT r.pct, r.days INTO _pct, _days FROM app_private.reserve_rule(_me, _m) r;
    _out := _out || jsonb_build_object(_m, jsonb_build_object('pct', _pct, 'days', _days));
  END LOOP;
  RETURN _out || jsonb_build_object('card_release_days', public.get_card_release_days(_me));
END
$function$;
REVOKE ALL ON FUNCTION public.get_my_reserve() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_reserve() TO authenticated;

-- ───────────────────────── admin ─────────────────────────

CREATE OR REPLACE FUNCTION app_private.reserve_parse(_rule jsonb)
RETURNS public.reserve_settings
LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE _r public.reserve_settings; _k text; _v numeric;
BEGIN
  IF _rule IS NULL OR jsonb_typeof(_rule) <> 'object' THEN RAISE EXCEPTION 'regra inválida'; END IF;
  FOREACH _k IN ARRAY ARRAY['general_pct', 'general_days', 'pix_pct', 'pix_days', 'card_pct', 'card_days', 'boleto_pct', 'boleto_days'] LOOP
    IF _rule -> _k IS NULL OR jsonb_typeof(_rule -> _k) = 'null' THEN
      IF _k LIKE 'general%' THEN RAISE EXCEPTION 'informe a porcentagem e os dias da regra geral'; END IF;
      CONTINUE;
    END IF;
    IF jsonb_typeof(_rule -> _k) <> 'number' THEN RAISE EXCEPTION 'valor inválido em %', _k; END IF;
    _v := (_rule ->> _k)::numeric;
    IF _k LIKE '%_pct' THEN
      IF _v < 0 OR _v > 100 THEN RAISE EXCEPTION 'a porcentagem deve ficar entre 0 e 100'; END IF;
      IF _v <> round(_v, 2) THEN RAISE EXCEPTION 'a porcentagem aceita até duas casas'; END IF;
    ELSE
      IF _v <> trunc(_v) OR _v < 1 OR _v > 365 THEN RAISE EXCEPTION 'os dias devem ficar entre 1 e 365'; END IF;
    END IF;
  END LOOP;
  _r.general_pct := (_rule ->> 'general_pct')::numeric;  _r.general_days := (_rule ->> 'general_days')::integer;
  _r.pix_pct := (_rule ->> 'pix_pct')::numeric;          _r.pix_days := (_rule ->> 'pix_days')::integer;
  _r.card_pct := (_rule ->> 'card_pct')::numeric;        _r.card_days := (_rule ->> 'card_days')::integer;
  _r.boleto_pct := (_rule ->> 'boleto_pct')::numeric;    _r.boleto_days := (_rule ->> 'boleto_days')::integer;
  RETURN _r;
END
$function$;

-- _user_id nulo = regra da plataforma (_scope 'new' = só contas novas, quem já tem conta fica com a regra de hoje;
-- 'all' = todo mundo que não tem regra própria definida pela equipe). Com _user_id, regra própria do seller.
-- Só vale para as vendas feitas depois da mudança.
CREATE OR REPLACE FUNCTION app_private.admin_set_reserve(_user_id uuid, _rule jsonb, _scope text, _reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);
  _new public.reserve_settings := app_private.reserve_parse(_rule);
  _old public.reserve_settings;
  _s text := btrim(COALESCE(_scope, ''));
  _kept integer := 0; _cleared integer := 0;
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;

  IF _user_id IS NULL THEN
    IF _s NOT IN ('new', 'all') THEN RAISE EXCEPTION 'escolha a quem a regra vale'; END IF;
    SELECT * INTO _old FROM public.reserve_settings WHERE user_id IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.reserve_settings (user_id, general_pct, general_days) VALUES (NULL, 0, 30) RETURNING * INTO _old;
    END IF;
    IF _s = 'new' THEN
      IF app_private.reserve_json(_old) = app_private.reserve_json(_new) THEN RAISE EXCEPTION 'essa já é a regra atual'; END IF;
      INSERT INTO public.reserve_settings (user_id, general_pct, general_days, pix_pct, pix_days, card_pct, card_days, boleto_pct, boleto_days, origin, updated_by)
      SELECT p.user_id, _old.general_pct, _old.general_days, _old.pix_pct, _old.pix_days, _old.card_pct, _old.card_days, _old.boleto_pct, _old.boleto_days, 'kept', _admin
        FROM public.profiles p
       WHERE NOT EXISTS (SELECT 1 FROM public.reserve_settings x WHERE x.user_id = p.user_id);
      GET DIAGNOSTICS _kept = ROW_COUNT;
    ELSE
      SELECT count(*)::int INTO _cleared FROM public.reserve_settings WHERE origin = 'kept' AND user_id IS NOT NULL;
      IF app_private.reserve_json(_old) = app_private.reserve_json(_new) AND _cleared = 0 THEN RAISE EXCEPTION 'nada a mudar: a regra já é essa'; END IF;
      DELETE FROM public.reserve_settings WHERE origin = 'kept' AND user_id IS NOT NULL;
    END IF;
    UPDATE public.reserve_settings SET general_pct = _new.general_pct, general_days = _new.general_days, pix_pct = _new.pix_pct, pix_days = _new.pix_days,
           card_pct = _new.card_pct, card_days = _new.card_days, boleto_pct = _new.boleto_pct, boleto_days = _new.boleto_days,
           updated_by = _admin, updated_at = now()
     WHERE user_id IS NULL;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = _user_id) THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
    SELECT * INTO _old FROM public.reserve_settings WHERE user_id = _user_id FOR UPDATE;
    IF FOUND THEN
      IF _old.origin = 'manual' AND app_private.reserve_json(_old) = app_private.reserve_json(_new) THEN RAISE EXCEPTION 'essa já é a regra deste seller'; END IF;
      UPDATE public.reserve_settings SET general_pct = _new.general_pct, general_days = _new.general_days, pix_pct = _new.pix_pct, pix_days = _new.pix_days,
             card_pct = _new.card_pct, card_days = _new.card_days, boleto_pct = _new.boleto_pct, boleto_days = _new.boleto_days,
             origin = 'manual', updated_by = _admin, updated_at = now()
       WHERE user_id = _user_id;
    ELSE
      _old := app_private.reserve_row(_user_id);
      INSERT INTO public.reserve_settings (user_id, general_pct, general_days, pix_pct, pix_days, card_pct, card_days, boleto_pct, boleto_days, origin, updated_by)
      VALUES (_user_id, _new.general_pct, _new.general_days, _new.pix_pct, _new.pix_days, _new.card_pct, _new.card_days, _new.boleto_pct, _new.boleto_days, 'manual', _admin);
    END IF;
    INSERT INTO public.notifications (user_id, title, message, type)
    VALUES (_user_id, 'Retenção de saldo alterada',
            'A parte das suas vendas que fica retida antes de cair no saldo mudou. Veja a regra em Financeiro, Taxas. Vale para as vendas feitas daqui para frente.', 'info');
  END IF;

  PERFORM app_private.admin_audit(_admin, 'reserve_set', 'reserve_settings', COALESCE(_user_id::text, 'global'),
    jsonb_build_object('reason', _r, 'from', app_private.reserve_json(_old), 'to', app_private.reserve_json(_new),
      'scope', CASE WHEN _user_id IS NULL THEN _s ELSE 'seller' END, 'sellers_kept', _kept, 'kept_cleared', _cleared));
  RETURN jsonb_build_object('user_id', _user_id, 'to', app_private.reserve_json(_new), 'sellers_kept', _kept, 'kept_cleared', _cleared);
END
$function$;

-- Tira a regra própria: o seller volta a seguir a regra da plataforma.
CREATE OR REPLACE FUNCTION app_private.admin_clear_reserve(_user_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);
  _old public.reserve_settings;
BEGIN
  IF _user_id IS NULL THEN RAISE EXCEPTION 'seller não informado'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  DELETE FROM public.reserve_settings WHERE user_id = _user_id RETURNING * INTO _old;
  IF _old.id IS NULL THEN RAISE EXCEPTION 'este seller já segue a regra da plataforma'; END IF;
  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (_user_id, 'Retenção de saldo alterada',
          'A sua conta voltou a seguir a regra de retenção da plataforma. Veja em Financeiro, Taxas. Vale para as vendas feitas daqui para frente.', 'info');
  PERFORM app_private.admin_audit(_admin, 'reserve_clear', 'reserve_settings', _user_id::text,
    jsonb_build_object('reason', _r, 'from', app_private.reserve_json(_old), 'to', app_private.reserve_json(app_private.reserve_row(_user_id))));
  RETURN jsonb_build_object('user_id', _user_id);
END
$function$;

-- Tudo o que a tela do admin mostra: a regra da plataforma, quem tem regra própria, quanto está retido hoje e as últimas mudanças.
-- Com _user_id, devolve também a regra daquele seller (para o detalhe do seller).
CREATE OR REPLACE FUNCTION app_private.get_admin_reserve(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _g public.reserve_settings; _own public.reserve_settings;
  _sellers jsonb; _history jsonb; _held numeric; _held_txs integer; _kept integer;
BEGIN
  SELECT * INTO _g FROM public.reserve_settings WHERE user_id IS NULL;
  SELECT COALESCE(jsonb_agg(x.j ORDER BY x.updated_at DESC), '[]'::jsonb) INTO _sellers
    FROM (SELECT r.updated_at, app_private.reserve_json(r) || jsonb_build_object('user_id', r.user_id, 'updated_at', r.updated_at, 'email', p.email,
                   'name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email, 'Seller')) AS j
            FROM public.reserve_settings r LEFT JOIN public.profiles p ON p.user_id = r.user_id
           WHERE r.user_id IS NOT NULL AND r.origin = 'manual'
           ORDER BY r.updated_at DESC LIMIT 100) x;
  SELECT count(*)::int INTO _kept FROM public.reserve_settings WHERE user_id IS NOT NULL AND origin = 'kept';
  SELECT COALESCE(sum(LEAST(reserve_amount, retained_amount)), 0), count(*)::int INTO _held, _held_txs
    FROM public.transactions
   WHERE reserve_amount > 0 AND retained_amount > 0 AND NOT COALESCE(retention_released, false) AND status IN ('approved', 'paid', 'completed');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'entity_id', h.entity_id, 'details', h.details, 'created_at', h.created_at,
           'admin', h.admin_name, 'seller', h.seller_name) ORDER BY h.created_at DESC), '[]'::jsonb) INTO _history
    FROM (SELECT a.id, a.action, a.entity_id, a.details, a.created_at,
                 COALESCE(NULLIF(btrim(ap.full_name), ''), ap.email, 'Equipe') AS admin_name,
                 CASE WHEN a.entity_id = 'global' THEN NULL ELSE COALESCE(NULLIF(btrim(sp.full_name), ''), sp.email, 'Seller') END AS seller_name
            FROM public.audit_logs a
            LEFT JOIN public.profiles ap ON ap.user_id = a.admin_user_id
            LEFT JOIN public.profiles sp ON sp.user_id::text = a.entity_id
           WHERE a.action IN ('reserve_set', 'reserve_clear')
             AND (_user_id IS NULL OR a.entity_id = _user_id::text)
           ORDER BY a.created_at DESC LIMIT 20) h;
  IF _user_id IS NOT NULL THEN SELECT * INTO _own FROM public.reserve_settings WHERE user_id = _user_id; END IF;
  RETURN jsonb_build_object(
    'global', app_private.reserve_json(_g) || jsonb_build_object('updated_at', _g.updated_at),
    'sellers', _sellers, 'kept_count', _kept, 'held_total', _held, 'held_count', _held_txs, 'history', _history,
    'seller', CASE WHEN _user_id IS NULL THEN NULL
                   WHEN _own.id IS NULL THEN jsonb_build_object('own', false, 'rule', app_private.reserve_json(_g))
                   ELSE jsonb_build_object('own', true, 'origin', _own.origin, 'rule', app_private.reserve_json(_own), 'updated_at', _own.updated_at) END);
END
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_reserve(_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_admin_reserve(_user_id) $function$;

CREATE OR REPLACE FUNCTION public.admin_set_reserve(_user_id uuid, _rule jsonb, _scope text, _reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_reserve(_user_id, _rule, _scope, _reason); END $function$;

CREATE OR REPLACE FUNCTION public.admin_clear_reserve(_user_id uuid, _reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_clear_reserve(_user_id, _reason); END $function$;

REVOKE ALL ON FUNCTION app_private.reserve_row(uuid), app_private.reserve_rule(uuid, text), app_private.reserve_json(public.reserve_settings),
  app_private.reserve_parse(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.admin_set_reserve(uuid, jsonb, text, text), app_private.admin_clear_reserve(uuid, text), app_private.get_admin_reserve(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_reserve(uuid, jsonb, text, text), public.admin_clear_reserve(uuid, text), public.get_admin_reserve(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_reserve(uuid, jsonb, text, text), app_private.admin_clear_reserve(uuid, text), app_private.get_admin_reserve(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_reserve(uuid, jsonb, text, text), public.admin_clear_reserve(uuid, text), public.get_admin_reserve(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.apply_balance_hold() FROM PUBLIC, anon, authenticated;
