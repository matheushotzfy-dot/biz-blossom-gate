-- Centro de comando e Análises: KYC pendente igual à fila de Verificações, chamados de suporte pelo estágio da tela de
-- Suporte e documento mascarado nos bloqueios recentes (revisão do admin, 2026-12-24; rodada 5, itens 1 e 2).
-- Como era:
--   * get_admin_overview_metrics (20261006141039) e get_admin_analytics_detail (20261006142450) contavam como
--     "KYC pendente" quem estava em `pending` (cadastro sem documentos enviados) ou `pending_review`; a fila de
--     Verificações só mostra `pending_review`, então os números não batiam.
--   * get_admin_command_center (20261126020000) contava chamados com `status <> 'closed'`: um chamado `resolved`
--     contava como aberto, embora a tela de Suporte o mostre como encerrado (app_private.ticket_stage = 'done').
--   * a lista `fraud` do centro de comando devolvia `matched_value` inteiro: quando o bloqueio foi por CPF/CNPJ, o
--     documento do comprador ia sem máscara para a tela (o mesmo vazamento corrigido na trilha na 20261220130000).
-- Agora:
--   * `kyc_pending` (nas duas funções) conta só `account_status = 'pending_review'`.
--   * `support` conta os chamados cujo estágio não é 'done' (o que a fila "Chamados não encerrados" diz) e o retorno
--     ganha `support_waiting` (estágio 'waiting': esperando a equipe, o mesmo número de `program.waiting` do Suporte).
--   * `fraud[].matched_value` vem como `***` + 4 últimos dígitos quando `matched_type` é cpf, cnpj ou document.
-- Assinaturas e demais campos iguais. Se o texto em produção for outro, a migration para com "trecho não encontrado".

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once('app_private.get_admin_overview_metrics(date,date)'::regprocedure,
  $o$p.account_status IN ('pending','pending_review') AND NOT EXISTS$o$,
  $n$p.account_status = 'pending_review' AND NOT EXISTS$n$,
  $m$p.account_status = 'pending_review' AND NOT EXISTS$m$);

SELECT pg_temp.patch_once('app_private.get_admin_analytics_detail(date,date,integer,text,boolean,text)'::regprocedure,
  $o$'kyc_pending',(SELECT count(*) FROM sellers WHERE account_status IN ('pending','pending_review'))$o$,
  $n$'kyc_pending',(SELECT count(*) FROM sellers WHERE account_status = 'pending_review')$n$,
  $m$'kyc_pending',(SELECT count(*) FROM sellers WHERE account_status = 'pending_review')$m$);

SELECT pg_temp.patch_once('app_private.get_admin_command_center(timestamptz,timestamptz)'::regprocedure,
  $o$'support',(SELECT count(*) FROM public.support_tickets WHERE status<>'closed'),$o$,
  $n$'support',(SELECT count(*) FROM public.support_tickets WHERE app_private.ticket_stage(status, replied_at, last_message_at) <> 'done'),
 'support_waiting',(SELECT count(*) FROM public.support_tickets WHERE app_private.ticket_stage(status, replied_at, last_message_at) = 'waiting'),$n$,
  $m$'support_waiting'$m$);

SELECT pg_temp.patch_once('app_private.get_admin_command_center(timestamptz,timestamptz)'::regprocedure,
  $o$SELECT id,block_type,block_reason,matched_value,created_at FROM public.fraud_logs$o$,
  $n$SELECT id,block_type,block_reason,CASE WHEN matched_type IN ('cpf','cnpj','document') AND matched_value IS NOT NULL THEN '***'||right(regexp_replace(matched_value,'\D','','g'),4) ELSE matched_value END AS matched_value,created_at FROM public.fraud_logs$n$,
  $m$matched_type IN ('cpf','cnpj','document') AND matched_value IS NOT NULL$m$);
