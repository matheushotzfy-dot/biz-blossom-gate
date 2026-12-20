-- Avisos aos sellers: a contagem do público "Cadastro pendente" bate com quem recebe, e a trava de repetição de um aviso
-- para vários só olha avisos mandados para vários (revisão 13 do admin, bugs 3 e 6; rodada 7 do banco, 2026-12-26).
-- Como era:
--   * bug 3: a 20261220100000 já fez `notification_recipients('pending')` entregar para `pending` e `pending_review`,
--     mas get_admin_notification_audiences (20261125260000:63-65) ainda contava só `pending`: o número mostrado antes de
--     enviar era menor que o de quem recebia.
--   * bug 6: admin_send_notification (20261128110000:198-203) barrava por 5 minutos o mesmo título e mensagem do mesmo
--     admin para público de vários olhando QUALQUER lote, inclusive o teste mandado para um seller só: testar com um
--     seller e depois mandar para todos dava "este aviso já foi enviado há poucos minutos" (depois da senha).
-- Agora:
--   * `pending` da contagem = `account_status IN ('pending', 'pending_review')`, a mesma regra do envio.
--   * para vários, a trava só considera lotes cujo envio foi para vários (auditoria `notification_send` com
--     `audience` <> 'one'). Para um seller só nada muda (continua barrando o mesmo aviso ao mesmo seller, venha de
--     um lote de um ou de vários).
-- A limpeza que preserva lotes (bug 2) já está em produção desde a 20261220100000; não muda aqui.
-- Remendos por trecho: se o texto em produção for outro, para com "trecho não encontrado".

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once('app_private.get_admin_notification_audiences()'::regprocedure,
  $o$'pending',  count(*) FILTER (WHERE p.account_status = 'pending'))$o$,
  $n$'pending',  count(*) FILTER (WHERE p.account_status IN ('pending', 'pending_review')))$n$,
  $m$p.account_status IN ('pending', 'pending_review')$m$);

SELECT pg_temp.patch_once('app_private.admin_send_notification(text,uuid,text,text,text,text)'::regprocedure,
  $o$AND (v_aud <> 'one' OR n.user_id = _user_id)) THEN$o$,
  $n$AND CASE WHEN v_aud = 'one' THEN n.user_id = _user_id
                         -- para vários: só conta lote que também foi para vários (o teste com um seller não trava)
                         ELSE EXISTS (SELECT 1 FROM public.audit_logs l
                                       WHERE l.action = 'notification_send' AND l.entity_type = 'notification'
                                         AND l.entity_id = n.batch_id::text AND COALESCE(l.details->>'audience', '') <> 'one') END) THEN$n$,
  $m$o teste com um seller não trava$m$);
