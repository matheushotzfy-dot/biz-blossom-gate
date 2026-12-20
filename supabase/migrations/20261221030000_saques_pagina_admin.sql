-- Fila de saques do admin paginada no servidor (revisão do admin, 2026-12-21; relatório admin-05, M3 e B11).
-- Como era: a aba Saques usava a carga da casca (get_admin_dashboard_data, até 5.000 linhas, filtradas pela data do
-- PEDIDO). Saque decidido hoje mas pedido antes do período sumia da tela, "Aprovados/Taxas no período" eram por data
-- do pedido, o teto cortava os pendentes mais antigos e "Na fila" era somado no navegador.
-- Agora: NOVA get_admin_withdrawals_page(_status, _type, _search, _from, _to, _page, _page_size), só admin, sem senha.
--   _status: 'pending' (pending + processing, padrão), 'approved' (approved/completed/paid), 'rejected'
--            (rejected/failed/cancelled/canceled) ou 'all';
--   _type:   'all' (padrão), 'pix', 'crypto', 'pix_copy_paste' ou 'bank' (conta bancária);
--   _search: nome ou e-mail do seller, começo do id do saque, endereço ou hash da carteira (até 120 caracteres;
--            % e _ são texto);
--   _from/_to: período dos DECIDIDOS, pela data da decisão (processed_at; sem ela, a do pedido). Pendentes sempre
--            entram inteiros, de qualquer data: a fila não some por causa do período;
--   _page de 1, _page_size até 100 (padrão 25).
-- Devolve: items (pendentes mais antigos primeiro; decididos mais novos primeiro), com nome/e-mail/situação do seller,
-- saldo congelado e bloqueio de saque da equipe (para a tela desligar "Informar envio"), chave mascarada do pedido e
-- `pix_key_snapshot` (o pedido guarda a chave); total; summary (contagem e soma bruta/taxa/líquida por grupo de
-- situação, respeitando tipo, busca e período, para as pílulas); queue (fila inteira: quantos, quanto e o pedido mais
-- antigo, sem filtro nenhum); generated_at.

