-- Achado de segurança resolvido continua resolvido (revisão do admin, 2026-12-23; relatório admin-08, bug 11).
-- Como era: a edge function analyze-security-finding (chave de serviço) grava `analyzing` no começo e
-- `analyzed`/`failed` no fim, sem olhar a situação. "Resolver" fica ligado durante a análise, e como registrar um achado
-- já dispara a análise, um achado resolvido nesse meio voltava a "analisado" (pendente) quando a análise terminava.
-- Escolha: resolver NO BANCO, não na edge function. Um gatilho vale para qualquer caminho (a edge publicada hoje, a tela
-- e a chave de serviço) e não depende de publicar função. A edge function não foi alterada.
-- Agora:
--   * gatilho trg_00_keep_security_finding_resolved (BEFORE UPDATE): se a linha está `resolved`, a situação e
--     `resolved_at` não mudam; o resultado da análise (risco, resumo, recomendações, data) ainda é gravado, então o
--     admin vê a análise que terminou depois de resolver. Só sai de `resolved` pela ação de reabrir.
--   * NOVA admin_reopen_security_finding(_id, _reason): só admin, motivo >= 5, volta para `analyzed` (se já tem análise)
--     ou `pending`, limpa `resolved_at` e audita `security_finding_reopen`. Sem senha (reabrir não libera nada).

CREATE OR REPLACE FUNCTION app_private.keep_security_finding_resolved()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.status = 'resolved' AND NEW.status IS DISTINCT FROM 'resolved'
     AND COALESCE(current_setting('app.finding_reopen', true), '') <> 'on' THEN
    NEW.status := 'resolved';
    NEW.resolved_at := OLD.resolved_at;
    NEW.error_message := OLD.error_message;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app_private.keep_security_finding_resolved() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_00_keep_security_finding_resolved ON public.security_findings;
CREATE TRIGGER trg_00_keep_security_finding_resolved BEFORE UPDATE ON public.security_findings
  FOR EACH ROW EXECUTE FUNCTION app_private.keep_security_finding_resolved();

CREATE OR REPLACE FUNCTION app_private.admin_reopen_security_finding(_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 1000);
  f public.security_findings%ROWTYPE;
  _status text;
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT * INTO f FROM public.security_findings WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'achado não encontrado'; END IF;
  IF f.status <> 'resolved' THEN RAISE EXCEPTION 'este achado não está resolvido'; END IF;
  _status := CASE WHEN f.ai_summary IS NOT NULL THEN 'analyzed' ELSE 'pending' END;
  PERFORM set_config('app.finding_reopen', 'on', true);
  UPDATE public.security_findings SET status = _status, resolved_at = NULL, updated_at = now() WHERE id = _id;
  PERFORM set_config('app.finding_reopen', 'off', true);
  PERFORM app_private.admin_audit(_admin, 'security_finding_reopen', 'security_finding', _id::text,
    jsonb_build_object('reason', _r, 'status', _status, 'title', f.title));
  RETURN jsonb_build_object('id', _id, 'status', _status);
END $function$;
REVOKE ALL ON FUNCTION app_private.admin_reopen_security_finding(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_reopen_security_finding(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_reopen_security_finding(_id uuid, _reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_reopen_security_finding(_id, _reason) $function$;
REVOKE ALL ON FUNCTION public.admin_reopen_security_finding(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reopen_security_finding(uuid, text) TO authenticated, service_role;
