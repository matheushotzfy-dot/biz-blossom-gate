-- Corridas e Metas do admin: datas comparadas no minuto, premiados por meta sem o corte de 100, nome copiado do seller
-- cortado em 40 e histórico paginado (revisão 15 do admin, B1, B2, B7 e B8; rodada 7 do banco, 2026-12-26).
-- Como era:
--   * B1 admin_save_race (20261125290000:197-199) comparava início e fim no instante exato. A tela manda as datas no
--     minuto (segundos zerados), então editar só o nome de uma corrida já começada cujas datas têm segundos caía em
--     "reautenticação necessária" e, com a senha em dia, regravava início e fim adiantados em até 59 s.
--   * B2 o ranking de race_leaderboard (20261125035000:94) para em 100 linhas; o admin calculava "quem bateu a meta" em
--     cima dele e perdia quem estava abaixo do 100º.
--   * B7 admin_save_race_entry (:421-428) copiava o apelido ou o nome inteiro do seller e depois exigia 2 a 40
--     caracteres: nome comprido falhava com "o nome exibido precisa ter de 2 a 40 caracteres".
--   * B8 o histórico da corrida (:147, :365) e da meta (admin_goals.sql:168) para em 40 linhas sem avisar, e cada
--     Subir/Descer de prêmio gasta uma.
-- Agora:
--   * B1 data igual no minuto = data que a pessoa não mexeu: fica a gravada (com os segundos), não pede senha por ela e
--     não entra na auditoria. Mudança de verdade (outro minuto) continua pedindo senha em corrida já começada.
--   * B2 NOVA app_private.race_board_all(_race_id): o ranking inteiro, sem corte nem máscara (só a usam funções do
--     servidor; sem EXECUTE para quem está logado). race_leaderboard passa a ler dela (mesmas colunas, mesma máscara,
--     mesmo corte de 100: nada muda para o seller). get_admin_race_detail ganha `board_total` (tamanho do ranking
--     inteiro) e `goal_winners` = [{prize_id, total, truncated, winners[{rank, seller_id, name, revenue_cents,
--     sales_count, is_manual, has_account, email}]}] para cada prêmio por meta (min_revenue_cents > 0 e sem
--     colocação), com até 2.000 nomes por prêmio e `total` sempre real.
--   * B7 nome em branco copia o apelido ou o nome, cortado em 40 (menos de 2 letras vira "Seller").
--   * B8 NOVAS get_admin_race_history(_race_id, _before, _before_id, _limit) e get_admin_goal_history(_goal_id, ...):
--     histórico em páginas (1 a 100, padrão 40), do mais novo para o mais antigo, com `{items, has_more, next}` (`next` =
--     {before, before_id} para pedir a página seguinte). A ficha (race e goal) ganha `history_has_more`; os itens do
--     histórico da corrida ganham `id`. A reordenação de prêmios continua auditada (é rastro); com a paginação, nada
--     some.
-- get_admin_race_detail, admin_save_race e race_leaderboard são reescritas inteiras a partir do banco remontado; o
-- resto é remendo por trecho (para com "trecho não encontrado" se o texto em produção for outro).

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

