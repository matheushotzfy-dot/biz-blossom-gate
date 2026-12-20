-- Aprovação da conta respeita a escolha de gerente (revisão do admin, 2026-12-20; relatórios admin-03 bug 2 e
-- admin-04 bugs 1, 3 e 4).
-- Como era: admin_approve_seller_with_manager(_seller, _manager) tratava `_manager` nulo como "use o gerente padrão".
-- A tela manda nulo tanto para "Gerente padrão" quanto para "Sem gerente", então "Sem gerente" vinculava o seller ao
-- gerente padrão (que passava a ver a conta e ganhar comissão), e a tela dizia "KYC aprovado sem gerente". Além disso
-- a aprovação trocava o gerente de quem já tinha um vínculo ativo (vira o padrão), e uma ficha aberta havia tempo
-- aprovava por cima de uma reprovação feita por outra pessoa no meio.
-- Agora:
--   * NOVA admin_approve_seller_decision(_seller, _manager_mode, _manager, _expected_status), a que a tela deve usar:
--       _manager_mode 'none'    = não vincula ninguém (vínculo ativo que já exista continua; tirar é outra ação);
--                     'default' = mantém o vínculo ativo; sem vínculo, usa o gerente padrão (se houver);
--                     'keep'    = mantém o vínculo ativo; sem vínculo, fica sem gerente;
--                     'choose'  = vincula a `_manager` (obrigatório), trocando o atual se for outro.
--       _expected_status (opcional): se a situação da conta mudou desde que a ficha abriu, recusa com
--       "Esta conta não está mais esperando análise" e não aprova.
--     Devolve {manager_user_id, manager_changed, account_status_before} para o aviso dizer o que de fato aconteceu.
--   * A antiga admin_approve_seller_with_manager(_seller, _manager) continua com a mesma assinatura e passa a ser
--     'choose' quando `_manager` vem preenchido e 'default' quando vem nulo, ou seja, NÃO troca mais o gerente de quem
--     já tem um. "Sem gerente" de verdade só existe na função nova.
--   Senha recente, auditoria (`approve_kyc_with_manager`), aviso ao seller e limpeza do bloqueio de login seguem
--   iguais.

CREATE OR REPLACE FUNCTION app_private.admin_approve_seller_decision(_seller uuid, _manager_mode text, _manager uuid DEFAULT NULL, _expected_status text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'app_private'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _mode text := lower(btrim(COALESCE(_manager_mode, '')));
  _status text;
  _current uuid;
  _chosen uuid;
  _approved_at timestamptz := now();
BEGIN
  PERFORM app_private.assert_recent_auth();
  IF _mode NOT IN ('none', 'default', 'keep', 'choose') THEN RAISE EXCEPTION 'escolha o que fazer com o gerente'; END IF;
  IF _mode = 'choose' AND _manager IS NULL THEN RAISE EXCEPTION 'escolha o gerente'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(_seller::text));
  SELECT account_status INTO _status FROM public.profiles WHERE user_id = _seller FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _seller AND role IN ('admin','employee','manager','partner')) THEN
    RAISE EXCEPTION 'target is not seller';
  END IF;
  IF NULLIF(btrim(COALESCE(_expected_status, '')), '') IS NOT NULL AND _status IS DISTINCT FROM btrim(_expected_status) THEN
    RAISE EXCEPTION 'Esta conta não está mais esperando análise' USING HINT = 'not pending';
  END IF;

  SELECT manager_user_id INTO _current FROM public.manager_seller_assignments
   WHERE seller_user_id = _seller AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;

  _chosen := CASE
    WHEN _mode = 'choose' THEN _manager
    WHEN _mode IN ('keep', 'default') AND _current IS NOT NULL THEN _current
    WHEN _mode = 'default' THEN (SELECT manager_user_id FROM public.manager_settings WHERE auto_assign_new_sellers = true LIMIT 1)
    ELSE NULL END;

  UPDATE public.profiles SET account_status = 'approved', kyc_rejection_reason = NULL, approved_by = _admin, updated_at = _approved_at
   WHERE user_id = _seller;
  UPDATE auth.users SET banned_until = NULL WHERE id = _seller AND banned_until IS NOT NULL;
  IF _chosen IS NOT NULL AND _chosen IS DISTINCT FROM _current THEN
    PERFORM app_private.transfer_seller_manager(_seller, _chosen, 'Vínculo definido na aprovação da conta', _approved_at);
  END IF;
  INSERT INTO public.notifications(user_id, title, message, type, created_by)
  VALUES (_seller, 'Cadastro aprovado', 'Seu cadastro foi aprovado. Você já pode operar normalmente na plataforma.', 'success', _admin);
  PERFORM app_private.admin_audit(_admin, 'approve_kyc_with_manager', 'profile', _seller::text,
    jsonb_build_object('manager_user_id', COALESCE(_chosen, _current), 'manager_mode', _mode, 'previous_manager', _current,
                       'status_before', _status, 'approved_at', _approved_at));
  RETURN jsonb_build_object('manager_user_id', COALESCE(_chosen, _current),
                            'manager_changed', _chosen IS NOT NULL AND _chosen IS DISTINCT FROM _current,
                            'account_status_before', _status);
END
$function$;

REVOKE ALL ON FUNCTION app_private.admin_approve_seller_decision(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_approve_seller_decision(uuid, text, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_approve_seller_decision(_seller uuid, _manager_mode text, _manager uuid DEFAULT NULL, _expected_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_approve_seller_decision(_seller, _manager_mode, _manager, _expected_status) $function$;
REVOKE ALL ON FUNCTION public.admin_approve_seller_decision(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_seller_decision(uuid, text, uuid, text) TO authenticated, service_role;

-- A antiga: mesma assinatura e mesmo retorno (void), sem trocar o gerente de quem já tem um.
CREATE OR REPLACE FUNCTION app_private.admin_approve_seller_with_manager(_seller uuid, _manager uuid DEFAULT NULL::uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'app_private'
AS $function$
BEGIN
  PERFORM app_private.admin_approve_seller_decision(_seller, CASE WHEN _manager IS NULL THEN 'default' ELSE 'choose' END, _manager, NULL);
END
$function$;
