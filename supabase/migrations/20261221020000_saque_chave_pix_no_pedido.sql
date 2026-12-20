-- A chave Pix do saque fica gravada no próprio pedido (revisão do admin, 2026-12-21; relatório admin-05, A3).
-- Como era: o saque guardava só `pix_key_id` (ON DELETE SET NULL). Se o seller apagava ou trocava a chave depois de
-- pedir, o pedido ficava sem destino e a tela do admin ("Ver chave Pix") caía na chave mais antiga do seller e a
-- mostrava como destino, sem aviso: no dia em que houver pagamento Pix pelo painel, o admin pagaria para a chave errada.
-- Agora:
--   * withdrawals.pix_key_type, pix_key_masked e pix_key_enc (cifrada como pix_keys.key_value_enc, mesma chave
--     `field_v1`) são copiados de pix_keys no INSERT do saque (gatilho trg_11_snapshot_withdrawal_pix_key) e ninguém
--     muda depois (trg_02_lock_withdrawal_pix_snapshot). Saques já existentes com pix_key_id ainda válido são
--     preenchidos agora; os que já perderam a chave ficam sem cópia (a função abaixo diz isso).
--   * NOVA admin_reveal_withdrawal_pix_key(_id): devolve a chave DESTE pedido (tipo, valor, máscara), com senha
--     recente, limite de 60 por 10 minutos e auditoria `pii_reveal` (entity_type `withdrawal`). Sem cópia, devolve
--     `available = false` e `reason = 'key_removed'` ou `not_pix`, NUNCA outra chave do seller.
--   * get_admin_dashboard_data deixa de devolver o texto cifrado (`pix_key_enc`) dos saques; a máscara vai junto.

ALTER TABLE public.withdrawals ADD COLUMN IF NOT EXISTS pix_key_type text;
ALTER TABLE public.withdrawals ADD COLUMN IF NOT EXISTS pix_key_masked text;
ALTER TABLE public.withdrawals ADD COLUMN IF NOT EXISTS pix_key_enc bytea;
COMMENT ON COLUMN public.withdrawals.pix_key_enc IS 'Cópia cifrada da chave Pix no momento do pedido. Só o servidor lê (admin_reveal_withdrawal_pix_key).';

-- Observação: o seller e o admin leem a linha de saque pela API e veem pix_key_enc como texto cifrado (sem a chave
-- `field_v1` não abre). Tirar a coluna do SELECT exigiria trocar o privilégio de tabela por privilégio por coluna e
-- quebraria todo `select("*")` em withdrawals; fica como está.

CREATE OR REPLACE FUNCTION app_private.snapshot_withdrawal_pix_key()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.pix_key_id IS NOT NULL THEN
    SELECT k.key_type, k.key_value_masked, k.key_value_enc
      INTO NEW.pix_key_type, NEW.pix_key_masked, NEW.pix_key_enc
      FROM public.pix_keys k WHERE k.id = NEW.pix_key_id AND k.user_id = NEW.user_id;
  ELSE
    NEW.pix_key_type := NULL; NEW.pix_key_masked := NULL; NEW.pix_key_enc := NULL;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION app_private.lock_withdrawal_pix_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('app.pix_snapshot_backfill', true) = 'on' THEN RETURN NEW; END IF;
  NEW.pix_key_type := OLD.pix_key_type;
  NEW.pix_key_masked := OLD.pix_key_masked;
  NEW.pix_key_enc := OLD.pix_key_enc;
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION app_private.snapshot_withdrawal_pix_key() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.lock_withdrawal_pix_snapshot() FROM PUBLIC, anon;

-- preenche os pedidos antigos que ainda têm a chave
SELECT set_config('app.pix_snapshot_backfill', 'on', true);
UPDATE public.withdrawals w
   SET pix_key_type = k.key_type, pix_key_masked = k.key_value_masked, pix_key_enc = k.key_value_enc
  FROM public.pix_keys k
 WHERE k.id = w.pix_key_id AND k.user_id = w.user_id AND w.pix_key_enc IS NULL AND w.pix_key_masked IS NULL;
SELECT set_config('app.pix_snapshot_backfill', 'off', true);

DROP TRIGGER IF EXISTS trg_11_snapshot_withdrawal_pix_key ON public.withdrawals;
CREATE TRIGGER trg_11_snapshot_withdrawal_pix_key BEFORE INSERT ON public.withdrawals
  FOR EACH ROW EXECUTE FUNCTION app_private.snapshot_withdrawal_pix_key();
DROP TRIGGER IF EXISTS trg_02_lock_withdrawal_pix_snapshot ON public.withdrawals;
CREATE TRIGGER trg_02_lock_withdrawal_pix_snapshot BEFORE UPDATE OF pix_key_type, pix_key_masked, pix_key_enc ON public.withdrawals
  FOR EACH ROW EXECUTE FUNCTION app_private.lock_withdrawal_pix_snapshot();

CREATE OR REPLACE FUNCTION app_private.admin_reveal_withdrawal_pix_key(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'app_private', 'extensions'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  w public.withdrawals;
  _allowed boolean;
  _value text;
BEGIN
  SELECT * INTO w FROM public.withdrawals WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'saque não encontrado'; END IF;
  IF w.withdrawal_type IS DISTINCT FROM 'pix' THEN
    RETURN jsonb_build_object('id', _id, 'available', false, 'reason', 'not_pix');
  END IF;
  IF w.pix_key_enc IS NULL THEN
    RETURN jsonb_build_object('id', _id, 'available', false, 'reason', 'key_removed', 'key_type', w.pix_key_type, 'masked', w.pix_key_masked);
  END IF;
  SELECT rl.allowed INTO _allowed FROM public.bump_rate_limit('admin_wd_pix_reveal:' || _admin::text, 600, 60) rl LIMIT 1;
  IF NOT COALESCE(_allowed, false) THEN
    PERFORM app_private.admin_audit(_admin, 'pii_reveal_blocked', 'withdrawal', _id::text, jsonb_build_object('reason', 'rate_limit'));
    RAISE EXCEPTION 'muitas chaves reveladas em pouco tempo; espere alguns minutos';
  END IF;
  _value := extensions.pgp_sym_decrypt(w.pix_key_enc, encode(app_private.get_key('field_v1'), 'hex'));
  PERFORM app_private.admin_audit(_admin, 'pii_reveal', 'withdrawal', _id::text,
    jsonb_build_object('fields', jsonb_build_array('pix_key'), 'seller', w.user_id));
  RETURN jsonb_build_object('id', _id, 'available', true, 'key_type', w.pix_key_type, 'key_value', _value, 'masked', w.pix_key_masked);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_reveal_withdrawal_pix_key(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_reveal_withdrawal_pix_key(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_reveal_withdrawal_pix_key(_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_reveal_withdrawal_pix_key(_id); END $function$;
REVOKE ALL ON FUNCTION public.admin_reveal_withdrawal_pix_key(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reveal_withdrawal_pix_key(uuid) TO authenticated, service_role;

-- a carga da casca não leva o texto cifrado
CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;
SELECT pg_temp.patch_once(
  'app_private.get_admin_dashboard_data(timestamptz,timestamptz,integer,integer,integer,integer)'::regprocedure,
  $o$jsonb_agg(to_jsonb(w) ORDER BY w.created_at DESC)$o$,
  $n$jsonb_agg(to_jsonb(w) - 'pix_key_enc' ORDER BY w.created_at DESC)$n$,
  $m$to_jsonb(w) - 'pix_key_enc'$m$);