-- B1 ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.admin_save_race(_id uuid, _title text, _description text, _starts_at timestamp with time zone, _ends_at timestamp with time zone, _banner_url text, _logo_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := app_private.assert_admin();
  r public.revenue_races%ROWTYPE;
  v_title text := regexp_replace(btrim(COALESCE(_title, '')), '\s+', ' ', 'g');
  v_desc text := btrim(COALESCE(_description, ''));
  v_banner text := NULLIF(btrim(COALESCE(_banner_url, '')), '');
  v_logo text := NULLIF(btrim(COALESCE(_logo_url, '')), '');
  v_id uuid;
  v_starts timestamptz;
  v_ends timestamptz;
BEGIN
  IF char_length(v_title) < 3 OR char_length(v_title) > 80 THEN RAISE EXCEPTION 'o nome da corrida precisa ter de 3 a 80 caracteres'; END IF;
  IF char_length(v_desc) > 500 THEN RAISE EXCEPTION 'a descrição passa de 500 caracteres'; END IF;
  IF _starts_at IS NULL OR _ends_at IS NULL THEN RAISE EXCEPTION 'informe o início e o fim da corrida'; END IF;
  IF _ends_at <= _starts_at THEN RAISE EXCEPTION 'o fim da corrida precisa ser depois do início'; END IF;
  IF _ends_at - _starts_at > interval '400 days' THEN RAISE EXCEPTION 'a corrida pode durar no máximo 400 dias'; END IF;
  IF v_banner IS NOT NULL AND (length(v_banner) > 2048 OR v_banner !~* '^https?://[^[:space:]<>"''\\]+$') THEN RAISE EXCEPTION 'o link do banner precisa começar com http:// ou https://'; END IF;
  IF v_logo IS NOT NULL AND (length(v_logo) > 2048 OR v_logo !~* '^https?://[^[:space:]<>"''\\]+$') THEN RAISE EXCEPTION 'o link do logo precisa começar com http:// ou https://'; END IF;

  IF _id IS NULL THEN
    INSERT INTO public.revenue_races (title, description, starts_at, ends_at, is_active, banner_url, logo_url, created_by)
    VALUES (v_title, NULLIF(v_desc, ''), _starts_at, _ends_at, false, v_banner, v_logo, v_admin)
    RETURNING id INTO v_id;
    PERFORM app_private.admin_audit(v_admin, 'race_create', 'race', v_id::text,
      jsonb_build_object('race_id', v_id, 'title', v_title, 'starts_at', _starts_at, 'ends_at', _ends_at));
    RETURN jsonb_build_object('id', v_id);
  END IF;

  SELECT * INTO r FROM public.revenue_races WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'corrida não encontrada'; END IF;
  -- a tela trabalha no minuto: o mesmo minuto é a data que já estava gravada
  v_starts := CASE WHEN date_trunc('minute', _starts_at) = date_trunc('minute', r.starts_at) THEN r.starts_at ELSE _starts_at END;
  v_ends   := CASE WHEN date_trunc('minute', _ends_at)   = date_trunc('minute', r.ends_at)   THEN r.ends_at   ELSE _ends_at   END;
  IF v_ends <= v_starts THEN RAISE EXCEPTION 'o fim da corrida precisa ser depois do início'; END IF;
  IF r.starts_at <= now() AND (v_starts IS DISTINCT FROM r.starts_at OR v_ends IS DISTINCT FROM r.ends_at) THEN
    PERFORM app_private.assert_recent_auth();
  END IF;
  UPDATE public.revenue_races
     SET title = v_title, description = NULLIF(v_desc, ''), starts_at = v_starts, ends_at = v_ends, banner_url = v_banner, logo_url = v_logo
   WHERE id = r.id;
  PERFORM app_private.admin_audit(v_admin, 'race_update', 'race', r.id::text, jsonb_build_object(
    'race_id', r.id, 'title', v_title,
    'title_from', CASE WHEN r.title <> v_title THEN r.title END,
    'starts_from', CASE WHEN r.starts_at IS DISTINCT FROM v_starts THEN r.starts_at END, 'starts_to', CASE WHEN r.starts_at IS DISTINCT FROM v_starts THEN v_starts END,
    'ends_from', CASE WHEN r.ends_at IS DISTINCT FROM v_ends THEN r.ends_at END, 'ends_to', CASE WHEN r.ends_at IS DISTINCT FROM v_ends THEN v_ends END,
    'banner_changed', r.banner_url IS DISTINCT FROM v_banner, 'logo_changed', r.logo_url IS DISTINCT FROM v_logo));
  RETURN jsonb_build_object('id', r.id);
END
$function$;

-- B2 ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.race_board_all(_race_id uuid)
 RETURNS TABLE(seller_id uuid, seller_name text, seller_avatar text, revenue_cents bigint, sales_count bigint, rank_position bigint, is_manual boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH race AS (
    SELECT starts_at, ends_at
    FROM public.revenue_races
    WHERE id = _race_id
      AND (is_active = true OR public.has_role(auth.uid(), 'admin'::public.app_role))
  ),
  real_agg AS (
    SELECT t.user_id AS seller_id,
      -- net_amount está em reais (numeric 10,2): converte para centavos
      COALESCE(ROUND(SUM(t.net_amount) * 100)::bigint, 0) AS exact_revenue_cents,
      COUNT(*)::bigint AS exact_sales_count
    FROM public.transactions t, race
    WHERE t.status IN ('completed', 'approved', 'paid')
      AND t.is_simulated = false
      AND t.created_at >= race.starts_at
      AND t.created_at <= race.ends_at
      AND t.user_id IS NOT NULL
    GROUP BY t.user_id
  ),
  merged AS (
    SELECT o.seller_id,
      COALESCE(o.display_name, p.nickname, p.full_name, 'Seller') AS seller_name,
      COALESCE(o.avatar_url, p.avatar_url) AS seller_avatar,
      o.revenue_cents AS exact_revenue_cents,
      o.sales_count AS exact_sales_count,
      true AS is_manual,
      o.id::text AS sort_key
    FROM public.revenue_race_overrides o
    LEFT JOIN public.profiles p ON p.user_id = o.seller_id
    WHERE o.race_id = _race_id AND o.seller_id IS NOT NULL AND EXISTS (SELECT 1 FROM race)
    UNION ALL
    SELECT NULL::uuid, o.display_name, o.avatar_url, o.revenue_cents, o.sales_count, true, o.id::text
    FROM public.revenue_race_overrides o
    WHERE o.race_id = _race_id AND o.seller_id IS NULL AND EXISTS (SELECT 1 FROM race)
    UNION ALL
    SELECT a.seller_id,
      COALESCE(p.nickname, p.full_name, 'Seller'),
      p.avatar_url,
      a.exact_revenue_cents,
      a.exact_sales_count,
      false,
      a.seller_id::text
    FROM real_agg a
    LEFT JOIN public.profiles p ON p.user_id = a.seller_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.revenue_race_overrides o2
      WHERE o2.race_id = _race_id AND o2.seller_id = a.seller_id
    )
  )
  SELECT m.seller_id, m.seller_name, m.seller_avatar, m.exact_revenue_cents, m.exact_sales_count,
         ROW_NUMBER() OVER (ORDER BY m.exact_revenue_cents DESC, m.sort_key)::bigint AS rank_position, m.is_manual
    FROM merged m;
$function$;
REVOKE ALL ON FUNCTION app_private.race_board_all(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.race_leaderboard(_race_id uuid)
 RETURNS TABLE(seller_id uuid, seller_name text, seller_avatar text, revenue_cents bigint, sales_count bigint, rank_position bigint, is_manual boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    CASE
      WHEN b.seller_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role) THEN b.seller_id
      ELSE NULL::uuid
    END AS seller_id,
    b.seller_name,
    b.seller_avatar,
    CASE
      WHEN b.seller_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role) THEN b.revenue_cents
      ELSE (b.revenue_cents / 100000) * 100000   -- outros: arredondado para baixo em R$ 1.000 (em centavos)
    END AS revenue_cents,
    CASE
      WHEN b.seller_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::public.app_role) THEN b.sales_count
      ELSE 0::bigint
    END AS sales_count,
    b.rank_position,
    CASE WHEN public.has_role(auth.uid(), 'admin'::public.app_role) THEN b.is_manual ELSE NULL::boolean END AS is_manual
  FROM app_private.race_board_all(_race_id) b
  ORDER BY b.rank_position
  LIMIT 100;
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_race_detail(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r public.revenue_races%ROWTYPE;
  v_live uuid; v_tot record; v_prizes jsonb; v_entries jsonb; v_board jsonb; v_hist jsonb;
  v_board_total int; v_goals jsonb; v_hist_more boolean;
BEGIN
  PERFORM app_private.assert_admin();
  SELECT * INTO r FROM public.revenue_races WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'corrida não encontrada'; END IF;
  SELECT id INTO v_live FROM public.revenue_races WHERE is_active ORDER BY starts_at DESC, created_at DESC LIMIT 1;
  SELECT * INTO v_tot FROM app_private.race_real_totals(_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'title', p.title, 'description', COALESCE(p.description, ''), 'image_url', p.image_url,
    'kind', CASE WHEN p.target_position IS NOT NULL AND p.target_position > 0 THEN 'place' ELSE 'goal' END,
    'position', p.target_position, 'goal_cents', p.min_revenue_cents, 'sort_order', p.sort_order
  ) ORDER BY p.sort_order, p.created_at, p.id), '[]'::jsonb)
  INTO v_prizes FROM public.revenue_race_prizes p WHERE p.race_id = _id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', o.id, 'seller_id', o.seller_id, 'display_name', o.display_name, 'avatar_url', o.avatar_url,
    'revenue_cents', o.revenue_cents, 'sales_count', o.sales_count, 'updated_at', o.updated_at,
    'seller', CASE WHEN o.seller_id IS NULL THEN NULL ELSE jsonb_build_object('name', COALESCE(NULLIF(btrim(p.nickname), ''), NULLIF(btrim(p.full_name), '')), 'email', p.email) END,
    'real_revenue_cents', x.rev, 'real_sales', x.cnt
  ) ORDER BY o.revenue_cents DESC, o.created_at), '[]'::jsonb)
  INTO v_entries
  FROM public.revenue_race_overrides o
  LEFT JOIN public.profiles p ON p.user_id = o.seller_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(ROUND(SUM(t.net_amount) * 100), 0)::bigint AS rev, COUNT(t.id)::bigint AS cnt
      FROM public.transactions t
     WHERE o.seller_id IS NOT NULL AND t.user_id = o.seller_id AND t.status IN ('completed', 'approved', 'paid')
       AND t.is_simulated = false AND t.created_at >= r.starts_at AND t.created_at <= r.ends_at
  ) x ON true
  WHERE o.race_id = _id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'rank', l.rank_position, 'seller_id', l.seller_id, 'name', l.seller_name, 'avatar', l.seller_avatar,
    'revenue_cents', l.revenue_cents, 'sales_count', l.sales_count, 'is_manual', l.is_manual,
    'has_account', l.seller_id IS NOT NULL, 'email', p.email
  ) ORDER BY l.rank_position), '[]'::jsonb)
  INTO v_board FROM app_private.race_leaderboard(_id) l LEFT JOIN public.profiles p ON p.user_id = l.seller_id;

  -- B2: ranking inteiro (sem o corte de 100) para os prêmios por meta
  SELECT count(*)::int INTO v_board_total FROM app_private.race_board_all(_id);
  WITH b AS (SELECT * FROM app_private.race_board_all(_id)),
  gp AS (SELECT p.id, p.min_revenue_cents, p.sort_order, p.created_at FROM public.revenue_race_prizes p
          WHERE p.race_id = _id AND (p.target_position IS NULL OR p.target_position <= 0) AND p.min_revenue_cents > 0)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'prize_id', gp.id,
      'total', (SELECT count(*) FROM b WHERE b.revenue_cents >= gp.min_revenue_cents),
      'truncated', (SELECT count(*) FROM b WHERE b.revenue_cents >= gp.min_revenue_cents) > 2000,
      'winners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'rank', w.rank_position, 'seller_id', w.seller_id, 'name', w.seller_name, 'revenue_cents', w.revenue_cents,
          'sales_count', w.sales_count, 'is_manual', w.is_manual, 'has_account', w.seller_id IS NOT NULL, 'email', pe.email) ORDER BY w.rank_position)
        FROM (SELECT * FROM b WHERE b.revenue_cents >= gp.min_revenue_cents ORDER BY b.rank_position LIMIT 2000) w
        LEFT JOIN public.profiles pe ON pe.user_id = w.seller_id), '[]'::jsonb)
    ) ORDER BY gp.sort_order, gp.created_at, gp.id), '[]'::jsonb)
    INTO v_goals FROM gp;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', h.id, 'at', h.created_at, 'action', h.action, 'details', h.details,
                                               'by', NULLIF(btrim(COALESCE(a.full_name, '')), '')) ORDER BY h.created_at DESC, h.id DESC), '[]'::jsonb),
         count(*) > 40
  INTO v_hist, v_hist_more FROM (
    SELECT * FROM public.audit_logs
     WHERE entity_type IN ('race', 'race_prize', 'race_entry') AND (entity_id = _id::text OR details->>'race_id' = _id::text)
     ORDER BY created_at DESC, id DESC LIMIT 41
  ) h LEFT JOIN public.profiles a ON a.user_id = h.admin_user_id;
  IF v_hist_more THEN v_hist := v_hist - 40; END IF;

  RETURN jsonb_build_object(
    'race', jsonb_build_object('id', r.id, 'title', r.title, 'description', COALESCE(r.description, ''), 'starts_at', r.starts_at, 'ends_at', r.ends_at,
                               'is_active', r.is_active, 'is_live', r.id = v_live, 'banner_url', r.banner_url, 'logo_url', r.logo_url, 'created_at', r.created_at),
    'live_title', (SELECT title FROM public.revenue_races WHERE id = v_live),
    'totals', jsonb_build_object('participants', v_tot.participants, 'revenue_cents', v_tot.revenue_cents, 'sales', v_tot.sales),
    'prizes', v_prizes, 'entries', v_entries, 'board', v_board, 'board_total', v_board_total, 'goal_winners', v_goals,
    'history', v_hist, 'history_has_more', v_hist_more, 'generated_at', now());
