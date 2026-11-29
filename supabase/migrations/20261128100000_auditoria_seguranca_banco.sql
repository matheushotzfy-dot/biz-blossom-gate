-- Auditoria de segurança de 2026-11-28 (banco). Pode rodar de novo sem erro.

-- 1) Produto: o seller conseguia voltar para "active" um produto que a EQUIPE desativou (o admin desativa gravando
--    status 'inactive' + motivo em rejection_reason) e tirar o "apagado" de um produto que a equipe apagou.
--    Agora: pausar e retomar continua livre para o que o próprio seller pausou (inactive sem motivo da equipe);
--    produto desativado pela equipe só volta pela revisão (pending_review) e produto apagado só a equipe restaura.
--    Gerente deixa de passar por cima da trava (só o admin passa).
CREATE OR REPLACE FUNCTION public.guard_product_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
BEGIN
  -- chave de serviço e jobs internos passam
  IF _caller IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.has_role(_caller, 'admin'::app_role) THEN
    RETURN NEW;
  END IF;

  -- Colunas da equipe ficam como estavam
  NEW.classification := OLD.classification;
  NEW.rejection_reason := OLD.rejection_reason;

  -- Produto apagado: o seller não desfaz o apagar nem muda a situação
  IF OLD.deleted_at IS NOT NULL THEN
    NEW.deleted_at := OLD.deleted_at;
    NEW.status := OLD.status;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'active' AND OLD.status = 'inactive' AND OLD.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'A equipe desativou este produto. Envie para revisão para ele voltar ao ar.'
        USING ERRCODE = 'insufficient_privilege', HINT = 'product_status_restricted';
    END IF;
    IF NOT (
      NEW.status = 'pending_review'
      OR NEW.status = 'inactive'
      OR (NEW.status = 'active' AND OLD.status = 'inactive')
    ) THEN
      RAISE EXCEPTION 'Alteração de status não permitida'
        USING ERRCODE = 'insufficient_privilege', HINT = 'product_status_restricted';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- 2) Arquivos: o bucket público product-images aceitava o tipo image/svg+xml. A trava por extensão barra ".svg",
--    mas um arquivo "foto.png" enviado como SVG era servido como SVG (script rodando no domínio do storage).
UPDATE storage.buckets
   SET allowed_mime_types = array_remove(allowed_mime_types, 'image/svg+xml')
 WHERE id = 'product-images' AND 'image/svg+xml' = ANY(allowed_mime_types);

--    course-content e ticket-attachments aceitavam qualquer tipo: um HTML enviado como "aula.pdf" virava uma
--    página hospedada no domínio do storage (link assinado). Agora só tipos de material de curso / anexo.
UPDATE storage.buckets SET allowed_mime_types = ARRAY[
  'video/*', 'audio/*',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'application/pdf', 'application/epub+zip',
  'application/zip', 'application/x-zip-compressed', 'application/vnd.rar', 'application/x-rar-compressed', 'application/x-7z-compressed',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain', 'text/csv', 'application/octet-stream'
] WHERE id = 'course-content';

UPDATE storage.buckets SET allowed_mime_types = ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif',
  'application/pdf',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv', 'application/octet-stream'
] WHERE id = 'ticket-attachments';

-- 3) Políticas de INSERT sem uso que abriam brecha:
--    - profiles: o perfil nasce pelo gatilho do cadastro; um INSERT do próprio usuário poderia criar perfil já
--      aprovado se o gatilho falhasse.
--    - ip_logs: quem grava é o servidor (gated-login, track-user-ip); pelo cliente dava para forjar histórico de IP.
DO $migration$
DECLARE r record;
BEGIN
  FOR r IN SELECT policyname, tablename FROM pg_policies
            WHERE schemaname = 'public' AND tablename IN ('profiles', 'ip_logs') AND cmd = 'INSERT'
              AND permissive = 'PERMISSIVE' AND roles::text NOT LIKE '%service_role%'
              AND COALESCE(with_check, '') NOT ILIKE '%has_role%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $migration$;

