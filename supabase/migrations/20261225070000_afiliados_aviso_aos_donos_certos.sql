-- Afiliados do admin: pausar e liberar avisam só os donos dos links que mudaram (revisão do admin, 2026-12-25;
-- rodada 6, item 8; relatório admin-11, bug 8).
-- Substitui inteira app_private.admin_set_affiliate_hold (corpo de 20261125210000 com o remendo de 20261220130000,
-- `paused_by_owner = true`). Mesma assinatura; a casca pública (que confere a senha recente) não muda.
-- Como era:
--   * pausar: o aviso aos donos escolhia os links por `admin_hold_reason = _r`, então o dono de um link do mesmo
--     afiliado pausado ANTES com o mesmo motivo (os motivos prontos se repetem) recebia o aviso de novo;
--   * liberar: o aviso ia para os donos de TODOS os links do afiliado, inclusive os que nunca estiveram pausados.
-- Agora os dois avisos saem do RETURNING owner_user_id do próprio UPDATE (um aviso por dono, mesmo com vários
-- links dele). Texto, contagem, auditoria e erros iguais.

CREATE OR REPLACE FUNCTION app_private.admin_set_affiliate_hold(_affiliate_user_id uuid, _link_id uuid, _hold boolean, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);
  _n int;
  _prev text;
  _owners uuid[];
BEGIN
  IF _hold IS NULL OR _affiliate_user_id IS NULL THEN RAISE EXCEPTION 'ação inválida'; END IF;
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.affiliate_links WHERE affiliate_user_id = _affiliate_user_id) THEN RAISE EXCEPTION 'afiliado não encontrado'; END IF;
  IF _link_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.affiliate_links WHERE id = _link_id AND affiliate_user_id = _affiliate_user_id) THEN
    RAISE EXCEPTION 'link não encontrado';
  END IF;

  IF _hold THEN
    WITH u AS (
      UPDATE public.affiliate_links SET is_active = false, paused_by_owner = true, admin_hold_reason = _r, admin_hold_at = now()
       WHERE affiliate_user_id = _affiliate_user_id AND (_link_id IS NULL OR id = _link_id) AND admin_hold_at IS NULL
      RETURNING owner_user_id)
    SELECT count(*), array_agg(DISTINCT owner_user_id) INTO _n, _owners FROM u;
    IF _n = 0 THEN RAISE EXCEPTION 'não há link para pausar: já estão pausados pela equipe'; END IF;
    INSERT INTO public.notifications (user_id, title, message, type)
    VALUES (_affiliate_user_id, 'Links de afiliado pausados', format('A equipe pausou %s de afiliado. Motivo: %s', CASE WHEN _n = 1 THEN 'um link' ELSE _n || ' links' END, _r), 'affiliate');
    INSERT INTO public.notifications (user_id, title, message, type)
    SELECT o, 'Link de afiliado pausado', 'A equipe pausou um link de afiliado de um dos seus produtos.', 'affiliate'
      FROM unnest(_owners) o;
    PERFORM app_private.admin_audit(_admin, 'affiliate_hold', 'affiliate', _affiliate_user_id::text,
      jsonb_build_object('reason', _r, 'links', _n, 'link_id', _link_id));
  ELSE
    SELECT admin_hold_reason INTO _prev FROM public.affiliate_links
     WHERE affiliate_user_id = _affiliate_user_id AND (_link_id IS NULL OR id = _link_id) AND admin_hold_at IS NOT NULL
     ORDER BY admin_hold_at DESC LIMIT 1;
    WITH u AS (
      UPDATE public.affiliate_links SET admin_hold_reason = NULL, admin_hold_at = NULL
       WHERE affiliate_user_id = _affiliate_user_id AND (_link_id IS NULL OR id = _link_id) AND admin_hold_at IS NOT NULL
      RETURNING owner_user_id)
    SELECT count(*), array_agg(DISTINCT owner_user_id) INTO _n, _owners FROM u;
    IF _n = 0 THEN RAISE EXCEPTION 'não há link pausado pela equipe'; END IF;
    INSERT INTO public.notifications (user_id, title, message, type)
    VALUES (_affiliate_user_id, 'Links de afiliado liberados', format('A equipe liberou %s. O dono do produto decide quando reativar.', CASE WHEN _n = 1 THEN 'um link' ELSE _n || ' links' END), 'affiliate');
    INSERT INTO public.notifications (user_id, title, message, type)
    SELECT o, 'Link de afiliado liberado', 'A equipe liberou um link de afiliado de um dos seus produtos. Reative quando quiser.', 'affiliate'
      FROM unnest(_owners) o;
    PERFORM app_private.admin_audit(_admin, 'affiliate_release', 'affiliate', _affiliate_user_id::text,
      jsonb_build_object('reason', _r, 'previous_reason', _prev, 'links', _n, 'link_id', _link_id));
  END IF;
  RETURN jsonb_build_object('affiliate_user_id', _affiliate_user_id, 'held', _hold, 'links', _n);
END
$function$;
REVOKE ALL ON FUNCTION app_private.admin_set_affiliate_hold(uuid, uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_set_affiliate_hold(uuid, uuid, boolean, text) TO authenticated, service_role;