END
$function$;

-- B7 ---------------------------------------------------------------------------------------------------------------
SELECT pg_temp.patch_once('app_private.admin_save_race_entry(uuid,uuid,uuid,text,text,bigint,bigint,text)'::regprocedure,
  $o$IF v_name = '' THEN v_name := COALESCE(v_prof, 'Seller'); END IF;$o$,
  $n$IF v_name = '' THEN
        -- copia do cadastro, cortada no limite do nome exibido
        v_name := btrim(left(regexp_replace(COALESCE(v_prof, ''), '\s+', ' ', 'g'), 40));
        IF char_length(v_name) < 2 THEN v_name := 'Seller'; END IF;
      END IF;$n$,
  $m$cortada no limite do nome exibido$m$);

-- B8 ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.admin_history_page(_kinds text[], _key text, _target uuid, _before timestamptz, _before_id uuid, _limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lim int := LEAST(GREATEST(COALESCE(_limit, 40), 1), 100);
  v_items jsonb; v_more boolean; v_next jsonb;
BEGIN
  IF (_before IS NULL) <> (_before_id IS NULL) THEN RAISE EXCEPTION 'cursor incompleto'; END IF;
  WITH h AS (
    SELECT l.id, l.created_at, l.action, l.details, l.admin_user_id
      FROM public.audit_logs l
     WHERE l.entity_type = ANY(_kinds) AND (l.entity_id = _target::text OR l.details->>_key = _target::text)
       AND (_before IS NULL OR (l.created_at, l.id) < (_before, _before_id))
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT v_lim + 1
  ), n AS (
    SELECT h.*, row_number() OVER (ORDER BY h.created_at DESC, h.id DESC) AS rn FROM h
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'action', n.action, 'details', n.details,
                                               'by', NULLIF(btrim(COALESCE(a.full_name, '')), '')) ORDER BY n.rn) FILTER (WHERE n.rn <= v_lim), '[]'::jsonb),
         COALESCE(bool_or(n.rn > v_lim), false),
         (jsonb_agg(jsonb_build_object('before', n.created_at, 'before_id', n.id)) FILTER (WHERE n.rn = v_lim)) -> 0
    INTO v_items, v_more, v_next
    FROM n LEFT JOIN public.profiles a ON a.user_id = n.admin_user_id;
  RETURN jsonb_build_object('items', v_items, 'has_more', v_more, 'next', CASE WHEN v_more THEN v_next END);
