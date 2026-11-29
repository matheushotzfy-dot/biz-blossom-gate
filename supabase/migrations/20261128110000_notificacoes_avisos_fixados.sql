-- Notificações: venda aprovada certa, avisos da equipe fixados até o "Li e entendi" e entrega ao vivo.
--
-- 1) notify_transaction_paid tinha perdido a checagem de status (migração de 28/08): QUALQUER UPDATE em uma
--    transação (Pix expirado, recusa, reembolso, metadado) gerava "Nova venda aprovada". Foram 315 mil linhas
--    assim nos testes de carga. Agora só a passagem para um status pago (approved, paid, completed) avisa,
--    uma vez, com o produto, o valor e o link da venda.
-- 2) Colunas novas: read_at (quando leu), requires_ack (aviso da equipe que fica fixado), link_path (página do
--    painel que o aviso abre) e meta (dados da venda para o painel desenhar o valor sem ler o texto).
-- 3) O seller só consegue mudar a leitura da própria notificação. Aviso fixado não sai com "marcar todas":
--    só com acknowledge_notification (o botão "Li e entendi").
-- 4) admin_send_notification ganha o link opcional e marca todo aviso da equipe como fixado.
-- 5) notifications entra na publicação do realtime: o sino nunca recebia nada ao vivo.

-- 1) venda aprovada ─────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_transaction_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _what   text;
  _method text;
BEGIN
  IF NEW.user_id IS NULL OR NEW.status NOT IN ('approved', 'paid', 'completed') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('approved', 'paid', 'completed') THEN RETURN NEW; END IF;

  SELECT NULLIF(btrim(p.name), '') INTO _what FROM public.products p WHERE p.id = NEW.product_id;
  IF _what IS NULL AND NEW.payment_link_id IS NOT NULL THEN
    SELECT NULLIF(btrim(l.title), '') INTO _what FROM public.payment_links l WHERE l.id = NEW.payment_link_id;
  END IF;
  _method := CASE lower(COALESCE(NEW.payment_method, ''))
               WHEN 'pix' THEN 'Pix' WHEN 'credit_card' THEN 'cartão' WHEN 'card' THEN 'cartão' WHEN 'boleto' THEN 'boleto' ELSE NULL END;

  INSERT INTO public.notifications (user_id, type, title, message, link_path, meta)
  VALUES (
    NEW.user_id,
    'sale_paid',
    'Venda aprovada',
    left(COALESCE(_what, 'Venda'), 120) || ' por ' || app_private.fmt_brl(NEW.amount)
      || COALESCE(' no ' || _method, '') || '. Você recebe ' || app_private.fmt_brl(NEW.net_amount) || '.',
    '/vendas?venda=' || NEW.id::text,
    jsonb_build_object(
      'transaction_id', NEW.id, 'amount', NEW.amount, 'net_amount', NEW.net_amount,
      'payment_method', NEW.payment_method, 'product_name', _what, 'customer_name', NULLIF(btrim(COALESCE(NEW.customer_name, '')), '')
    )
  );
  RETURN NEW;
END;
$function$;

-- 2) colunas ─────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS requires_ack boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS link_path text,
  ADD COLUMN IF NOT EXISTS meta jsonb;

DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.notifications'::regclass AND conname = 'notifications_link_path_check') THEN
    ALTER TABLE public.notifications ADD CONSTRAINT notifications_link_path_check
      CHECK (link_path IS NULL OR (length(link_path) <= 200 AND link_path ~ '^/[A-Za-z0-9/_?=&.%#-]*$' AND link_path !~ '^//'));
  END IF;
END $migration$;

CREATE INDEX IF NOT EXISTS idx_notifications_pinned_user ON public.notifications (user_id, created_at) WHERE requires_ack AND NOT is_read;

-- avisos da equipe ainda não lidos passam a ficar fixados
UPDATE public.notifications SET requires_ack = true WHERE batch_id IS NOT NULL AND NOT is_read AND NOT requires_ack;

-- o trigger de venda precisa das colunas novas: recria depois do ALTER, também para vendas criadas já pagas
DROP TRIGGER IF EXISTS trg_notify_transaction_paid ON public.transactions;
CREATE TRIGGER trg_notify_transaction_paid
  AFTER INSERT OR UPDATE OF status ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.notify_transaction_paid();

