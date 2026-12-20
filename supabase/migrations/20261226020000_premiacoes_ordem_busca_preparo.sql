-- Premiações do admin: peças sempre na ordem da meta, contagens que respeitam a busca, `#` opcional no código, "peça"
-- nos textos e a data de início do preparo (revisão 14 do admin, bugs 2, 12, 13, 14 e 18; rodada 7 do banco, 2026-12-26).
-- Como era (20261125280000_admin_rewards.sql):
--   * peça nova ia para o fim (`max(sort_order) + 1`, :452) e Subir/Descer trocava posições sem olhar a meta (:471-493);
--     editar a meta não reordenava. A página do seller ordena por `sort_order` e supõe metas crescentes ("próxima peça",
--     linha do faturamento), então uma peça de R$ 50 mil criada depois da de R$ 10 milhões saía errada.
--   * get_admin_reward_claims_page contava as pílulas sobre a tabela inteira (:149-167), mesmo com busca.
--   * a busca por código exigia o `#` (:118); no Suporte ele é opcional.
--   * erros falavam "marco" (:458, :480, :509); a tela fala "peça".
--   * não havia data de início do preparo: a tela usava `updated_at`, que muda a cada correção de endereço.
-- Agora:
--   * `sort_order` é recalculado pelo banco a cada peça criada, apagada ou com a meta mudada (gatilho de instrução
--     `trg_award_tiers_sort_by_value`): ordem = meta crescente; empate de meta mantém a ordem anterior e depois o id.
--     As peças de hoje são renumeradas na migration. admin_move_award_tier recusa ("a ordem das peças segue a meta…",
--     hint `sorted_by_value`): a tela deve tirar Subir/Descer.
--   * `counts` respeita a busca (todas as situações dentro do que foi buscado); `program` continua da base inteira; novo
--     `counts_scope` = 'all' | 'search'.
--   * código com ou sem `#` (4 a 8 caracteres hexadecimais), como no Suporte.
--   * "peça não encontrada" e "oculte a peça em vez de apagar".
--   * coluna NOVA `reward_claims.preparing_at`: gravada quando o pedido entra em preparo, apagada quando volta para
--     aguardando (reabrir); o seller não grava (o gatilho de INSERT limpa). Pedidos antigos ganham a data do último
--     `reward_claim_preparing` da auditoria (sem registro, fica nula). Vai na lista (`items[].preparing_at`) e na ficha.
-- get_admin_reward_claims_page e admin_move_award_tier são reescritas inteiras; o resto é remendo por trecho
-- (para com "trecho não encontrado" se o texto em produção for outro).

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

-- 1. Ordem das peças = ordem da meta.
CREATE OR REPLACE FUNCTION app_private.award_tiers_sort_by_value()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.award_tiers a SET sort_order = n.pos
    FROM (SELECT t.id, row_number() OVER (ORDER BY t.value, t.sort_order, t.id)::int AS pos FROM public.award_tiers t) n
   WHERE a.id = n.id AND a.sort_order IS DISTINCT FROM n.pos;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION app_private.award_tiers_sort_by_value() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_award_tiers_sort_by_value ON public.award_tiers;
-- UPDATE OF value: a renumeração só mexe em sort_order e não dispara o gatilho de novo.
CREATE TRIGGER trg_award_tiers_sort_by_value
  AFTER INSERT OR DELETE OR UPDATE OF value ON public.award_tiers
  FOR EACH STATEMENT EXECUTE FUNCTION app_private.award_tiers_sort_by_value();

UPDATE public.award_tiers a SET sort_order = n.pos
  FROM (SELECT t.id, row_number() OVER (ORDER BY t.value, t.sort_order, t.id)::int AS pos FROM public.award_tiers t) n
 WHERE a.id = n.id AND a.sort_order IS DISTINCT FROM n.pos;

CREATE OR REPLACE FUNCTION app_private.admin_move_award_tier(_id text, _dir text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := app_private.assert_admin();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.award_tiers WHERE id = _id) THEN RAISE EXCEPTION 'peça não encontrada'; END IF;
  RAISE EXCEPTION 'a ordem das peças segue a meta: mude a meta para mudar a posição'
    USING ERRCODE = '22023', HINT = 'sorted_by_value';
END
$function$;