CREATE OR REPLACE FUNCTION app_private.withdrawal_group(_status text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $function$
  SELECT CASE
    WHEN _status IN ('pending', 'processing') THEN 'pending'
    WHEN _status IN ('approved', 'completed', 'paid') THEN 'approved'
    WHEN _status IN ('rejected', 'failed', 'cancelled', 'canceled') THEN 'rejected'
    ELSE 'other' END
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_withdrawals_page(
  _status text DEFAULT 'pending', _type text DEFAULT 'all', _search text DEFAULT NULL,
  _from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _st text := lower(btrim(COALESCE(_status, 'pending')));
  _ty text := lower(btrim(COALESCE(_type, 'all')));
  _q text := btrim(COALESCE(_search, ''));
  _like text;
  _size integer := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  _pg integer := GREATEST(COALESCE(_page, 1), 1);
  _items jsonb; _total integer; _summary jsonb; _queue jsonb;
BEGIN
  IF _st NOT IN ('pending', 'approved', 'rejected', 'all') THEN RAISE EXCEPTION 'filtro de situação inválido'; END IF;
  IF _ty NOT IN ('all', 'pix', 'crypto', 'pix_copy_paste', 'bank') THEN RAISE EXCEPTION 'filtro de tipo inválido'; END IF;
  IF length(_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND _from > _to THEN RAISE EXCEPTION 'período inválido'; END IF;
  _like := '%' || replace(replace(replace(lower(_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH base AS (
    SELECT w.*, app_private.withdrawal_group(w.status) AS grp,
           p.full_name AS seller_name, p.email AS seller_email, p.account_status, COALESCE(p.balance_frozen, false) AS balance_frozen,
           p.created_at AS seller_created_at, b.active AS block_active, b.reason AS block_reason
      FROM public.withdrawals w
      LEFT JOIN public.profiles p ON p.user_id = w.user_id
      LEFT JOIN public.seller_withdrawal_blocks b ON b.seller_user_id = w.user_id AND b.active
     WHERE (_ty = 'all'
            OR (_ty = 'bank' AND w.bank_account_id IS NOT NULL)
            OR (_ty <> 'bank' AND w.withdrawal_type = _ty))
       AND (_q = '' OR lower(COALESCE(p.full_name, '')) LIKE _like OR lower(COALESCE(p.email, '')) LIKE _like
            OR left(w.id::text, length(_q)) = lower(_q) OR lower(COALESCE(w.crypto_address, '')) LIKE _like
            OR COALESCE(w.crypto_tx_hash, '') LIKE _like)
       AND (app_private.withdrawal_group(w.status) = 'pending'
            OR ((_from IS NULL OR COALESCE(w.processed_at, w.created_at) >= _from)
                AND (_to IS NULL OR COALESCE(w.processed_at, w.created_at) <= _to)))
  ), picked AS (
    SELECT * FROM base WHERE _st = 'all' OR grp = _st
  ), page AS (
    SELECT * FROM picked
     ORDER BY (grp = 'pending') DESC,
              CASE WHEN grp = 'pending' THEN created_at END ASC,
              COALESCE(processed_at, created_at) DESC, id
     LIMIT _size OFFSET (_pg - 1) * _size
  )
  SELECT
    COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', x.id, 'user_id', x.user_id, 'status', x.status, 'group', x.grp,
        'amount', x.amount, 'fee_amount', x.fee_amount, 'net_amount', x.net_amount,
        'created_at', x.created_at, 'processed_at', x.processed_at, 'processed_by', x.processed_by,
        'withdrawal_type', x.withdrawal_type, 'origin', x.origin,
        'pix_key_id', x.pix_key_id, 'pix_key_type', x.pix_key_type, 'pix_key_masked', x.pix_key_masked,
        'pix_key_snapshot', x.pix_key_enc IS NOT NULL, 'bank_account_id', x.bank_account_id,
        'crypto_currency', x.crypto_currency, 'crypto_network', x.crypto_network, 'crypto_address', x.crypto_address,
        'crypto_amount', x.crypto_amount, 'crypto_rate', x.crypto_rate, 'crypto_tx_hash', x.crypto_tx_hash,
        'rejection_reason', x.rejection_reason, 'payment_proof_url', x.payment_proof_url, 'failure_code', x.failure_code,
        'seller_name', x.seller_name, 'seller_email', x.seller_email, 'seller_created_at', x.seller_created_at,
        'account_status', x.account_status, 'balance_frozen', x.balance_frozen,
        'withdrawal_blocked', COALESCE(x.block_active, false), 'withdrawal_block_reason', x.block_reason)
        ORDER BY (x.grp = 'pending') DESC, CASE WHEN x.grp = 'pending' THEN x.created_at END ASC, COALESCE(x.processed_at, x.created_at) DESC, x.id)
      FROM page x), '[]'::jsonb),
    (SELECT count(*)::int FROM picked),
    (SELECT jsonb_object_agg(g, jsonb_build_object('count', c, 'amount', a, 'fees', f, 'net', n))
       FROM (SELECT g.g, count(b.id)::int AS c, COALESCE(sum(b.amount), 0) AS a, COALESCE(sum(b.fee_amount), 0) AS f, COALESCE(sum(b.net_amount), 0) AS n
               FROM unnest(ARRAY['pending', 'approved', 'rejected', 'other']) g(g)
               LEFT JOIN base b ON b.grp = g.g GROUP BY g.g) s)
  INTO _items, _total, _summary;

  SELECT jsonb_build_object('count', count(*)::int, 'amount', COALESCE(sum(amount), 0), 'oldest_at', min(created_at),
                            'blocked', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.seller_withdrawal_blocks b WHERE b.seller_user_id = w.user_id AND b.active)
                                                         OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = w.user_id AND COALESCE(p.balance_frozen, false)))::int)
    INTO _queue
    FROM public.withdrawals w WHERE w.status IN ('pending', 'processing');

  RETURN jsonb_build_object('items', _items, 'total', _total, 'page', _pg, 'page_size', _size,
                            'summary', _summary, 'queue', _queue, 'generated_at', now());
END $function$;

REVOKE ALL ON FUNCTION app_private.get_admin_withdrawals_page(text, text, text, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_withdrawals_page(text, text, text, timestamptz, timestamptz, integer, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_admin_withdrawals_page(
  _status text DEFAULT 'pending', _type text DEFAULT 'all', _search text DEFAULT NULL,
  _from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_admin_withdrawals_page(_status, _type, _search, _from, _to, _page, _page_size) $function$;
REVOKE ALL ON FUNCTION public.get_admin_withdrawals_page(text, text, text, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_withdrawals_page(text, text, text, timestamptz, timestamptz, integer, integer) TO authenticated, service_role;