END
$function$;
REVOKE ALL ON FUNCTION app_private.admin_history_page(text[], text, uuid, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.get_admin_race_history(_race_id uuid, _before timestamptz DEFAULT NULL, _before_id uuid DEFAULT NULL, _limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM app_private.assert_admin();
  IF NOT EXISTS (SELECT 1 FROM public.revenue_races WHERE id = _race_id) THEN RAISE EXCEPTION 'corrida não encontrada'; END IF;
  RETURN app_private.admin_history_page(ARRAY['race', 'race_prize', 'race_entry'], 'race_id', _race_id, _before, _before_id, _limit);
END
$function$;

CREATE OR REPLACE FUNCTION app_private.get_admin_goal_history(_goal_id uuid, _before timestamptz DEFAULT NULL, _before_id uuid DEFAULT NULL, _limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM app_private.assert_admin();
  IF NOT EXISTS (SELECT 1 FROM public.revenue_goals WHERE id = _goal_id) THEN RAISE EXCEPTION 'meta não encontrada'; END IF;
  RETURN app_private.admin_history_page(ARRAY['revenue_goal', 'revenue_goal_award'], 'goal_id', _goal_id, _before, _before_id, _limit);
END
$function$;

REVOKE ALL ON FUNCTION app_private.get_admin_race_history(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_race_history(uuid, timestamptz, uuid, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.get_admin_goal_history(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_goal_history(uuid, timestamptz, uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_admin_race_history(_race_id uuid, _before timestamptz DEFAULT NULL, _before_id uuid DEFAULT NULL, _limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_admin_race_history(_race_id, _before, _before_id, _limit); $function$;
CREATE OR REPLACE FUNCTION public.get_admin_goal_history(_goal_id uuid, _before timestamptz DEFAULT NULL, _before_id uuid DEFAULT NULL, _limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_admin_goal_history(_goal_id, _before, _before_id, _limit); $function$;
REVOKE ALL ON FUNCTION public.get_admin_race_history(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_race_history(uuid, timestamptz, uuid, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_admin_goal_history(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_goal_history(uuid, timestamptz, uuid, integer) TO authenticated, service_role;

-- "há mais" na ficha da meta
SELECT pg_temp.patch_once('app_private.get_admin_goal_detail(uuid)'::regprocedure,
  $o$'ranking', v_rank, 'history', v_hist, 'generated_at', now());$o$,
  $n$'ranking', v_rank, 'history', v_hist,
    'history_has_more', (SELECT count(*) > 40 FROM (SELECT 1 FROM public.audit_logs
       WHERE entity_type IN ('revenue_goal', 'revenue_goal_award') AND (entity_id = _id::text OR details->>'goal_id' = _id::text) LIMIT 41) x),
    'generated_at', now());$n$,
  $m$'history_has_more'$m$);