-- 4) Link de pagamento: na criação o cliente escolhia contadores (cliques, receita, usos) e a situação da equipe
--    (a trava só valia no UPDATE), e conta sem cadastro aprovado criava link para receber pagamento — produto já
--    exigia aprovação. Agora a criação zera esses campos e exige cadastro aprovado.
CREATE OR REPLACE FUNCTION app_private.guard_payment_link_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _status text;
BEGIN
  IF auth.uid() IS NULL OR public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;
  SELECT account_status INTO _status FROM public.profiles WHERE user_id = NEW.user_id;
  IF _status = 'blocked' THEN
    RAISE EXCEPTION 'Sua conta está bloqueada. Não é possível criar links de pagamento.' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(_status, 'pending') NOT IN ('approved', 'active') THEN
    RAISE EXCEPTION 'Seu cadastro ainda está em análise. Você cria links de pagamento depois da aprovação.' USING ERRCODE = '42501';
  END IF;
  IF NEW.subscription_plan_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.subscription_plans sp WHERE sp.id = NEW.subscription_plan_id AND sp.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Escolha um plano seu para este link.' USING ERRCODE = '42501';
  END IF;
  NEW.clicks := 0; NEW.checkout_starts := 0; NEW.payment_attempts := 0; NEW.failed_attempts := 0;
  NEW.current_uses := 0; NEW.total_revenue := 0; NEW.version := 1;
  NEW.admin_status := 'clear'; NEW.admin_block_reason := NULL; NEW.admin_blocked_at := NULL; NEW.admin_blocked_by := NULL;
  NEW.archived_at := NULL;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION app_private.guard_payment_link_insert() FROM PUBLIC, anon, authenticated;
DO $migration$
BEGIN
  SET LOCAL lock_timeout = '6s';
  DROP TRIGGER IF EXISTS trg_00_guard_payment_link_insert ON public.payment_links;
  CREATE TRIGGER trg_00_guard_payment_link_insert BEFORE INSERT ON public.payment_links
    FOR EACH ROW EXECUTE FUNCTION app_private.guard_payment_link_insert();
END $migration$;

