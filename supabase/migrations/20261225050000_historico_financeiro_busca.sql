-- Auditoria financeira > Histórico: busca por texto (revisão do admin, 2026-12-25; rodada 6, item 4).
-- Substitui get_financial_action_history (app_private e casca pública, 20261125130000) por uma versão com um
-- parâmetro NOVO no fim, `_search text DEFAULT NULL`. A de 6 parâmetros é apagada (as duas juntas deixariam o
-- PostgREST sem saber qual chamar); a chamada de hoje, com os 6 nomes, continua igual e devolve o mesmo formato.
-- A busca (2 a 120 caracteres; `%` e `_` são texto comum; menos de 2 é ignorada) procura, sem diferenciar
-- maiúsculas, em: motivo escrito, nome da ação, nome e e-mail do seller, nome e e-mail de quem fez, e o começo do
-- código da origem (`entity_id`, venda/disputa/ajuste) ou do próprio registro. O código aceita `#` na frente.
-- Com busca, `total`, `rows` E `summary` respeitam a busca (as contagens das abas passam a ser do que bate);
-- sem busca, tudo igual a antes. `summary` continua sem olhar `_action`, como antes.

DROP FUNCTION IF EXISTS public.get_financial_action_history(uuid, timestamp with time zone, timestamp with time zone, text, integer, integer);
DROP FUNCTION IF EXISTS app_private.get_financial_action_history(uuid, timestamp with time zone, timestamp with time zone, text, integer, integer);

CREATE OR REPLACE FUNCTION app_private.get_financial_action_history(
  _seller uuid DEFAULT NULL::uuid,
  _from timestamp with time zone DEFAULT NULL::timestamp with time zone,
  _to timestamp with time zone DEFAULT NULL::timestamp with time zone,
  _action text DEFAULT NULL::text,
  _limit integer DEFAULT 50,
  _offset integer DEFAULT 0,
  _search text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _rows jsonb; _total bigint; _summary jsonb;
  _q text := NULLIF(btrim(COALESCE(_search, '')), '');
  _like text; _code text;
BEGIN
  IF _q IS NOT NULL AND length(_q) > 120 THEN RAISE EXCEPTION 'busca muito longa'; END IF;
  IF _q IS NOT NULL AND length(_q) < 2 THEN _q := NULL; END IF;
  IF _q IS NOT NULL THEN
    _like := '%' || replace(replace(replace(_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    _code := lower(ltrim(_q, '#'));
    _code := CASE WHEN _code ~ '^[0-9a-f-]{4,36}$' THEN _code || '%' ELSE NULL END;
  END IF;

  WITH scope AS (
    SELECT l.*, sp.full_name AS seller_name, sp.email AS seller_email, ap.full_name AS actor_name, ap.email AS actor_email
    FROM public.financial_action_log l
    LEFT JOIN public.profiles sp ON sp.user_id = l.seller_user_id
    LEFT JOIN public.profiles ap ON ap.user_id = l.actor_id
    WHERE (_seller IS NULL OR l.seller_user_id = _seller)
      AND (_from IS NULL OR l.created_at >= _from)
      AND (_to IS NULL OR l.created_at < _to)
      AND (_like IS NULL
           OR COALESCE(l.reason, '') ILIKE _like
           OR l.action ILIKE _like
           OR COALESCE(sp.full_name, '') ILIKE _like OR COALESCE(sp.email, '') ILIKE _like
           OR COALESCE(ap.full_name, '') ILIKE _like OR COALESCE(ap.email, '') ILIKE _like
           OR (_code IS NOT NULL AND (l.entity_id::text LIKE _code OR l.id::text LIKE _code)))
  ), summary AS (
    SELECT jsonb_build_object(
      'total',      count(*),
      'ajuste',     count(*) FILTER (WHERE action LIKE 'ajuste%'),
      'reembolso',  count(*) FILTER (WHERE action LIKE 'reembolso%'),
      'chargeback', count(*) FILTER (WHERE action LIKE 'chargeback%'),
      'disputa',    count(*) FILTER (WHERE action LIKE 'disputa%')
    ) AS s FROM scope
  ), picked AS (
    SELECT * FROM scope WHERE _action IS NULL OR action LIKE _action || '%'
  )
  SELECT (SELECT s FROM summary),
         (SELECT count(*) FROM picked),
         (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC, r.id), '[]'::jsonb) FROM (
            SELECT * FROM picked
            ORDER BY created_at DESC, id
            LIMIT LEAST(GREATEST(COALESCE(_limit, 50), 1), 200) OFFSET GREATEST(COALESCE(_offset, 0), 0)
          ) r)
    INTO _summary, _total, _rows;

  RETURN jsonb_build_object('total', _total, 'rows', _rows, 'summary', _summary);
END $function$;

REVOKE ALL ON FUNCTION app_private.get_financial_action_history(uuid, timestamp with time zone, timestamp with time zone, text, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_financial_action_history(uuid, timestamp with time zone, timestamp with time zone, text, integer, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_financial_action_history(
  _seller uuid DEFAULT NULL::uuid,
  _from timestamp with time zone DEFAULT NULL::timestamp with time zone,
  _to timestamp with time zone DEFAULT NULL::timestamp with time zone,
  _action text DEFAULT NULL::text,
  _limit integer DEFAULT 50,
  _offset integer DEFAULT 0,
  _search text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_financial_action_history($1, $2, $3, $4, $5, $6, $7) $function$;

REVOKE ALL ON FUNCTION public.get_financial_action_history(uuid, timestamp with time zone, timestamp with time zone, text, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_financial_action_history(uuid, timestamp with time zone, timestamp with time zone, text, integer, integer, text) TO authenticated, service_role;
