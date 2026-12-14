-- Saque em cripto: só USDT na rede TRON (TRC20), desligado por padrão e ligado pelo dono, conta por conta.
--
-- Antes desta migration o servidor já aceitava `withdrawal_type = 'crypto'` de QUALQUER seller (BTC, USDT e XMR),
-- com taxa de 5% + R$ 5,00 e sem cotação nenhuma: a tela estava escondida, mas o pedido passava para quem
-- chamasse a função direto. Agora:
--   1. só entra pedido de conta liberada em `crypto_withdraw_access` (o dono liga pela ficha do seller);
--   2. só USDT/TRC20, com o endereço conferido (formato e dígito verificador);
--   3. o valor em USDT sai de uma cotação guardada no servidor (`crypto_quotes`): preço do USDT em reais na
--      Binance + R$ 0,03, válida por 90 segundos, de uso único e só da conta que pediu;
--   4. a taxa é 5% do valor pedido (sem os R$ 5,00 e sem a taxa de saque do Pix);
--      taxa, acréscimo na cotação, validade, mínimo e limites são editáveis pelo dono (crypto_withdraw_settings);
--   5. cotação, USDT e endereço ficam travados no pedido; o dono envia por fora, cola o hash e o pedido fecha.
-- O preço da Binance fica só em `crypto_quotes`, que o seller não lê; no pedido vai a cotação final.

-- ── 1. Condições: uma linha só, editada pelo dono em Configurações (admin_set_crypto_terms) ──
CREATE TABLE IF NOT EXISTS public.crypto_withdraw_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  fee_pct numeric(5,2) NOT NULL DEFAULT 5 CHECK (fee_pct >= 0 AND fee_pct <= 30),
  spread numeric(6,4) NOT NULL DEFAULT 0.03 CHECK (spread >= 0 AND spread <= 1),
  quote_seconds integer NOT NULL DEFAULT 90 CHECK (quote_seconds BETWEEN 30 AND 600),
  min_usdt numeric(10,2) NOT NULL DEFAULT 1 CHECK (min_usdt >= 1 AND min_usdt <= 1000),
  first_limit numeric(12,2) NOT NULL DEFAULT 500 CHECK (first_limit >= 10),
  daily_limit numeric(12,2) NOT NULL DEFAULT 6000,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crypto_withdraw_settings_limits_chk CHECK (daily_limit >= first_limit AND daily_limit <= 200000)
);
INSERT INTO public.crypto_withdraw_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.crypto_withdraw_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crypto_withdraw_settings FROM PUBLIC, anon, authenticated;

