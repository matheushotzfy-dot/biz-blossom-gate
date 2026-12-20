-- Retenção (reserva) e cripto: quem mudou a regra global, total de regras próprias e motivo de até 1.000 caracteres
-- (revisão do admin, 2026-12-22; relatório admin-12, bugs 14, 16 e 21).
-- Como era:
--   * get_admin_reserve (20261204090000) devolvia a regra global sem quem a mudou (a linha nasce com updated_at, então
--     a tela dizia "Alterada há…" para uma regra que nunca foi alterada) e cortava a lista de regras próprias em 100
--     sem mandar o total ("N sellers têm regra própria" contava a lista).
--   * admin_set_crypto_terms e admin_set_crypto_withdraw (20261214150000) cortavam o motivo em 500 caracteres em
--     silêncio; o campo aceita 1.000 e as outras funções guardam 1.000.
-- Agora:
--   * get_admin_reserve: `global` ganha `updated_by` (id) e `updated_by_name` (nulo quando ninguém mudou: a regra
--     nunca foi alterada) e o retorno ganha `sellers_total` (todas as regras próprias manuais, além das 100 da lista).
--   * as duas funções do cripto guardam até 1.000 caracteres de motivo. Assinaturas iguais.

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

SELECT pg_temp.patch_once('app_private.get_admin_reserve(uuid)'::regprocedure,
  $o$'global', app_private.reserve_json(_g) || jsonb_build_object('updated_at', _g.updated_at),$o$,
  $n$'global', app_private.reserve_json(_g) || jsonb_build_object('updated_at', _g.updated_at, 'updated_by', _g.updated_by,
      'updated_by_name', (SELECT COALESCE(NULLIF(btrim(p.full_name), ''), p.email) FROM public.profiles p WHERE p.user_id = _g.updated_by)),
    'sellers_total', (SELECT count(*) FROM public.reserve_settings r WHERE r.user_id IS NOT NULL AND r.origin = 'manual'),$n$,
  'sellers_total');

SELECT pg_temp.patch_once('app_private.admin_set_crypto_terms(jsonb,text)'::regprocedure,
  $o$_r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 500);$o$,
  $n$_r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);$n$,
  $m$'[<>]', '', 'g'), 1000);$m$);
SELECT pg_temp.patch_once('app_private.admin_set_crypto_withdraw(uuid,boolean,text)'::regprocedure,
  $o$_r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 500);$o$,
  $n$_r text := left(regexp_replace(COALESCE(btrim(_reason), ''), '[<>]', '', 'g'), 1000);$n$,
  $m$'[<>]', '', 'g'), 1000);$m$);