-- 5) Cupom: o limite de tentativas era por código, então testar códigos diferentes não tinha limite nenhum.
--    Ganha um segundo limite por IP de quem pergunta (30 por minuto); sem IP no pedido, vale só o primeiro.
DO $migration$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('app_private.validate_coupon(text,uuid,numeric)'::regprocedure);
  IF position('coupon_ip:' in d) = 0 THEN
    d := replace(d,
      '  SELECT user_id INTO _owner FROM public.products WHERE id = _product_id AND status = ''active'' AND deleted_at IS NULL LIMIT 1;',
      '  _ip := NULLIF(btrim(split_part(COALESCE(current_setting(''request.headers'', true)::json->>''x-forwarded-for'', ''''), '','', 1)), '''');
  IF _ip IS NOT NULL THEN
    SELECT allowed INTO _allowed FROM public.bump_rate_limit(''coupon_ip:'' || md5(_ip), 60, 30) LIMIT 1;
    IF NOT COALESCE(_allowed, false) THEN
      RETURN QUERY SELECT false, NULL::uuid, 0::numeric, NULL::text, 0::numeric, false, ''Tente novamente em instantes''; RETURN;
    END IF;
  END IF;
  SELECT user_id INTO _owner FROM public.products WHERE id = _product_id AND status = ''active'' AND deleted_at IS NULL LIMIT 1;');
    d := replace(d, '  _allowed boolean;
BEGIN', '  _allowed boolean;
  _ip text;
BEGIN');
    IF position('coupon_ip:' in d) = 0 OR position('_ip text;' in d) = 0 THEN
      RAISE EXCEPTION 'validate_coupon: trecho esperado não encontrado';
    END IF;
    EXECUTE d;
  END IF;
END $migration$;

-- 6) Reembolso pelo seller tira dinheiro do saldo e não pedia a senha de novo (o saque pede). Com uma sessão
--    roubada dava para reembolsar todas as vendas. Agora exige senha confirmada nos últimos 10 minutos; a tela
--    abre a janela da senha quando o servidor pede e repete o reembolso.
DO $migration$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('app_private.seller_refund_transaction(uuid,numeric,text)'::regprocedure);
  IF position('assert_recent_auth' in d) = 0 THEN
    d := replace(d, '  IF _uid IS NULL THEN RAISE EXCEPTION ''não autenticado''; END IF;',
                    '  IF _uid IS NULL THEN RAISE EXCEPTION ''não autenticado''; END IF;
  PERFORM app_private.assert_recent_auth();');
    IF position('assert_recent_auth' in d) = 0 THEN RAISE EXCEPTION 'seller_refund_transaction: trecho esperado não encontrado'; END IF;
    EXECUTE d;
  END IF;
END $migration$;

-- 7) Banir seller não funcionava: a função admin-ban-seller gravava products.status = 'suspended', que o CHECK de
--    products recusa; com qualquer produto cadastrado o banimento falhava e o "desfazer" ainda deixava a conta como
--    'active' (situação que libera criar produto). E as sessões nunca caíam: auth.admin.signOut recebe um JWT, não
--    o id da conta. Agora o banimento é uma função só, numa transação: conta bloqueada, saldo congelado, produtos
--    fora do ar (com o motivo da equipe, então o seller não os reativa), links de pagamento bloqueados, login
--    barrado no Auth (banned_until) e sessões encerradas. Aprovar a conta de novo tira o bloqueio do Auth.
CREATE OR REPLACE FUNCTION app_private.revoke_user_sessions(_user uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _n integer;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = _user;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $function$;
REVOKE ALL ON FUNCTION app_private.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.revoke_user_sessions(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(_user uuid)
 RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path TO 'public'
AS $function$ SELECT app_private.revoke_user_sessions($1) $function$;
REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;

CREATE OR REPLACE FUNCTION app_private.admin_ban_seller(_target uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(btrim(regexp_replace(COALESCE(_reason, ''), '[[:cntrl:]<>]+', ' ', 'g')), 500);
  _products integer; _links integer;
BEGIN
  PERFORM app_private.assert_recent_auth();
  IF _target IS NULL OR _target = _admin THEN RAISE EXCEPTION 'conta inválida'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _target AND role = 'admin') THEN
    RAISE EXCEPTION 'não é possível bloquear um administrador';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(_target::text));
  UPDATE public.profiles SET account_status = 'blocked', balance_frozen = true WHERE user_id = _target;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
  UPDATE public.products SET status = 'inactive', rejection_reason = 'Conta bloqueada pela equipe.'
   WHERE user_id = _target AND deleted_at IS NULL AND status IN ('active', 'pending_review');
  GET DIAGNOSTICS _products = ROW_COUNT;
  UPDATE public.payment_links
     SET admin_status = 'blocked', admin_block_reason = 'Conta bloqueada pela equipe.', admin_blocked_at = now(), admin_blocked_by = _admin
   WHERE user_id = _target AND admin_status IS DISTINCT FROM 'blocked';
  GET DIAGNOSTICS _links = ROW_COUNT;
  UPDATE auth.users SET banned_until = now() + interval '100 years' WHERE id = _target;
  PERFORM app_private.revoke_user_sessions(_target);
  INSERT INTO public.notifications (user_id, title, message, type, created_by)
  VALUES (_target, 'Conta bloqueada',
    'Sua conta foi bloqueada pela equipe. Os produtos e os links de pagamento saíram do ar e o saldo está congelado. Fale com o suporte.',
    'error', _admin);
  PERFORM app_private.admin_audit(_admin, 'ban_seller', 'profile', _target::text,
    jsonb_build_object('reason', _r, 'products', _products, 'payment_links', _links));
  RETURN jsonb_build_object('products', _products, 'payment_links', _links);
END $function$;
REVOKE ALL ON FUNCTION app_private.admin_ban_seller(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_ban_seller(uuid, text) TO authenticated;
CREATE OR REPLACE FUNCTION public.admin_ban_seller(_target uuid, _reason text)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public'
AS $function$ SELECT app_private.admin_ban_seller($1, $2) $function$;
REVOKE ALL ON FUNCTION public.admin_ban_seller(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ban_seller(uuid, text) TO authenticated;

DO $migration$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('app_private.admin_approve_seller_with_manager(uuid,uuid)'::regprocedure);
  IF position('banned_until' in d) = 0 THEN
    d := replace(d, 'UPDATE public.profiles SET account_status=''approved'',kyc_rejection_reason=NULL,approved_by=_admin,updated_at=_approved_at WHERE user_id=_seller;',
                    'UPDATE public.profiles SET account_status=''approved'',kyc_rejection_reason=NULL,approved_by=_admin,updated_at=_approved_at WHERE user_id=_seller;
  UPDATE auth.users SET banned_until = NULL WHERE id = _seller AND banned_until IS NOT NULL;');
    IF position('banned_until' in d) = 0 THEN RAISE EXCEPTION 'admin_approve_seller_with_manager: trecho esperado não encontrado'; END IF;
    EXECUTE d;
  END IF;
END $migration$;