-- 3) o seller só lê ──────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app_private.guard_notification_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  _jwt_role text := COALESCE(auth.role(), '');
BEGIN
  IF NEW.is_read AND NOT OLD.is_read AND NEW.read_at IS NULL THEN NEW.read_at := now(); END IF;
  IF NOT NEW.is_read THEN NEW.read_at := NULL; END IF;

  IF _jwt_role = 'service_role' THEN RETURN NEW; END IF;
  IF _jwt_role = '' AND session_user NOT IN ('authenticator', 'anon', 'authenticated') THEN RETURN NEW; END IF;

  -- quem está logado só muda a leitura; o resto da linha é do servidor
  NEW.id := OLD.id; NEW.user_id := OLD.user_id; NEW.title := OLD.title; NEW.message := OLD.message; NEW.type := OLD.type;
  NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at; NEW.batch_id := OLD.batch_id;
  NEW.requires_ack := OLD.requires_ack; NEW.link_path := OLD.link_path; NEW.meta := OLD.meta;

  IF OLD.is_read THEN NEW.is_read := true; NEW.read_at := OLD.read_at; RETURN NEW; END IF;

  -- aviso fixado só sai pelo "Li e entendi" (acknowledge_notification); "marcar todas" não leva ele junto
  IF NEW.is_read AND OLD.requires_ack AND COALESCE(current_setting('app.notif_ack', true), '') <> 'on' THEN
    NEW.is_read := false; NEW.read_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_00_guard_notification_update ON public.notifications;
CREATE TRIGGER trg_00_guard_notification_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_notification_update();