-- 2. "peça" nos textos.
SELECT pg_temp.patch_once('app_private.admin_save_award_tier(text,boolean,text,text,numeric,text,text,text[],text,boolean)'::regprocedure,
  $o$RAISE EXCEPTION 'marco não encontrado'$o$, $n$RAISE EXCEPTION 'peça não encontrada'$n$, $m$'peça não encontrada'$m$);
SELECT pg_temp.patch_once('app_private.admin_delete_award_tier(text)'::regprocedure,
  $o$RAISE EXCEPTION 'marco não encontrado'$o$, $n$RAISE EXCEPTION 'peça não encontrada'$n$, $m$'peça não encontrada'$m$);
SELECT pg_temp.patch_once('app_private.admin_delete_award_tier(text)'::regprocedure,
  $o$oculte o marco em vez de apagar$o$, $n$oculte a peça em vez de apagar$n$, $m$oculte a peça em vez de apagar$m$);

-- 3. Data de início do preparo.
ALTER TABLE public.reward_claims ADD COLUMN IF NOT EXISTS preparing_at timestamptz;

SELECT pg_temp.patch_once('public.guard_reward_claims_write()'::regprocedure,
  $o$NEW.admin_notes := NULL; NEW.delivered_at := NULL;$o$,
  $n$NEW.admin_notes := NULL; NEW.delivered_at := NULL; NEW.preparing_at := NULL;$n$,
  $m$NEW.preparing_at := NULL;$m$);

SELECT pg_temp.patch_once('app_private.admin_set_reward_claim(uuid,text,text,text,text,text)'::regprocedure,
  $o$delivered_at = CASE WHEN v_to = 'delivered' THEN COALESCE(c.delivered_at, now()) ELSE NULL END$o$,
  $n$delivered_at = CASE WHEN v_to = 'delivered' THEN COALESCE(c.delivered_at, now()) ELSE NULL END,
    preparing_at = CASE WHEN v_to = 'preparing' AND c.status <> 'preparing' THEN now()
                        WHEN v_to = 'pending' THEN NULL
                        ELSE c.preparing_at END$n$,
  $m$preparing_at = CASE WHEN v_to = 'preparing'$m$);

SELECT pg_temp.patch_once('app_private.get_admin_reward_claim_detail(uuid)'::regprocedure,
  $o$'updated_at', c.updated_at, 'delivered_at', c.delivered_at,$o$,
  $n$'updated_at', c.updated_at, 'delivered_at', c.delivered_at, 'preparing_at', c.preparing_at,$n$,
  $m$'preparing_at', c.preparing_at$m$);

-- Pedidos antigos: a data do último "Aceitar e preparar" da auditoria (sem mexer em updated_at).
ALTER TABLE public.reward_claims DISABLE TRIGGER trg_reward_claims_updated_at;
UPDATE public.reward_claims c SET preparing_at = a.at
  FROM (SELECT l.entity_id, max(l.created_at) AS at FROM public.audit_logs l
         WHERE l.entity_type = 'reward_claim' AND l.action = 'reward_claim_preparing' GROUP BY l.entity_id) a
 WHERE a.entity_id = c.id::text AND c.preparing_at IS NULL AND c.status IN ('preparing', 'shipped', 'delivered', 'cancelled');
ALTER TABLE public.reward_claims ENABLE TRIGGER trg_reward_claims_updated_at;

