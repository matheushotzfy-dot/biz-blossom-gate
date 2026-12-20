-- Pequenos vazamentos e travas que só o servidor fecha (revisão do admin, 2026-12-20).
--   1. Suporte (admin-14, bug 6): sem nome no perfil, admin_reply_ticket gravava o E-MAIL de quem respondeu como
--      sender_name, que o seller lê na conversa e no aviso. Agora cai em "Suporte".
--   2. Trilha anti-fraude (admin-08, bug 5): quando o bloqueio veio de CPF/CNPJ da blacklist, "O que barrou"
--      (matched_value) saía com o documento inteiro, embora a tela diga que o documento aparece mascarado. Agora sai
--      como '***' + 4 últimos dígitos, igual ao customer_document. A busca continua comparando o valor inteiro.
--   3. Cupom pausado pela equipe (admin-10, bug 5): o seller apagava o cupom retido e criava outro igual, contornando
--      a pausa. Agora o seller não apaga cupom com admin_hold_at (o admin e a chave de serviço continuam podendo).
--      Criar outro com o MESMO código já era barrado pelo índice único (usuário, código).
--   4. Afiliado pausado pela equipe (admin-11, bug 11): a pausa só marcava paused_by_owner quando o link estava
--      ligado; link que o afiliado já tinha desligado voltava a poder ser religado por ele depois da liberação.
--      Agora a pausa grava paused_by_owner = true em todos os links pausados (quem reativa é o produtor, como a tela diz).
--   5. Indicações (admin-11, bug 9): o aviso ao seller saía "R$ 50.00" (banco em en_US). Agora usa app_private.fmt_brl.

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

-- 1. nome de quem responde no suporte
SELECT pg_temp.patch_once(
  (SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND p.proname = 'admin_reply_ticket'),
  $o$COALESCE(NULLIF(btrim(p.full_name), ''), p.email, 'Suporte')$o$,
  $n$COALESCE(NULLIF(btrim(p.full_name), ''), 'Suporte') /* sem e-mail */$n$,
  '/* sem e-mail */');

-- 2. documento mascarado na trilha anti-fraude
SELECT pg_temp.patch_once(
  (SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND p.proname = 'get_admin_fraud_trail'),
  $o$SELECT f.id, f.created_at, f.block_type, f.block_reason, f.matched_type, f.matched_value, f.customer_email,$o$,
  $n$SELECT f.id, f.created_at, f.block_type, f.block_reason, f.matched_type,
           CASE WHEN f.matched_type IN ('cpf', 'cnpj', 'document') AND f.matched_value IS NOT NULL
                THEN '***' || right(regexp_replace(f.matched_value, '\D', '', 'g'), 4) ELSE f.matched_value END AS matched_value /* doc mascarado */,
           f.customer_email,$n$,
  '/* doc mascarado */');

-- 3. cupom retido não é apagado pelo seller
CREATE OR REPLACE FUNCTION app_private.guard_coupons_admin_hold_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN OLD; END IF;
  IF OLD.admin_hold_at IS NOT NULL THEN
    RAISE EXCEPTION 'A equipe pausou este cupom e ele só volta com a liberação do suporte.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION app_private.guard_coupons_admin_hold_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_coupons_admin_hold_delete ON public.coupons;
CREATE TRIGGER guard_coupons_admin_hold_delete BEFORE DELETE ON public.coupons
  FOR EACH ROW EXECUTE FUNCTION app_private.guard_coupons_admin_hold_delete();

-- 4. pausa da equipe marca o link como "só o produtor reativa"
SELECT pg_temp.patch_once(
  (SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND p.proname = 'admin_set_affiliate_hold'),
  $o$UPDATE public.affiliate_links SET is_active = false, admin_hold_reason = _r, admin_hold_at = now()$o$,
  $n$UPDATE public.affiliate_links SET is_active = false, paused_by_owner = true, admin_hold_reason = _r, admin_hold_at = now()$n$,
  'paused_by_owner = true, admin_hold_reason');

-- 5. valor em reais no aviso de indicação
SELECT pg_temp.patch_once(
  (SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND p.proname = 'admin_set_referral_status'),
  $o$Recompensa prevista: R$ %s.', r.referred_email, to_char(r.reward_amount, 'FM999G990D00'));$o$,
  $n$Recompensa prevista: %s.', r.referred_email, app_private.fmt_brl(r.reward_amount));$n$,
  'Recompensa prevista: %s.');
SELECT pg_temp.patch_once(
  (SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_private' AND p.proname = 'admin_set_referral_status'),
  $o$recompensa de R$ %s pela indicação de %s.', to_char(r.reward_amount, 'FM999G990D00'), r.referred_email);$o$,
  $n$recompensa de %s pela indicação de %s.', app_private.fmt_brl(r.reward_amount), r.referred_email);$n$,
  'recompensa de %s pela indicação');
