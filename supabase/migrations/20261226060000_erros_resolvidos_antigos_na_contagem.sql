-- Erros do site: o resumo diz quantos resolvidos a opção "há mais de 30 dias" apagaria (revisão 13 do admin, bug 7;
-- rodada 7 do banco, 2026-12-26).
-- Como era: get_admin_error_logs_page (20261125250000:~198) devolvia em `program` só `resolved`; o diálogo "Apagar
-- resolvidos" abria na opção "sem ocorrência há mais de 30 dias" sem saber se havia algum, e a pessoa só descobria
-- "nenhum registro para apagar" depois do motivo e da senha.
-- Agora: `program.resolved_old` = resolvidos com a última ocorrência há mais de 30 dias, o MESMO critério de
-- admin_delete_error_logs('resolved_old'). Nada mais muda.
-- Remendo por trecho: se o texto em produção for outro, para com "trecho não encontrado".

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once('app_private.get_admin_error_logs_page(text,text,text,integer,integer)'::regprocedure,
  $o$'resolved', count(*) FILTER (WHERE resolved),
        'total', count(*),$o$,
  $n$'resolved', count(*) FILTER (WHERE resolved),
        'resolved_old', count(*) FILTER (WHERE resolved AND last_seen_at < now() - interval '30 days'),
        'total', count(*),$n$,
  $m$'resolved_old'$m$);
