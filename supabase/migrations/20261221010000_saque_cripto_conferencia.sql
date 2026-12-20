-- Saque em cripto: conferir antes de enviar e poder corrigir o hash (revisão do admin, 2026-12-21;
-- relatório admin-05, A2 e B10).
-- Como era:
--   * admin_complete_crypto_withdrawal só olhava tipo, situação e cotação. Conta com saldo congelado ou bloqueada
--     passava; o bloqueio de saque da equipe só era barrado pelo gatilho trg_staff_withdrawal_block, com a mensagem
--     genérica "Saques bloqueados para análise", e isso DEPOIS que o dono já tinha mandado o USDT (o diálogo manda
--     enviar da carteira e só então colar o hash). O pedido continuava pendente e podia ser recusado, devolvendo o
--     saldo: pagamento em dobro.
--   * Hash colado errado não tinha conserto: depois de "Marcar como enviado" nenhuma função trocava o hash e a escrita
--     direta é barrada.
-- Agora:
--   * NOVA admin_crypto_withdrawal_check(_id): o que impede pagar este pedido agora (lista `blockers` com
--     `code` e `message`; `ok` = pode enviar). A tela deve chamar ao abrir o diálogo "Informar envio", ANTES de
--     mandar enviar, e desligar o envio se `ok` for falso. Só leitura, sem senha.
--   * admin_complete_crypto_withdrawal recusa com mensagem própria quando a conta está com saldo congelado, com
--     bloqueio de saque da equipe ou fora de `approved` (mesma assinatura, senha recente como antes).
--   * NOVA admin_fix_crypto_withdrawal_hash(_id, _tx_hash, _reason): troca o hash de um saque cripto já fechado,
--     com senha recente, motivo >= 5 e auditoria `crypto_hash_fix` com o hash anterior e o novo. O seller passa a
--     ver o hash novo. (O comprovante em arquivo já tem admin_set_withdrawal_proof, de 20261220030000, que guarda o
--     anterior na auditoria.)

CREATE OR REPLACE FUNCTION app_private.crypto_withdrawal_blockers(_w public.withdrawals)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(b ORDER BY b->>'code'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('code', 'balance_frozen', 'message', 'O saldo desta conta está congelado. Não envie: descongele ou recuse o pedido.') AS b
     WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _w.user_id AND COALESCE(p.balance_frozen, false))
    UNION ALL
    SELECT jsonb_build_object('code', 'withdrawal_block', 'message', 'A equipe bloqueou os saques deste seller para análise: ' || COALESCE(left(b.reason, 200), 'sem motivo') || '. Não envie.')
      FROM public.seller_withdrawal_blocks b WHERE b.seller_user_id = _w.user_id AND b.active
    UNION ALL
    SELECT jsonb_build_object('code', 'account_status', 'message', 'A conta está ' || COALESCE(p.account_status, 'sem situação') || ', não aprovada. Não envie.')
      FROM public.profiles p WHERE p.user_id = _w.user_id AND p.account_status IS DISTINCT FROM 'approved'
    UNION ALL
    SELECT jsonb_build_object('code', 'not_pending', 'message', 'Este pedido já foi fechado.') WHERE _w.status <> 'pending'
    UNION ALL
    SELECT jsonb_build_object('code', 'no_quote', 'message', 'Pedido sem cotação travada: recuse e peça ao seller para refazer.')
     WHERE _w.crypto_amount IS NULL OR _w.crypto_rate IS NULL
  ) x