CREATE OR REPLACE FUNCTION public.acknowledge_notification(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _n   int;
  _at  timestamptz;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Entre de novo na sua conta.' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('app.notif_ack', 'on', true);
  UPDATE public.notifications SET is_read = true WHERE id = _id AND user_id = _uid AND NOT is_read;
  GET DIAGNOSTICS _n = ROW_COUNT;
  PERFORM set_config('app.notif_ack', 'off', true);
  SELECT read_at INTO _at FROM public.notifications WHERE id = _id AND user_id = _uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Este aviso não existe mais.'; END IF;
  RETURN jsonb_build_object('id', _id, 'read_at', _at, 'changed', _n > 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_notifications_read()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _n   int;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Entre de novo na sua conta.' USING ERRCODE = '42501'; END IF;
  UPDATE public.notifications SET is_read = true WHERE user_id = _uid AND NOT is_read AND NOT requires_ack;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$function$;

REVOKE ALL ON FUNCTION public.acknowledge_notification(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_notifications_read() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_notification(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read() TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.guard_notification_update() FROM PUBLIC, anon, authenticated;

-- 4) envio da equipe com link e fixado ───────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.admin_send_notification(text, uuid, text, text, text);
DROP FUNCTION IF EXISTS app_private.admin_send_notification(text, uuid, text, text, text);

CREATE FUNCTION app_private.admin_send_notification(_audience text, _user_id uuid, _title text, _message text, _type text, _link text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_admin uuid := app_private.assert_admin();
  v_aud   text := btrim(COALESCE(_audience, ''));
  v_type  text := btrim(COALESCE(_type, 'info'));
  v_link  text := NULLIF(btrim(COALESCE(_link, '')), '');
  v_title text;
  v_msg   text;
  v_batch uuid := gen_random_uuid();
  v_n     int;
  v_name  text;
BEGIN
  IF v_aud NOT IN ('all', 'approved', 'pending', 'one') THEN RAISE EXCEPTION 'escolha quem vai receber o aviso'; END IF;
  IF v_type NOT IN ('info', 'announcement', 'warning', 'success', 'alert') THEN RAISE EXCEPTION 'tipo de aviso inválido'; END IF;
  IF v_link IS NOT NULL AND (length(v_link) > 200 OR v_link !~ '^/[A-Za-z0-9/_?=&.%#-]*$' OR v_link ~ '^//') THEN
    RAISE EXCEPTION 'o link precisa ser uma página do painel, começando com /';
  END IF;

  v_title := btrim(regexp_replace(regexp_replace(COALESCE(_title, ''), '<[^>]*>', '', 'g'), 'javascript:', '', 'gi'));
  v_msg   := btrim(regexp_replace(regexp_replace(COALESCE(_message, ''), '<[^>]*>', '', 'g'), 'javascript:', '', 'gi'));
  IF length(v_title) < 1 THEN RAISE EXCEPTION 'escreva o título do aviso'; END IF;
  IF length(v_title) > 100 THEN RAISE EXCEPTION 'título muito longo (máximo 100 caracteres)'; END IF;
  IF length(v_msg) < 1 THEN RAISE EXCEPTION 'escreva a mensagem do aviso'; END IF;
  IF length(v_msg) > 500 THEN RAISE EXCEPTION 'mensagem muito longa (máximo 500 caracteres)'; END IF;

  IF v_aud = 'one' THEN
    IF _user_id IS NULL THEN RAISE EXCEPTION 'escolha o seller que vai receber'; END IF;
    SELECT COALESCE(NULLIF(btrim(COALESCE(p.full_name, '')), ''), p.email, 'Seller sem nome') INTO v_name FROM public.profiles p WHERE p.user_id = _user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'seller não encontrado'; END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.notifications n
              WHERE n.created_by = v_admin AND n.batch_id IS NOT NULL AND n.title = v_title AND n.message = v_msg
                AND n.created_at > now() - interval '5 minutes'
                AND (v_aud <> 'one' OR n.user_id = _user_id)) THEN
    RAISE EXCEPTION 'este aviso já foi enviado há poucos minutos';
  END IF;

  IF v_aud = 'one' THEN
    INSERT INTO public.notifications (user_id, title, message, type, created_by, batch_id, requires_ack, link_path)
    VALUES (_user_id, v_title, v_msg, v_type, v_admin, v_batch, true, v_link);
    v_n := 1;
  ELSE
    INSERT INTO public.notifications (user_id, title, message, type, created_by, batch_id, requires_ack, link_path)
    SELECT r.user_id, v_title, v_msg, v_type, v_admin, v_batch, true, v_link FROM app_private.notification_recipients(v_aud) r;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 THEN RAISE EXCEPTION 'nenhum seller nessa lista'; END IF;
  END IF;

  PERFORM app_private.admin_audit(v_admin, 'notification_send', 'notification', v_batch::text,
    jsonb_build_object('audience', v_aud, 'user_id', _user_id, 'title', v_title, 'type', v_type, 'link', v_link, 'delivered', v_n));
  RETURN jsonb_build_object('batch_id', v_batch, 'delivered', v_n, 'name', v_name);
END
$function$;

CREATE FUNCTION public.admin_send_notification(_audience text, _user_id uuid, _title text, _message text, _type text, _link text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$ BEGIN
  IF btrim(COALESCE(_audience, '')) <> 'one' THEN PERFORM app_private.assert_recent_auth(); END IF;
  RETURN app_private.admin_send_notification(_audience, _user_id, _title, _message, _type, _link);
END $function$;

REVOKE ALL ON FUNCTION app_private.admin_send_notification(text, uuid, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_send_notification(text, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_send_notification(text, uuid, text, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_send_notification(text, uuid, text, text, text, text) TO authenticated, service_role;

-- detalhe do aviso: quando cada um leu e o link
CREATE OR REPLACE FUNCTION app_private.get_admin_notification_batch(_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM app_private.assert_admin();
  SELECT jsonb_build_object(
           'batch_id', b.batch_id, 'title', b.title, 'message', b.message, 'type', b.type, 'sent_at', b.sent_at, 'link_path', b.link_path,
           'sent_by_name', (SELECT COALESCE(NULLIF(btrim(COALESCE(p.full_name, '')), ''), p.email) FROM public.profiles p WHERE p.user_id = b.sent_by),
           'recipients', b.recipients, 'read', b.read_n,
           'items', COALESCE((
             SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'name', r.name, 'email', r.email, 'is_read', r.is_read, 'read_at', r.read_at) ORDER BY r.is_read, r.read_at DESC NULLS LAST, r.name)
               FROM (SELECT n.user_id, n.is_read, n.read_at, p.email,
                            COALESCE(NULLIF(btrim(COALESCE(p.full_name, '')), ''), p.email, 'Seller sem nome') AS name
                       FROM public.notifications n
                       LEFT JOIN public.profiles p ON p.user_id = n.user_id
                      WHERE n.batch_id = _batch_id
                      ORDER BY n.is_read, n.read_at DESC NULLS LAST, 5 NULLS LAST
                      LIMIT 200) r), '[]'::jsonb))
    INTO v
    FROM (SELECT n.batch_id, min(n.title) AS title, min(n.message) AS message, min(n.type) AS type, min(n.created_at) AS sent_at, min(n.link_path) AS link_path,
                 (array_agg(n.created_by))[1] AS sent_by, count(*)::int AS recipients, (count(*) FILTER (WHERE n.is_read))::int AS read_n
            FROM public.notifications n
           WHERE n.batch_id = _batch_id
           GROUP BY n.batch_id) b;
  IF v IS NULL THEN RAISE EXCEPTION 'aviso não encontrado'; END IF;
  RETURN v;
END
$function$;

-- 5) realtime ────────────────────────────────────────────────────────────────────────────────────────────────
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $migration$;