-- fee_pct: taxa de saque (% do valor pedido). spread: reais somados ao preço do USDT na Binance.
CREATE OR REPLACE FUNCTION app_private.crypto_terms()
RETURNS TABLE(fee_pct numeric, spread numeric, quote_seconds integer, min_usdt numeric, first_limit numeric, daily_limit numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT COALESCE(s.fee_pct, 5), COALESCE(s.spread, 0.03), COALESCE(s.quote_seconds, 90), COALESCE(s.min_usdt, 1),
         COALESCE(s.first_limit, 500), COALESCE(s.daily_limit, 6000)
  FROM (SELECT true AS id) one LEFT JOIN public.crypto_withdraw_settings s ON s.id = one.id
$$;

-- ── 2. Liberação por conta ──
CREATE TABLE IF NOT EXISTS public.crypto_withdraw_access (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  reason text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crypto_withdraw_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crypto_withdraw_access FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.crypto_withdraw_enabled(_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT COALESCE((SELECT enabled FROM public.crypto_withdraw_access WHERE user_id = _user), false) $$;

-- ── 3. Cotações ──
CREATE TABLE IF NOT EXISTS public.crypto_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  market_price numeric(12,4) NOT NULL CHECK (market_price > 0),
  rate numeric(12,4) NOT NULL,
  fee_pct numeric(5,2) NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  withdrawal_id uuid,
  CONSTRAINT crypto_quotes_rate_chk CHECK (rate >= market_price)
);
CREATE INDEX IF NOT EXISTS crypto_quotes_user_idx ON public.crypto_quotes (user_id, created_at DESC);
ALTER TABLE public.crypto_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crypto_quotes FROM PUBLIC, anon, authenticated;

-- Só a função de borda `crypto-quote` (chave de serviço) cria cotação: é ela que busca o preço na Binance.
CREATE OR REPLACE FUNCTION app_private.create_crypto_quote(_user uuid, _market_price numeric, _source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t record; q public.crypto_quotes; _n integer;
BEGIN
  SELECT * INTO t FROM app_private.crypto_terms();
  IF _user IS NULL OR NOT app_private.crypto_withdraw_enabled(_user) THEN
    RAISE EXCEPTION 'O saque em cripto não está liberado para esta conta.' USING ERRCODE = '42501';
  END IF;
  -- Preço absurdo (erro da fonte) não vira cotação: falha fechada.
  IF _market_price IS NULL OR _market_price < 2 OR _market_price > 20 THEN
    RAISE EXCEPTION 'Cotação fora do esperado. Tente de novo em instantes.';
  END IF;
  SELECT count(*) INTO _n FROM public.crypto_quotes WHERE user_id = _user AND created_at > now() - interval '10 minutes';
  IF _n >= 40 THEN RAISE EXCEPTION 'Muitas cotações em pouco tempo. Aguarde alguns minutos.'; END IF;
  DELETE FROM public.crypto_quotes WHERE user_id = _user AND used_at IS NULL AND created_at < now() - interval '1 day';
  INSERT INTO public.crypto_quotes (user_id, market_price, rate, fee_pct, source, expires_at)
  VALUES (_user, round(_market_price, 4), round(_market_price, 4) + t.spread, t.fee_pct, left(COALESCE(_source, ''), 60),
          clock_timestamp() + make_interval(secs => t.quote_seconds))
  RETURNING * INTO q;
  RETURN jsonb_build_object('quote_id', q.id, 'rate', q.rate, 'fee_pct', q.fee_pct, 'expires_at', q.expires_at, 'seconds', t.quote_seconds);
END $function$;

CREATE OR REPLACE FUNCTION public.create_crypto_quote(_user uuid, _market_price numeric, _source text)
RETURNS jsonb LANGUAGE sql SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.create_crypto_quote(_user, _market_price, _source) $$;

-- ── 4. O pedido guarda a cotação, o USDT e, depois, o hash ──
ALTER TABLE public.withdrawals
  ADD COLUMN IF NOT EXISTS crypto_quote_id uuid,
  ADD COLUMN IF NOT EXISTS crypto_rate numeric(12,4),
  ADD COLUMN IF NOT EXISTS crypto_amount numeric(18,2),
  ADD COLUMN IF NOT EXISTS crypto_tx_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS withdrawals_crypto_tx_hash_key ON public.withdrawals (crypto_tx_hash) WHERE crypto_tx_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS withdrawals_crypto_quote_key ON public.withdrawals (crypto_quote_id) WHERE crypto_quote_id IS NOT NULL;
ALTER TABLE public.withdrawals DROP CONSTRAINT IF EXISTS withdrawals_crypto_tx_hash_chk;
ALTER TABLE public.withdrawals ADD CONSTRAINT withdrawals_crypto_tx_hash_chk CHECK (crypto_tx_hash IS NULL OR crypto_tx_hash ~ '^[0-9a-f]{64}$');

-- ── 5. Endereço TRON: Base58Check de 25 bytes, o primeiro 0x41 e os 4 últimos o começo do SHA-256 duplo ──
CREATE OR REPLACE FUNCTION app_private.tron_address_ok(_addr text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE
AS $function$
DECLARE
  alphabet constant text := '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  n numeric := 0; i integer; hex text := ''; b bytea;
BEGIN
  IF _addr IS NULL OR _addr !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$' THEN RETURN false; END IF;
  FOR i IN 1..34 LOOP n := n * 58 + (position(substr(_addr, i, 1) IN alphabet) - 1); END LOOP;
  -- div/mod: a divisão comum de numeric arredonda números deste tamanho e estragava a conta.
  FOR i IN 1..25 LOOP hex := lpad(to_hex(mod(n, 256)::integer), 2, '0') || hex; n := div(n, 256); END LOOP;
  IF n <> 0 THEN RETURN false; END IF;
  b := decode(hex, 'hex');
  IF get_byte(b, 0) <> 65 THEN RETURN false; END IF;
  RETURN substring(sha256(sha256(substring(b FROM 1 FOR 21))) FROM 1 FOR 4) = substring(b FROM 22 FOR 4);
END $function$;

-- ── 6. Taxa: cripto paga só os 5% (saem os R$ 5,00 fixos); o Pix não muda ──
CREATE OR REPLACE FUNCTION public.enforce_withdrawal_fee()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _fee numeric;
  _custom_fee numeric;
BEGIN
  IF NEW.amount IS NULL OR NEW.amount <= 0 OR NEW.amount > 500000 THEN
    RAISE EXCEPTION 'Valor de saque inválido (mínimo maior que zero; máximo R$ 500.000,00)';
  END IF;

  IF COALESCE(NEW.withdrawal_type, 'pix') = 'crypto' THEN
    SELECT ROUND(NEW.amount * t.fee_pct / 100, 2) INTO _fee FROM app_private.crypto_terms() t;
  ELSE
    SELECT withdrawal_fee INTO _custom_fee FROM public.custom_user_fees WHERE user_id = NEW.user_id LIMIT 1;
    IF _custom_fee IS NOT NULL THEN
      _fee := _custom_fee;
    ELSE
      SELECT value INTO _fee FROM public.fees WHERE name = 'Taxa de Saque' AND fee_type = 'fixed' LIMIT 1;
      _fee := COALESCE(_fee, 5.00);
    END IF;
  END IF;

  IF _fee < 0 THEN RAISE EXCEPTION 'Configuração de taxa de saque inválida'; END IF;

  NEW.fee_amount := ROUND(_fee, 2);
  NEW.net_amount := ROUND(NEW.amount - NEW.fee_amount, 2);
  NEW.status := 'pending';
  NEW.processed_at := NULL;

  IF NEW.net_amount <= 0 THEN
    RAISE EXCEPTION 'Valor insuficiente após taxa de saque de R$ %', NEW.fee_amount;
  END IF;
  RETURN NEW;
END $function$;

-- ── 7. A trava do pedido em cripto (roda depois da taxa, antes da conferência de saldo) ──
CREATE OR REPLACE FUNCTION app_private.crypto_withdrawal_terms_tg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE q public.crypto_quotes; t record;
BEGIN
  IF COALESCE(NEW.withdrawal_type, 'pix') <> 'crypto' THEN
    NEW.crypto_quote_id := NULL; NEW.crypto_rate := NULL; NEW.crypto_amount := NULL; NEW.crypto_tx_hash := NULL;
    RETURN NEW;
  END IF;
  SELECT * INTO t FROM app_private.crypto_terms();
  IF NOT app_private.crypto_withdraw_enabled(NEW.user_id) THEN
    RAISE EXCEPTION 'O saque em cripto não está liberado para esta conta.' USING ERRCODE = '42501';
  END IF;
  IF NEW.crypto_currency IS DISTINCT FROM 'USDT' OR NEW.crypto_network IS DISTINCT FROM 'TRC20' THEN
    RAISE EXCEPTION 'O saque em cripto é só em USDT na rede TRON (TRC20).';
  END IF;
  NEW.crypto_address := btrim(COALESCE(NEW.crypto_address, ''));
  IF NOT app_private.tron_address_ok(NEW.crypto_address) THEN
    RAISE EXCEPTION 'Endereço TRON inválido. Confira e cole de novo.';
  END IF;
  IF NEW.crypto_address = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' THEN
    RAISE EXCEPTION 'Esse é o endereço do contrato do USDT, não o de uma carteira.';
  END IF;
  NEW.pix_key_id := NULL; NEW.pix_copy_paste_code := NULL; NEW.bank_account_id := NULL;
  NEW.crypto_tx_hash := NULL; NEW.origin := 'manual';

  SELECT * INTO q FROM public.crypto_quotes WHERE id = NEW.crypto_quote_id AND user_id = NEW.user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotação não encontrada. Peça uma nova cotação.'; END IF;
  IF q.used_at IS NOT NULL THEN RAISE EXCEPTION 'Essa cotação já foi usada. Peça uma nova cotação.'; END IF;
  IF q.expires_at < clock_timestamp() THEN RAISE EXCEPTION 'A cotação venceu. Peça uma nova cotação.'; END IF;
  IF q.fee_pct IS DISTINCT FROM t.fee_pct THEN RAISE EXCEPTION 'As condições mudaram. Peça uma nova cotação.'; END IF;

  NEW.crypto_rate := q.rate;
  NEW.crypto_amount := trunc(NEW.net_amount / q.rate, 2);
  IF NEW.crypto_amount < t.min_usdt THEN
    RAISE EXCEPTION 'Valor baixo demais para saque em cripto: o mínimo é % USDT.', t.min_usdt;
  END IF;
  UPDATE public.crypto_quotes SET used_at = clock_timestamp(), withdrawal_id = NEW.id WHERE id = q.id;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_20_crypto_withdrawal_terms ON public.withdrawals;
CREATE TRIGGER trg_20_crypto_withdrawal_terms BEFORE INSERT ON public.withdrawals
  FOR EACH ROW EXECUTE FUNCTION app_private.crypto_withdrawal_terms_tg();

-- ── 8. Limites de cripto: primeiro saque e total por dia (dia de Brasília; antes o corte caía no dia UTC) ──
CREATE OR REPLACE FUNCTION public.validate_crypto_daily_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t record; _ever integer; _today numeric;
BEGIN
  IF COALESCE(NEW.withdrawal_type, 'pix') <> 'crypto' THEN RETURN NEW; END IF;
  SELECT * INTO t FROM app_private.crypto_terms();
  SELECT count(*) INTO _ever FROM public.withdrawals
   WHERE user_id = NEW.user_id AND withdrawal_type = 'crypto' AND status IN ('approved', 'pending');
  IF _ever = 0 AND NEW.amount > t.first_limit THEN
    RAISE EXCEPTION 'Primeiro saque crypto limitado a %. Depois dele, o limite é de % por dia.', app_private.fmt_brl(t.first_limit), app_private.fmt_brl(t.daily_limit);
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO _today FROM public.withdrawals
   WHERE user_id = NEW.user_id AND withdrawal_type = 'crypto' AND status IN ('approved', 'pending')
     AND created_at >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo';
  IF _today + NEW.amount > t.daily_limit THEN
    RAISE EXCEPTION 'Limite diário de saque crypto: %. Já solicitado hoje: %.', app_private.fmt_brl(t.daily_limit), app_private.fmt_brl(_today);
  END IF;
  RETURN NEW;
END $function$;

-- ── 9. Nem o admin reescreve cotação, USDT ou hash direto na tabela ──
CREATE OR REPLACE FUNCTION public.guard_withdrawal_direct_update()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.fee_amount IS DISTINCT FROM OLD.fee_amount OR NEW.net_amount IS DISTINCT FROM OLD.net_amount
     OR NEW.pix_key_id IS DISTINCT FROM OLD.pix_key_id OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
     OR NEW.withdrawal_type IS DISTINCT FROM OLD.withdrawal_type OR NEW.crypto_address IS DISTINCT FROM OLD.crypto_address
     OR NEW.crypto_network IS DISTINCT FROM OLD.crypto_network OR NEW.crypto_currency IS DISTINCT FROM OLD.crypto_currency
     OR NEW.crypto_quote_id IS DISTINCT FROM OLD.crypto_quote_id OR NEW.crypto_rate IS DISTINCT FROM OLD.crypto_rate
     OR NEW.crypto_amount IS DISTINCT FROM OLD.crypto_amount OR NEW.crypto_tx_hash IS DISTINCT FROM OLD.crypto_tx_hash
     OR NEW.pix_copy_paste_code IS DISTINCT FROM OLD.pix_copy_paste_code OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Valor, dono e destino do saque não podem ser alterados' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'rejected' THEN
    RAISE EXCEPTION 'Saque só é aprovado pelo servidor de pagamentos' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

-- ── 10. Aviso ao seller: no cripto, "aprovado" quer dizer enviado, com o hash ──
CREATE OR REPLACE FUNCTION public.notify_withdrawal_status_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_title text; v_message text; v_type text; v_link text := NULL;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.withdrawal_type = 'crypto' AND NEW.status = 'approved' THEN
      v_title := 'Saque em USDT enviado';
      v_message := 'Enviamos ' || replace(to_char(NEW.crypto_amount, 'FM999999999990.00'), '.', ',') || ' USDT para a carteira terminada em '
                   || right(NEW.crypto_address, 6) || ' (rede TRON). O hash da transação está em Saques.';
      v_type := 'success'; v_link := '/financeiro/saques?tab=cripto';
    ELSIF NEW.status = 'completed' OR NEW.status = 'paid' OR NEW.status = 'processed' THEN
      v_title := 'Saque concluído';
      v_message := 'Seu saque de ' || app_private.fmt_brl(NEW.amount) || ' foi pago com sucesso.';
      v_type := 'success';
    ELSIF NEW.status = 'approved' THEN
      v_title := 'Saque aprovado';
      v_message := 'Seu saque de ' || app_private.fmt_brl(NEW.amount) || ' foi aprovado e está sendo processado.';
      v_type := 'info';
    ELSIF NEW.status = 'rejected' OR NEW.status = 'failed' THEN
      v_title := 'Saque recusado';
      v_message := 'Seu saque de ' || app_private.fmt_brl(NEW.amount) || ' foi recusado. Entre em contato com o suporte se tiver dúvidas.';
      v_type := 'error';
    ELSE
      RETURN NEW;
    END IF;
    INSERT INTO public.notifications (user_id, title, message, type, link_path) VALUES (NEW.user_id, v_title, v_message, v_type, v_link);
  END IF;
  RETURN NEW;
END $function$;

-- ── 11. O que o seller lê sobre o próprio saque em cripto ──
CREATE OR REPLACE FUNCTION app_private.get_my_crypto_withdraw()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := auth.uid(); t record; _ever integer; _today numeric;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM app_private.crypto_terms();
  IF NOT app_private.crypto_withdraw_enabled(_uid) THEN RETURN jsonb_build_object('enabled', false); END IF;
  SELECT count(*) INTO _ever FROM public.withdrawals WHERE user_id = _uid AND withdrawal_type = 'crypto' AND status IN ('approved', 'pending');
  SELECT COALESCE(sum(amount), 0) INTO _today FROM public.withdrawals
   WHERE user_id = _uid AND withdrawal_type = 'crypto' AND status IN ('approved', 'pending')
     AND created_at >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo';
  RETURN jsonb_build_object('enabled', true, 'fee_pct', t.fee_pct, 'min_usdt', t.min_usdt, 'quote_seconds', t.quote_seconds,
    'first_limit', t.first_limit, 'daily_limit', t.daily_limit, 'first', _ever = 0, 'used_today', _today);
END $function$;

CREATE OR REPLACE FUNCTION public.get_my_crypto_withdraw()
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_my_crypto_withdraw() $$;

-- ── 12. Admin: ver e ligar/desligar por seller ──
CREATE OR REPLACE FUNCTION app_private.admin_get_crypto_withdraw(_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _admin uuid := app_private.assert_admin(); a public.crypto_withdraw_access; t record;
BEGIN
  SELECT * INTO t FROM app_private.crypto_terms();
  SELECT * INTO a FROM public.crypto_withdraw_access WHERE user_id = _user_id;
  RETURN jsonb_build_object(
    'enabled', COALESCE(a.enabled, false), 'reason', a.reason, 'updated_at', a.updated_at,
    'updated_by', (SELECT COALESCE(NULLIF(btrim(p.full_name), ''), p.email) FROM public.profiles p WHERE p.user_id = a.updated_by),
    'fee_pct', t.fee_pct, 'spread', t.spread, 'first_limit', t.first_limit, 'daily_limit', t.daily_limit,
    'pending', (SELECT count(*) FROM public.withdrawals w WHERE w.user_id = _user_id AND w.withdrawal_type = 'crypto' AND w.status = 'pending'),
    'sent', (SELECT count(*) FROM public.withdrawals w WHERE w.user_id = _user_id AND w.withdrawal_type = 'crypto' AND w.status = 'approved'),
    'sent_usdt', (SELECT COALESCE(sum(w.crypto_amount), 0) FROM public.withdrawals w WHERE w.user_id = _user_id AND w.withdrawal_type = 'crypto' AND w.status = 'approved'));
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_set_crypto_withdraw(_user_id uuid, _enabled boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 500);
  _was boolean;
BEGIN
  IF _enabled IS NULL THEN RAISE EXCEPTION 'escolha ligar ou desligar'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = _user_id) THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role IN ('admin', 'employee', 'manager', 'partner')) THEN
    RAISE EXCEPTION 'conta da equipe não saca em cripto';
  END IF;
  _was := app_private.crypto_withdraw_enabled(_user_id);
  IF _was = _enabled THEN RAISE EXCEPTION 'já está %', CASE WHEN _enabled THEN 'ligado' ELSE 'desligado' END; END IF;
  INSERT INTO public.crypto_withdraw_access (user_id, enabled, reason, updated_by, updated_at)
  VALUES (_user_id, _enabled, _r, _admin, now())
  ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, reason = EXCLUDED.reason, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM app_private.admin_audit(_admin, CASE WHEN _enabled THEN 'crypto_withdraw_enable' ELSE 'crypto_withdraw_disable' END,
    'seller', _user_id::text, jsonb_build_object('reason', _r));
  INSERT INTO public.notifications (user_id, title, message, type, link_path)
  VALUES (_user_id,
    CASE WHEN _enabled THEN 'Saque em USDT liberado' ELSE 'Saque em USDT desligado' END,
    CASE WHEN _enabled THEN 'Sua conta agora pode sacar em USDT pela rede TRON. A opção está em Saques.'
         ELSE 'O saque em USDT foi desligado na sua conta. Pedidos já feitos seguem em análise; o saque por Pix não muda.' END,
    'info', CASE WHEN _enabled THEN '/financeiro/saques?tab=cripto' END);
  RETURN jsonb_build_object('enabled', _enabled);
END $function$;

-- ── 12b. Admin: ler e mudar as condições (taxa, centavos em cima da cotação, validade, mínimo e limites) ──
CREATE OR REPLACE FUNCTION app_private.admin_get_crypto_terms()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _admin uuid := app_private.assert_admin(); t record; s public.crypto_withdraw_settings;
BEGIN
  SELECT * INTO t FROM app_private.crypto_terms();
  SELECT * INTO s FROM public.crypto_withdraw_settings WHERE id;
  RETURN jsonb_build_object('fee_pct', t.fee_pct, 'spread', t.spread, 'quote_seconds', t.quote_seconds, 'min_usdt', t.min_usdt,
    'first_limit', t.first_limit, 'daily_limit', t.daily_limit, 'updated_at', s.updated_at,
    'updated_by', (SELECT COALESCE(NULLIF(btrim(p.full_name), ''), p.email) FROM public.profiles p WHERE p.user_id = s.updated_by),
    'enabled_sellers', (SELECT count(*) FROM public.crypto_withdraw_access WHERE enabled),
    'pending', (SELECT count(*) FROM public.withdrawals WHERE withdrawal_type = 'crypto' AND status = 'pending'));
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_set_crypto_terms(_terms jsonb, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 500);
  o record; _fee numeric; _spread numeric; _secs integer; _min numeric; _first numeric; _daily numeric;
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF _terms IS NULL OR jsonb_typeof(_terms) <> 'object' THEN RAISE EXCEPTION 'condições inválidas'; END IF;
  SELECT * INTO o FROM app_private.crypto_terms();
  BEGIN
    _fee := round(COALESCE((_terms->>'fee_pct')::numeric, o.fee_pct), 2);
    _spread := round(COALESCE((_terms->>'spread')::numeric, o.spread), 4);
    _secs := COALESCE((_terms->>'quote_seconds')::integer, o.quote_seconds);
    _min := round(COALESCE((_terms->>'min_usdt')::numeric, o.min_usdt), 2);
    _first := round(COALESCE((_terms->>'first_limit')::numeric, o.first_limit), 2);
    _daily := round(COALESCE((_terms->>'daily_limit')::numeric, o.daily_limit), 2);
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'condições inválidas: use só números';
  END;
  IF _fee < 0 OR _fee > 30 THEN RAISE EXCEPTION 'a taxa fica entre 0%% e 30%%'; END IF;
  IF _spread < 0 OR _spread > 1 THEN RAISE EXCEPTION 'o acréscimo na cotação fica entre R$ 0,00 e R$ 1,00'; END IF;
  IF _secs < 30 OR _secs > 600 THEN RAISE EXCEPTION 'a validade da cotação fica entre 30 segundos e 10 minutos'; END IF;
  IF _min < 1 OR _min > 1000 THEN RAISE EXCEPTION 'o mínimo fica entre 1 e 1.000 USDT'; END IF;
  IF _first < 10 THEN RAISE EXCEPTION 'o limite do primeiro saque não pode ser menor que R$ 10,00'; END IF;
  IF _daily < _first OR _daily > 200000 THEN RAISE EXCEPTION 'o limite por dia fica entre o do primeiro saque e R$ 200.000,00'; END IF;
  IF (_fee, _spread, _secs, _min, _first, _daily) = (o.fee_pct, o.spread, o.quote_seconds, o.min_usdt, o.first_limit, o.daily_limit) THEN
    RAISE EXCEPTION 'nada a mudar: as condições já são essas';
  END IF;
  INSERT INTO public.crypto_withdraw_settings (id, fee_pct, spread, quote_seconds, min_usdt, first_limit, daily_limit, updated_by, updated_at)
  VALUES (true, _fee, _spread, _secs, _min, _first, _daily, _admin, now())
  ON CONFLICT (id) DO UPDATE SET fee_pct = EXCLUDED.fee_pct, spread = EXCLUDED.spread, quote_seconds = EXCLUDED.quote_seconds,
    min_usdt = EXCLUDED.min_usdt, first_limit = EXCLUDED.first_limit, daily_limit = EXCLUDED.daily_limit, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM app_private.admin_audit(_admin, 'crypto_terms_set', 'crypto_withdraw_settings', 'global', jsonb_build_object('reason', _r,
    'before', jsonb_build_object('fee_pct', o.fee_pct, 'spread', o.spread, 'quote_seconds', o.quote_seconds, 'min_usdt', o.min_usdt, 'first_limit', o.first_limit, 'daily_limit', o.daily_limit),
    'after', jsonb_build_object('fee_pct', _fee, 'spread', _spread, 'quote_seconds', _secs, 'min_usdt', _min, 'first_limit', _first, 'daily_limit', _daily)));
  RETURN jsonb_build_object('fee_pct', _fee, 'spread', _spread, 'quote_seconds', _secs, 'min_usdt', _min, 'first_limit', _first, 'daily_limit', _daily);
END $function$;

CREATE OR REPLACE FUNCTION public.admin_get_crypto_terms()
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.admin_get_crypto_terms() $$;

CREATE OR REPLACE FUNCTION public.admin_set_crypto_terms(_terms jsonb, _reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_crypto_terms(_terms, _reason); END $function$;

-- ── 13. Admin: fechar o pedido com o hash do envio ──
CREATE OR REPLACE FUNCTION app_private.admin_complete_crypto_withdrawal(_id uuid, _tx_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _h text := lower(regexp_replace(btrim(COALESCE(_tx_hash, '')), '^0x', '', 'i'));
  w public.withdrawals;
BEGIN
  IF _h !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'hash inválido: são 64 caracteres, de 0 a 9 e de a a f'; END IF;
  SELECT * INTO w FROM public.withdrawals WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR w.withdrawal_type IS DISTINCT FROM 'crypto' THEN RAISE EXCEPTION 'saque em cripto não encontrado'; END IF;
  IF w.status <> 'pending' THEN RAISE EXCEPTION 'esse saque já foi fechado'; END IF;
  IF w.crypto_amount IS NULL OR w.crypto_rate IS NULL THEN RAISE EXCEPTION 'pedido sem cotação travada: recuse e peça ao seller para refazer'; END IF;
  IF EXISTS (SELECT 1 FROM public.withdrawals WHERE crypto_tx_hash = _h) THEN RAISE EXCEPTION 'esse hash já fechou outro saque'; END IF;
  UPDATE public.withdrawals SET status = 'approved', crypto_tx_hash = _h, processed_by = _admin WHERE id = _id;
  PERFORM app_private.admin_audit(_admin, 'approve_withdrawal', 'withdrawal', _id::text,
    jsonb_build_object('type', 'crypto', 'usdt', w.crypto_amount, 'rate', w.crypto_rate, 'amount', w.amount, 'tx_hash', _h, 'seller', w.user_id));
  RETURN jsonb_build_object('id', _id, 'tx_hash', _h, 'usdt', w.crypto_amount);
END $function$;

CREATE OR REPLACE FUNCTION public.admin_get_crypto_withdraw(_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.admin_get_crypto_withdraw(_user_id) $$;

CREATE OR REPLACE FUNCTION public.admin_set_crypto_withdraw(_user_id uuid, _enabled boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_set_crypto_withdraw(_user_id, _enabled, _reason); END $function$;

CREATE OR REPLACE FUNCTION public.admin_complete_crypto_withdrawal(_id uuid, _tx_hash text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_complete_crypto_withdrawal(_id, _tx_hash); END $function$;

-- ── 14. Quem pode chamar o quê ──
REVOKE ALL ON FUNCTION app_private.crypto_terms(), app_private.crypto_withdraw_enabled(uuid), app_private.tron_address_ok(text),
  app_private.crypto_withdrawal_terms_tg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.create_crypto_quote(uuid, numeric, text), public.create_crypto_quote(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.create_crypto_quote(uuid, numeric, text), public.create_crypto_quote(uuid, numeric, text) TO service_role;
REVOKE ALL ON FUNCTION app_private.get_my_crypto_withdraw(), public.get_my_crypto_withdraw(),
  app_private.admin_get_crypto_withdraw(uuid), public.admin_get_crypto_withdraw(uuid),
  app_private.admin_set_crypto_withdraw(uuid, boolean, text), public.admin_set_crypto_withdraw(uuid, boolean, text),
  app_private.admin_complete_crypto_withdrawal(uuid, text), public.admin_complete_crypto_withdrawal(uuid, text),
  app_private.admin_get_crypto_terms(), public.admin_get_crypto_terms(),
  app_private.admin_set_crypto_terms(jsonb, text), public.admin_set_crypto_terms(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_my_crypto_withdraw(), public.get_my_crypto_withdraw(),
  app_private.admin_get_crypto_withdraw(uuid), public.admin_get_crypto_withdraw(uuid),
  app_private.admin_set_crypto_withdraw(uuid, boolean, text), public.admin_set_crypto_withdraw(uuid, boolean, text),
  app_private.admin_complete_crypto_withdrawal(uuid, text), public.admin_complete_crypto_withdrawal(uuid, text),
  app_private.admin_get_crypto_terms(), public.admin_get_crypto_terms(),
  app_private.admin_set_crypto_terms(jsonb, text), public.admin_set_crypto_terms(jsonb, text) TO authenticated, service_role;