$function$;
REVOKE ALL ON FUNCTION app_private.crypto_withdrawal_blockers(public.withdrawals) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.admin_crypto_withdrawal_check(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _admin uuid := app_private.assert_admin(); w public.withdrawals; _b jsonb;
BEGIN
  SELECT * INTO w FROM public.withdrawals WHERE id = _id;
  IF NOT FOUND OR w.withdrawal_type IS DISTINCT FROM 'crypto' THEN RAISE EXCEPTION 'saque em cripto não encontrado'; END IF;
  _b := app_private.crypto_withdrawal_blockers(w);
  RETURN jsonb_build_object('id', _id, 'ok', jsonb_array_length(_b) = 0, 'blockers', _b,
                            'usdt', w.crypto_amount, 'address', w.crypto_address, 'network', w.crypto_network);
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_complete_crypto_withdrawal(_id uuid, _tx_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _h text := lower(regexp_replace(btrim(COALESCE(_tx_hash, '')), '^0x', '', 'i'));
  w public.withdrawals;
  _b jsonb;
BEGIN
  IF _h !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'hash inválido: são 64 caracteres, de 0 a 9 e de a a f'; END IF;
  SELECT * INTO w FROM public.withdrawals WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR w.withdrawal_type IS DISTINCT FROM 'crypto' THEN RAISE EXCEPTION 'saque em cripto não encontrado'; END IF;
  IF w.status <> 'pending' THEN RAISE EXCEPTION 'esse saque já foi fechado'; END IF;
  IF w.crypto_amount IS NULL OR w.crypto_rate IS NULL THEN RAISE EXCEPTION 'pedido sem cotação travada: recuse e peça ao seller para refazer'; END IF;
  PERFORM 1 FROM public.profiles WHERE user_id = w.user_id FOR UPDATE;
  _b := app_private.crypto_withdrawal_blockers(w);
  IF jsonb_array_length(_b) > 0 THEN RAISE EXCEPTION '%', _b->0->>'message' USING HINT = _b->0->>'code'; END IF;
  IF EXISTS (SELECT 1 FROM public.withdrawals WHERE crypto_tx_hash = _h) THEN RAISE EXCEPTION 'esse hash já fechou outro saque'; END IF;
  UPDATE public.withdrawals SET status = 'approved', crypto_tx_hash = _h, processed_by = _admin WHERE id = _id;
  PERFORM app_private.admin_audit(_admin, 'approve_withdrawal', 'withdrawal', _id::text,
    jsonb_build_object('type', 'crypto', 'usdt', w.crypto_amount, 'rate', w.crypto_rate, 'amount', w.amount, 'tx_hash', _h, 'seller', w.user_id));
  RETURN jsonb_build_object('id', _id, 'tx_hash', _h, 'usdt', w.crypto_amount);
END $function$;

CREATE OR REPLACE FUNCTION app_private.admin_fix_crypto_withdrawal_hash(_id uuid, _tx_hash text, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _h text := lower(regexp_replace(btrim(COALESCE(_tx_hash, '')), '^0x', '', 'i'));
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  w public.withdrawals;
BEGIN
  IF _h !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'hash inválido: são 64 caracteres, de 0 a 9 e de a a f'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT * INTO w FROM public.withdrawals WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR w.withdrawal_type IS DISTINCT FROM 'crypto' THEN RAISE EXCEPTION 'saque em cripto não encontrado'; END IF;
  IF w.crypto_tx_hash IS NULL OR w.status NOT IN ('approved', 'completed', 'paid') THEN RAISE EXCEPTION 'este saque ainda não teve o envio informado'; END IF;
  IF w.crypto_tx_hash = _h THEN RAISE EXCEPTION 'nada a mudar: o hash já é esse'; END IF;
  IF EXISTS (SELECT 1 FROM public.withdrawals WHERE crypto_tx_hash = _h AND id <> _id) THEN RAISE EXCEPTION 'esse hash já fechou outro saque'; END IF;
  UPDATE public.withdrawals SET crypto_tx_hash = _h WHERE id = _id;
  PERFORM app_private.admin_audit(_admin, 'crypto_hash_fix', 'withdrawal', _id::text,
    jsonb_build_object('before', w.crypto_tx_hash, 'after', _h, 'reason', _r, 'seller', w.user_id, 'usdt', w.crypto_amount));
  RETURN jsonb_build_object('id', _id, 'tx_hash', _h, 'previous', w.crypto_tx_hash);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_crypto_withdrawal_check(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.admin_fix_crypto_withdrawal_hash(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_crypto_withdrawal_check(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.admin_fix_crypto_withdrawal_hash(uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_crypto_withdrawal_check(_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_crypto_withdrawal_check(_id) $function$;
CREATE OR REPLACE FUNCTION public.admin_fix_crypto_withdrawal_hash(_id uuid, _tx_hash text, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); RETURN app_private.admin_fix_crypto_withdrawal_hash(_id, _tx_hash, _reason); END $function$;

REVOKE ALL ON FUNCTION public.admin_crypto_withdrawal_check(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_fix_crypto_withdrawal_hash(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crypto_withdrawal_check(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_fix_crypto_withdrawal_hash(uuid, text, text) TO authenticated, service_role;
