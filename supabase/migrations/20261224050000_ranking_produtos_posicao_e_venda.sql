-- Ranking de produtos (Top Produtos): posição do ranking inteiro e a mesma conta de venda de Produtos
-- (revisão do admin, 2026-12-24; rodada 5, item 7; relatório admin-10, bugs 15 e 7).
-- Substitui inteira get_admin_top_products (20261125180000). Mesma assinatura; as chaves de antes continuam.
-- Como era:
--   * bug 15: a posição (`rank`) era contada depois da busca: procurar um produto mostrava "1º" mesmo sendo o 37º,
--     e o CSV gravava isso.
--   * bug 7: só approved/paid/completed era venda; venda em disputa sumia do faturamento e das contestações, venda
--     parcialmente reembolsada saía inteira (e reembolso parcial com a venda ainda aprovada não contava); produto
--     cujas vendas foram todas reembolsadas ou contestadas sumia do ranking, inclusive de "Mais contestações".
-- Agora:
--   * `rank` é a posição no ranking inteiro do período e da ordenação escolhida; a busca só filtra as linhas.
--     `total` e a paginação continuam sendo das linhas que a busca deixou.
--   * venda = app_private.tx_sale_group = 'paid' (approved, paid, completed, partially_refunded, disputed), igual a
--     Produtos; reembolso = valor reembolsado gravado (ou a venda inteira se está `refunded` sem valor).
--   * entra no ranking quem tem `ever_paid` > 0 (já foi paga: vendas + reembolsadas + chargebacks); `without_sales`
--     passa a contar quem teve tentativa e nunca foi paga.
--   * "Mais contestações" (`risk`) ordena por reembolsos + chargebacks + disputas em aberto.
--   * itens ganham `ever_paid`, `disputed`, `disputed_amount`; `summary` ganha `disputed`, `disputed_amount`,
--     `ever_paid`, `attempts`. Aprovação = ever_paid ÷ attempts.

