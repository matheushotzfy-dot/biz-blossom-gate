-- "Apagar lidas" não apaga mais a prova de leitura dos avisos da equipe (revisão do admin, 2026-12-20;
-- relatório admin-13, bugs 2 e 3).
-- Como era: admin_clean_notifications apagava qualquer notificação lida, inclusive as cópias dos avisos mandados
-- pela equipe (linhas com batch_id). "Quem recebeu" e "quem leu" de cada aviso são contados por essas linhas, então
-- depois da limpeza um aviso mandado a 40 sellers e lido por 30 virava "10 sellers, ninguém leu", e um aviso que todos
-- leram sumia de "Avisos enviados" junto com o texto e o horário do "Li e entendi". Não tinha volta.
-- Agora:
--   * a limpeza só apaga notificação lida SEM batch_id (as automáticas de venda, saque, análise...). Aviso da equipe
--     só sai pelo "Recolher" (admin_retract_notification), que é uma ação própria e auditada;
--   * get_admin_notifications_page passa a devolver também program.read_cleanable e program.read_old_cleanable
--     (o que a limpeza de fato apaga), para o diálogo mostrar a contagem certa; read e read_old não mudam;
--   * o público "Aguardando aprovação" inclui quem mandou os documentos e está em análise (`pending_review`), como o
--     texto da tela promete ("só quem ainda não teve o cadastro aprovado").

CREATE OR REPLACE FUNCTION app_private.admin_clean_notifications(_scope text, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin  uuid := app_private.assert_admin();
  v_scope  text := btrim(COALESCE(_scope, ''));
  v_reason text := btrim(COALESCE(_reason, ''));
  v_n      int;
  v_left   int;
BEGIN
  IF v_scope NOT IN ('read_old', 'read_all') THEN RAISE EXCEPTION 'escolha o que apagar'; END IF;
  IF length(v_reason) < 5 THEN RAISE EXCEPTION 'informe o motivo (mínimo 5 caracteres)'; END IF;
  IF length(v_reason) > 1000 THEN RAISE EXCEPTION 'motivo muito longo'; END IF;

  WITH d AS (
    DELETE FROM public.notifications
     WHERE ctid IN (SELECT n.ctid FROM public.notifications n
                     WHERE n.is_read AND n.batch_id IS NULL AND (v_scope = 'read_all' OR n.created_at < now() - interval '30 days')
                     LIMIT 20000)
    RETURNING 1)
  SELECT count(*)::int INTO v_n FROM d;
  IF v_n = 0 THEN RAISE EXCEPTION 'nenhuma notificação para apagar'; END IF;

  SELECT count(*)::int INTO v_left FROM public.notifications n
   WHERE n.is_read AND n.batch_id IS NULL AND (v_scope = 'read_all' OR n.created_at < now() - interval '30 days');

  PERFORM app_private.admin_audit(v_admin, 'notifications_clean', 'notification', 'bulk',
    jsonb_build_object('scope', v_scope, 'reason', v_reason, 'deleted', v_n, 'remaining', v_left));
  RETURN jsonb_build_object('deleted', v_n, 'remaining', v_left);
END
$function$;

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once(
  'app_private.get_admin_notifications_page(text,text,text,integer,integer)'::regprocedure,
  $o$'read_old',   count(*) FILTER (WHERE n.is_read AND n.created_at < now() - interval '30 days'),$o$,
  $n$'read_old',   count(*) FILTER (WHERE n.is_read AND n.created_at < now() - interval '30 days'),
           'read_cleanable', count(*) FILTER (WHERE n.is_read AND n.batch_id IS NULL),
           'read_old_cleanable', count(*) FILTER (WHERE n.is_read AND n.batch_id IS NULL AND n.created_at < now() - interval '30 days'),$n$,
  'read_old_cleanable');

CREATE OR REPLACE FUNCTION app_private.notification_recipients(_audience text)
RETURNS TABLE(user_id uuid)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT p.user_id
    FROM public.profiles p
   WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role IN ('admin', 'employee', 'manager', 'partner'))
     AND CASE _audience
           WHEN 'all'      THEN true
           WHEN 'approved' THEN p.account_status = 'approved'
           WHEN 'pending'  THEN p.account_status IN ('pending', 'pending_review')
           ELSE false
         END;
$function$;
