-- "Sem gerente" pela função antiga, como a tela de hoje chama (revisão do admin, 2026-12-21).
-- Situação: 20261220090000 criou admin_approve_seller_decision(_seller, _manager_mode, _manager, _expected_status),
-- que já resolve "Sem gerente" (modo 'none'). Mas a tela (useKycDecision.ts) manda para a função ANTIGA
-- `{_seller, _manager: null, _skip_manager: true}`; sem esse parâmetro o PostgREST responde "Could not find the
-- function" (PGRST202) e a tela recai no caminho de antes.
-- Agora: sobrecarga admin_approve_seller_with_manager(_seller, _manager, _skip_manager) SEM valores padrão (para não
-- ficar ambígua com a de dois parâmetros): `_skip_manager = true` = 'none' (não vincula ninguém; vínculo ativo que já
-- exista continua), `false` = mesma regra da de dois parâmetros ('choose' com gerente, 'default' sem). Devolve void,
-- igual à antiga. Quem quiser o retorno com o gerente e a conferência de situação usa admin_approve_seller_decision.

CREATE OR REPLACE FUNCTION app_private.admin_approve_seller_with_manager(_seller uuid, _manager uuid, _skip_manager boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'app_private'
AS $function$
BEGIN
  IF COALESCE(_skip_manager, false) AND _manager IS NOT NULL THEN
    RAISE EXCEPTION 'escolha um gerente ou "Sem gerente", não os dois';
  END IF;
  PERFORM app_private.admin_approve_seller_decision(_seller,
    CASE WHEN COALESCE(_skip_manager, false) THEN 'none' WHEN _manager IS NULL THEN 'default' ELSE 'choose' END,
    _manager, NULL);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_approve_seller_with_manager(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_approve_seller_with_manager(uuid, uuid, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_approve_seller_with_manager(_seller uuid, _manager uuid, _skip_manager boolean)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_approve_seller_with_manager(_seller, _manager, _skip_manager) $function$;
REVOKE ALL ON FUNCTION public.admin_approve_seller_with_manager(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_seller_with_manager(uuid, uuid, boolean) TO authenticated, service_role;
