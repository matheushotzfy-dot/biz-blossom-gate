-- Busca de seller do admin: equipe fora e aviso de resultado cortado (revisão do admin, 2026-12-25; rodada 6,
-- item 9; relatório admin-11, bug 10).
-- Substitui inteira app_private.admin_search_sellers (20261125230000) e cria app_private.admin_search_sellers_page
-- + casca pública INVOKER.
-- Como era: a busca lia `profiles` sem olhar o papel, então contas da equipe (admin, funcionário, gerente, sócio)
-- apareciam em "Quem indicou", no filtro de seller e nos outros seletores que usam a mesma busca; e devolvia as 8
-- mais novas que batiam, sem dizer que havia mais.
-- Agora:
--   * as duas excluem quem tem papel admin, employee, manager ou partner (a mesma regra de
--     app_private.notification_recipients);
--   * admin_search_sellers(_query) continua devolvendo a MESMA lista (até 8, mais novas antes, campos user_id, name,
--     email): quem chama hoje não muda;
--   * NOVA admin_search_sellers_page(_query, _limit DEFAULT 8) devolve {items (mesmo formato), has_more, limit};
--     `_limit` vai de 1 a 20. `has_more = true` quando há mais contas que batem do que as devolvidas.
-- Mínimo de 2 letras e máximo de 120 como antes; `%` e `_` são texto comum.

CREATE OR REPLACE FUNCTION app_private.admin_search_sellers_page(_query text, _limit integer DEFAULT 8)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_q   text := NULLIF(btrim(COALESCE(_query, '')), '');
  v_lim int := LEAST(GREATEST(COALESCE(_limit, 8), 1), 20);
  v_pat text;
  v_rows jsonb;
  v_n int;
BEGIN
  PERFORM app_private.assert_admin();
  IF v_q IS NULL OR length(v_q) < 2 THEN RETURN jsonb_build_object('items', '[]'::jsonb, 'has_more', false, 'limit', v_lim); END IF;
  IF length(v_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
  v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', COALESCE(NULLIF(btrim(COALESCE(s.full_name, '')), ''), s.email, 'Seller sem nome'), 'email', s.email) ORDER BY s.created_at DESC, s.user_id) FILTER (WHERE s.rn <= v_lim), '[]'::jsonb),
         count(*)
    INTO v_rows, v_n
    FROM (SELECT p.user_id, p.full_name, p.email, p.created_at, row_number() OVER (ORDER BY p.created_at DESC, p.user_id) AS rn
            FROM public.profiles p
           WHERE (COALESCE(p.full_name, '') ILIKE v_pat OR COALESCE(p.email, '') ILIKE v_pat)
             AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role IN ('admin', 'employee', 'manager', 'partner'))
           ORDER BY p.created_at DESC, p.user_id
           LIMIT v_lim + 1) s;
  RETURN jsonb_build_object('items', v_rows, 'has_more', v_n > v_lim, 'limit', v_lim);
END
$function$;
REVOKE ALL ON FUNCTION app_private.admin_search_sellers_page(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_search_sellers_page(text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_search_sellers_page(_query text, _limit integer DEFAULT 8)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_search_sellers_page(_query, _limit) $function$;
REVOKE ALL ON FUNCTION public.admin_search_sellers_page(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_search_sellers_page(text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.admin_search_sellers(_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN app_private.admin_search_sellers_page(_query, 8)->'items';
END
$function$;
REVOKE ALL ON FUNCTION app_private.admin_search_sellers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_search_sellers(text) TO authenticated, service_role;