-- Uma definição só do que é venda (relatório admin-10, bug 7). Só olha o próprio argumento, sem tabela: fica sem
-- SET search_path de propósito, para o Postgres poder embutir a expressão nas consultas grandes (ranking de 366 dias).
--   paid       = paga e ainda conta como venda: approved, paid, completed, partially_refunded, disputed (em disputa
--                continua venda até perder)
--   refunded   = devolvida inteira; chargeback = chargeback, chargedback, charged_back
--   pending    = pending, processing, waiting_payment, authorized
--   failed     = failed, refused, declined, expired, cancelled, canceled, rejected, error
--   "já foi paga" (aprovação) = paid + refunded + chargeback
CREATE OR REPLACE FUNCTION app_private.tx_sale_group(_status text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $f$
  SELECT CASE
    WHEN _status IN ('approved', 'paid', 'completed', 'partially_refunded', 'disputed') THEN 'paid'
    WHEN _status IN ('chargeback', 'chargedback', 'charged_back') THEN 'chargeback'
    WHEN _status = 'refunded' THEN 'refunded'
    WHEN _status IN ('pending', 'processing', 'waiting_payment', 'authorized') THEN 'pending'
    WHEN _status IN ('failed', 'refused', 'declined', 'expired', 'cancelled', 'canceled', 'rejected', 'error') THEN 'failed'
    ELSE 'other' END
$f$;
-- Quanto foi devolvido da venda: o reembolsado gravado; venda marcada como reembolsada sem o valor gravado conta inteira.
CREATE OR REPLACE FUNCTION app_private.tx_refund_value(_status text, _amount numeric, _refunded numeric) RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $f$
  SELECT CASE WHEN COALESCE(_refunded, 0) > 0 THEN _refunded WHEN _status = 'refunded' THEN COALESCE(_amount, 0) ELSE 0 END
$f$;
REVOKE ALL ON FUNCTION app_private.tx_sale_group(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.tx_refund_value(text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.tx_sale_group(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.tx_refund_value(text, numeric, numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.get_admin_top_products(_from date, _to date, _search text DEFAULT NULL::text, _sort text DEFAULT 'gross'::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from timestamptz; v_to timestamptz;
  v_q    text := NULLIF(btrim(COALESCE(_search, '')), '');
  v_pat  text;
  v_sort text := COALESCE(NULLIF(btrim(COALESCE(_sort, '')), ''), 'gross');
  v_ps   int  := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_page int  := GREATEST(COALESCE(_page, 1), 1);
  v_out  jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  IF _from IS NULL OR _to IS NULL OR _to < _from OR _to - _from > 366 THEN RAISE EXCEPTION 'período inválido'; END IF;
  IF v_sort NOT IN ('gross', 'sales', 'risk') THEN RAISE EXCEPTION 'ordenação inválida'; END IF;
  IF v_q IS NOT NULL THEN
    IF length(v_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
    v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  v_from := _from::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_to   := (_to + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';

  WITH tx AS MATERIALIZED (
    SELECT t.product_id, t.amount, t.net_amount, t.fee_amount, t.customer_email, t.status,
           app_private.tx_refund_value(t.status, t.amount, t.refunded_amount) AS refund_value,
           app_private.tx_sale_group(t.status) AS grp
      FROM public.transactions t
     WHERE t.product_id IS NOT NULL AND NOT COALESCE(t.is_simulated, false)
       AND t.created_at >= v_from AND t.created_at < v_to
  ),
  agg AS (
    SELECT product_id,
           count(*) AS attempts,
           count(*) FILTER (WHERE grp = 'paid') AS sales,
           COALESCE(sum(amount) FILTER (WHERE grp = 'paid'), 0) AS gross,
           COALESCE(sum(net_amount) FILTER (WHERE grp = 'paid'), 0) AS net,
           COALESCE(sum(fee_amount) FILTER (WHERE grp = 'paid'), 0) AS fees,
           count(DISTINCT lower(btrim(customer_email))) FILTER (WHERE grp = 'paid' AND COALESCE(btrim(customer_email), '') <> '') AS buyers,
           count(*) FILTER (WHERE refund_value > 0) AS refunds,
           COALESCE(sum(refund_value), 0) AS refunded,
           count(*) FILTER (WHERE grp = 'chargeback') AS chargebacks,
           COALESCE(sum(amount) FILTER (WHERE grp = 'chargeback'), 0) AS chargeback_amount,
           count(*) FILTER (WHERE status = 'disputed') AS disputed,
           COALESCE(sum(amount) FILTER (WHERE status = 'disputed'), 0) AS disputed_amount,
           count(*) FILTER (WHERE grp IN ('paid', 'refunded', 'chargeback')) AS ever_paid
      FROM tx GROUP BY product_id
  ),
  totals AS (
    SELECT COALESCE(sum(gross), 0) AS gross, COALESCE(sum(sales), 0) AS sales, COALESCE(sum(net), 0) AS net, COALESCE(sum(fees), 0) AS fees,
           count(*) FILTER (WHERE sales > 0) AS selling, count(*) FILTER (WHERE ever_paid = 0) AS without_sales,
           COALESCE(sum(refunds), 0) AS refunds, COALESCE(sum(refunded), 0) AS refunded,
           COALESCE(sum(chargebacks), 0) AS chargebacks, COALESCE(sum(chargeback_amount), 0) AS chargeback_amount,
           COALESCE(sum(disputed), 0) AS disputed, COALESCE(sum(disputed_amount), 0) AS disputed_amount,
           COALESCE(sum(ever_paid), 0) AS ever_paid, COALESCE(sum(attempts), 0) AS attempts
      FROM agg
  ),
  -- bug 15: a posição é a do ranking inteiro; a busca só escolhe quais linhas aparecem
  -- bug 7: entra no ranking quem já teve venda paga (mesmo que depois reembolsada ou contestada), e
  -- "Mais contestações" soma reembolsos, chargebacks e disputas em aberto
  ranked AS (
    SELECT a.*, p.name, p.image_url, p.price, p.status AS product_status, p.deleted_at, p.classification, p.user_id AS seller_user_id,
           pr.full_name AS seller_name, pr.email AS seller_email,
           row_number() OVER (
             ORDER BY CASE v_sort WHEN 'gross' THEN a.gross WHEN 'sales' THEN a.sales::numeric ELSE (a.refunds + a.chargebacks + a.disputed)::numeric END DESC,
                      a.gross DESC, a.sales DESC, a.product_id) AS rank_all
      FROM agg a
      JOIN public.products p ON p.id = a.product_id
      LEFT JOIN public.profiles pr ON pr.user_id = p.user_id
     WHERE a.ever_paid > 0
  ),
  numbered AS (
    SELECT r.*, row_number() OVER (ORDER BY r.rank_all) AS rn, count(*) OVER () AS total_rows
      FROM ranked r
     WHERE v_q IS NULL OR r.name ILIKE v_pat OR r.seller_name ILIKE v_pat OR r.seller_email ILIKE v_pat OR r.product_id::text ILIKE v_pat
  ),
  paged AS (SELECT * FROM numbered WHERE rn > (v_page - 1) * v_ps AND rn <= v_page * v_ps)
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'product_id', p.product_id, 'name', p.name, 'image_url', p.image_url, 'price', p.price,
        'product_status', p.product_status, 'deleted', p.deleted_at IS NOT NULL, 'classification', COALESCE(p.classification, 'white'),
        'seller_user_id', p.seller_user_id, 'seller_name', p.seller_name, 'seller_email', p.seller_email,
        'rank', p.rank_all, 'attempts', p.attempts, 'ever_paid', p.ever_paid, 'disputed', p.disputed, 'disputed_amount', p.disputed_amount, 'sales', p.sales, 'gross', p.gross, 'net', p.net, 'fees', p.fees, 'buyers', p.buyers,
        'refunds', p.refunds, 'refunded', p.refunded, 'chargebacks', p.chargebacks, 'chargeback_amount', p.chargeback_amount
      ) ORDER BY p.rn) FROM paged p), '[]'::jsonb),
    'total', COALESCE((SELECT max(total_rows) FROM numbered), 0),
    'page', v_page, 'page_size', v_ps,
    'summary', (SELECT jsonb_build_object('gross', gross, 'sales', sales, 'net', net, 'fees', fees, 'selling', selling,
                  'without_sales', without_sales, 'refunds', refunds, 'refunded', refunded,
                  'chargebacks', chargebacks, 'chargeback_amount', chargeback_amount,
                  'disputed', disputed, 'disputed_amount', disputed_amount, 'ever_paid', ever_paid, 'attempts', attempts) FROM totals),
    'from', _from, 'to', _to, 'generated_at', now())
  INTO v_out;
  RETURN v_out;
END
$function$;