-- 4. Lista: contagens dentro da busca, `#` opcional, preparing_at.
CREATE OR REPLACE FUNCTION app_private.get_admin_reward_claims_page(_status text DEFAULT 'open'::text, _search text DEFAULT NULL::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text := lower(btrim(COALESCE(_status, 'open')));
  v_q      text := NULLIF(lower(btrim(COALESCE(_search, ''))), '');
  v_pat    text;
  v_code   text;
  v_size   int  := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  v_page   int  := GREATEST(COALESCE(_page, 1), 1);
  v_open   boolean;
  v_total  int;
  v_items  jsonb;
  v_counts jsonb;
  v_prog   jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  IF v_status NOT IN ('open', 'pending', 'preparing', 'shipped', 'delivered', 'cancelled', 'all') THEN v_status := 'open'; END IF;
  v_open := v_status = 'open';
  v_q := left(v_q, 80);
  v_pat := CASE WHEN v_q IS NULL THEN NULL ELSE '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
  -- código do pedido com ou sem # (como no Suporte)
  v_code := CASE WHEN v_q ~ '^#?[0-9a-f]{4,8}$' THEN ltrim(v_q, '#') ELSE NULL END;

  WITH s AS (
    SELECT c.*, p.full_name AS p_name, p.email AS p_email
      FROM public.reward_claims c
      LEFT JOIN public.profiles p ON p.user_id = c.user_id
     WHERE v_q IS NULL
        OR lower(c.recipient_name) LIKE v_pat OR lower(c.tier_label) LIKE v_pat OR lower(c.shipping_city) LIKE v_pat
        OR lower(COALESCE(c.tracking_code, '')) LIKE v_pat
        OR lower(COALESCE(p.full_name, '')) LIKE v_pat OR lower(COALESCE(p.email, '')) LIKE v_pat
        OR (v_code IS NOT NULL AND replace(c.id::text, '-', '') LIKE v_code || '%')
  ), f AS (
    SELECT * FROM s
     WHERE v_status = 'all' OR (v_open AND s.status IN ('pending', 'preparing', 'shipped')) OR s.status = v_status
  ), pg AS (
    SELECT f.*, row_number() OVER (ORDER BY
             CASE WHEN v_open THEN CASE f.status WHEN 'pending' THEN 0 WHEN 'preparing' THEN 1 ELSE 2 END END ASC NULLS LAST,
             CASE WHEN v_open THEN f.created_at END ASC NULLS LAST,
             f.created_at DESC, f.id) AS ord
      FROM f
     ORDER BY ord
     OFFSET (v_page - 1) * v_size LIMIT v_size
  )
  SELECT (SELECT count(*)::int FROM f),
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'id', pg.id, 'user_id', pg.user_id, 'tier_id', pg.tier_id, 'tier_label', pg.tier_label, 'tier_value', pg.tier_value,
           'recipient_name', pg.recipient_name, 'shipping_city', pg.shipping_city, 'shipping_state', pg.shipping_state, 'status', pg.status,
           'tracking_carrier', pg.tracking_carrier, 'tracking_code', pg.tracking_code, 'created_at', pg.created_at, 'delivered_at', pg.delivered_at,
           'preparing_at', pg.preparing_at,
           'updated_at', pg.updated_at, 'has_message', (NULLIF(btrim(COALESCE(pg.admin_notes, '')), '') IS NOT NULL),
           'seller', jsonb_build_object('user_id', pg.user_id, 'name', NULLIF(btrim(COALESCE(pg.p_name, '')), ''), 'email', pg.p_email)
         ) ORDER BY pg.ord) FROM pg), '[]'::jsonb),
         (SELECT jsonb_build_object(
            'open',      count(*) FILTER (WHERE s.status IN ('pending', 'preparing', 'shipped')),
            'pending',   count(*) FILTER (WHERE s.status = 'pending'),
            'preparing', count(*) FILTER (WHERE s.status = 'preparing'),
            'shipped',   count(*) FILTER (WHERE s.status = 'shipped'),
            'delivered', count(*) FILTER (WHERE s.status = 'delivered'),
            'cancelled', count(*) FILTER (WHERE s.status = 'cancelled'),
            'all',       count(*)) FROM s)
    INTO v_total, v_items, v_counts;

  SELECT jsonb_build_object(
      'pending',          count(*) FILTER (WHERE status = 'pending'),
      'pending_since',    min(created_at) FILTER (WHERE status = 'pending'),
      'in_progress',      count(*) FILTER (WHERE status IN ('preparing', 'shipped')),
      'delivered_30d',    count(*) FILTER (WHERE status = 'delivered' AND delivered_at >= now() - interval '30 days'),
      'median_days_to_deliver', (SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (d.delivered_at - d.created_at)) / 86400))::numeric, 1)
                                   FROM public.reward_claims d WHERE d.status = 'delivered' AND d.delivered_at IS NOT NULL AND d.delivered_at >= now() - interval '90 days'),
      'delivered_sample', count(*) FILTER (WHERE status = 'delivered' AND delivered_at IS NOT NULL AND delivered_at >= now() - interval '90 days'),
      'total',            count(*))
    INTO v_prog
    FROM public.reward_claims;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'counts', v_counts,
    'counts_scope', CASE WHEN v_q IS NULL THEN 'all' ELSE 'search' END,
    'program', v_prog, 'generated_at', now());
END
$function$;
