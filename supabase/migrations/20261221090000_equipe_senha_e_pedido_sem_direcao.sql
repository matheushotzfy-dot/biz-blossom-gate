-- Equipe: senha recente ao configurar e pedido de adquirente sem direção recusado (revisão do admin, 2026-12-21;
-- relatório admin-07, bug 10, e pedido do coordenador).
-- Como era:
--   * admin_configure_staff (permissões, pisos de taxa e comissão de uma conta da equipe) só conferia o papel de
--     admin: uma sessão de admin aberta dava todas as permissões a um funcionário sem digitar a senha.
--   * admin_decide_staff_action, ao aprovar um pedido `acquirer_toggle`, usava COALESCE(active, false): pedido antigo
--     sem a direção DESLIGAVA a adquirente.
-- Agora:
--   * admin_configure_staff pede senha recente (mesma assinatura; a tela StaffSheet já pede a senha antes de salvar).
--     configure_staff_service (chave de serviço, usada pela edge admin-create-staff) não muda.
--   * aprovar pedido de ligar/desligar adquirente sem `payload.active` (true/false) é recusado com
--     "este pedido não diz se é para ligar ou desligar; recuse e peça de novo". Recusar o pedido continua livre.

CREATE OR REPLACE FUNCTION public.admin_configure_staff(_user_id uuid, _permissions text[], _percentage numeric, _fixed numeric, _withdrawal numeric, _commission numeric)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public', 'app_private'
AS $function$ BEGIN PERFORM app_private.assert_recent_auth(); PERFORM app_private.configure_staff_authenticated(_user_id,_permissions,_percentage,_fixed,_withdrawal,_commission); END $function$;

CREATE OR REPLACE FUNCTION app_private.staff_toggle_direction(_payload jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $function$
BEGIN
  IF _payload IS NULL OR jsonb_typeof(_payload->'active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'este pedido não diz se é para ligar ou desligar; recuse e peça de novo';
  END IF;
  RETURN (_payload->>'active')::boolean;
END $function$;

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;
SELECT pg_temp.patch_once('app_private.admin_decide_staff_action(uuid,boolean,text)'::regprocedure,
  $o$COALESCE((_r.payload->>'active')::boolean, false)$o$,
  $n$app_private.staff_toggle_direction(_r.payload)$n$,
  'staff_toggle_direction');
