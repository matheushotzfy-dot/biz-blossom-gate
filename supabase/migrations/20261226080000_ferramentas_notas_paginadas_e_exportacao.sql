-- Ferramentas do admin: notas sobre sellers em páginas e exportação de dados só auditada dentro do limite
-- (revisão 13 do admin, bugs 12 e 13; rodada 7 do banco, 2026-12-26).
-- Como era (20261125310000_admin_tools.sql):
--   * get_admin_seller_notes(_seller_id, _limit) (:163) devolvia até 100 notas, sem jeito de pedir as seguintes.
--   * admin_export_page (:335-338) gravava `data_export` com o total na primeira página, antes de a tela descobrir que o
--     recorte passava do limite de 50.000 linhas: ficava na auditoria (e no número "Exportações") um arquivo que não
--     existiu.
-- Agora:
--   * get_admin_seller_notes ganha `_before timestamptz` e `_before_id uuid` no fim (opcionais): sem eles, devolve o
--     mesmo de hoje (mesma ordem: mais nova antes, empate pelo id). O retorno ganha `has_more` e `next` =
--     {before, before_id} para pedir a página seguinte; `total` continua sendo o total do seller (ou de todos). A de 2
--     parâmetros é apagada e recriada com 4: a chamada de hoje (`{_seller_id, _limit}`) continua valendo; `types.ts`
--     precisa ser regenerado para ver os parâmetros novos.
--   * admin_export_page recusa na primeira página recorte com mais de 50.000 linhas ("Este recorte tem N linhas e o
--     limite por arquivo é 50.000. Escolha um período menor.", hint `export_too_big`) sem gravar nada; dentro do
--     limite grava `data_export` como antes. Exportação cancelada no meio continua registrada (a primeira página já
--     saiu do servidor).
-- admin_export_page é remendo por trecho (para com "trecho não encontrado" se o texto em produção for outro).

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

-- bug 13 -----------------------------------------------------------------------------------------------------------
SELECT pg_temp.patch_once('app_private.admin_export_page(text,timestamptz,timestamptz,timestamptz,uuid,integer)'::regprocedure,
  $o$  IF v_first THEN
    PERFORM app_private.admin_audit(v_admin, 'data_export'$o$,
  $n$  IF v_first AND v_total > 50000 THEN
    RAISE EXCEPTION 'Este recorte tem % linhas e o limite por arquivo é 50.000. Escolha um período menor.',
      regexp_replace(v_total::text, '(\d)(?=(\d{3})+$)', '\1.', 'g')
      USING ERRCODE = '22023', HINT = 'export_too_big', DETAIL = v_total::text;
  END IF;
  IF v_first THEN
    PERFORM app_private.admin_audit(v_admin, 'data_export'$n$,
  $m$IF v_first AND v_total > 50000 THEN$m$);

-- bug 12 -----------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_admin_seller_notes(uuid, integer);
DROP FUNCTION IF EXISTS app_private.get_admin_seller_notes(uuid, integer);

CREATE OR REPLACE FUNCTION app_private.get_admin_seller_notes(_seller_id uuid DEFAULT NULL::uuid, _limit integer DEFAULT 30, _before timestamp with time zone DEFAULT NULL::timestamp with time zone, _before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lim integer := LEAST(GREATEST(COALESCE(_limit, 30), 1), 100);
  v_items jsonb; v_more boolean; v_next jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  IF (_before IS NULL) <> (_before_id IS NULL) THEN RAISE EXCEPTION 'cursor incompleto'; END IF;
  -- ordem: mais nova antes, empate pelo id crescente (a mesma de antes); a página seguinte começa depois da última
  WITH x AS (
    SELECT n.* FROM public.seller_notes n
     WHERE (_seller_id IS NULL OR n.seller_user_id = _seller_id)
       AND (_before IS NULL OR n.created_at < _before OR (n.created_at = _before AND n.id > _before_id))
     ORDER BY n.created_at DESC, n.id
     LIMIT v_lim + 1
  ), k AS (
    SELECT x.*, row_number() OVER (ORDER BY x.created_at DESC, x.id) AS rn FROM x
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', k.id, 'seller_id', k.seller_user_id, 'seller_name', COALESCE(NULLIF(btrim(COALESCE(s.full_name, '')), ''), s.email, 'Seller sem nome'),
        'seller_email', s.email, 'author_name', NULLIF(btrim(COALESCE(a.full_name, '')), ''), 'author_role', k.author_role,
        'content', k.content, 'created_at', k.created_at) ORDER BY k.rn) FILTER (WHERE k.rn <= v_lim), '[]'::jsonb),
         COALESCE(bool_or(k.rn > v_lim), false),
         (jsonb_agg(jsonb_build_object('before', k.created_at, 'before_id', k.id)) FILTER (WHERE k.rn = v_lim)) -> 0
    INTO v_items, v_more, v_next
    FROM k
    LEFT JOIN public.profiles s ON s.user_id = k.seller_user_id
    LEFT JOIN public.profiles a ON a.user_id = k.author_user_id;

  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.seller_notes n WHERE _seller_id IS NULL OR n.seller_user_id = _seller_id),
    'items', v_items,
    'has_more', v_more,
    'next', CASE WHEN v_more THEN v_next END,
    'generated_at', now());
END
$function$;
REVOKE ALL ON FUNCTION app_private.get_admin_seller_notes(uuid, integer, timestamp with time zone, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_seller_notes(uuid, integer, timestamp with time zone, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_admin_seller_notes(_seller_id uuid DEFAULT NULL::uuid, _limit integer DEFAULT 30, _before timestamp with time zone DEFAULT NULL::timestamp with time zone, _before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_admin_seller_notes(_seller_id, _limit, _before, _before_id); $function$;
REVOKE ALL ON FUNCTION public.get_admin_seller_notes(uuid, integer, timestamp with time zone, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_seller_notes(uuid, integer, timestamp with time zone, uuid) TO authenticated, service_role;
