-- Auditoria do admin: ações de dinheiro contam como sensíveis, a busca aceita uma lista de códigos de ação e a exportação
-- só é auditada depois de passar no limite (revisão 13 do admin, bugs 4, 13 e 16; rodada 7 do banco, 2026-12-26).
-- Como era:
--   * bug 4: app_private.audit_is_sensitive (20261125320000:95-96) não tinha reserva (reserve_set/clear), disputa
--     (dispute_open/resolve), políticas de taxa de reembolso e de disputa, saque em cripto (crypto_withdraw_*,
--     crypto_terms_set, crypto_hash_fix), auto_withdraw_disable, subscription_cancel e as ações de dinheiro criadas nas
--     rodadas 1 a 6 (withdrawal_reject, withdrawal_proof, commission_*, custom_fees_set, financial_permission_set,
--     seller_acquirer_set, seller_payment_method_set, refund_confirmed/reverted, unban_seller). O número "Ações
--     sensíveis", a etiqueta e o filtro deixavam essas de fora.
--   * bug 16: get_admin_audit_page (:443) só comparava o termo com o código da ação; a tela traduz o termo em português
--     para o código só quando casa UMA ação.
--   * bug 13: a exportação (_export, página 1) gravava `audit_export` com o total antes de a tela descobrir que o recorte
--     passava do limite de 20.000 registros: ficava na auditoria uma exportação que não existiu.
-- Agora:
--   * audit_is_sensitive inclui essas ações (mesma assinatura; vale também para o resumo `sensitive_week`).
--   * get_admin_audit_page ganha `_actions text[]` (último, opcional): códigos de ação (até 60, `[a-z0-9_.]`); código
--     que termina em `_` vale como começo (ex.: `kill_switch_`). Com `_search` e `_actions` juntos, entra o que casar
--     qualquer um dos dois; só `_actions`, filtra por eles. A função de 10 parâmetros é apagada e recriada com 11
--     (a chamada de hoje continua valendo; `types.ts` precisa ser regenerado para ver o parâmetro).
--   * exportação com mais de 20.000 registros é recusada na página 1 ("Este recorte tem N registros e o limite por
--     arquivo é 20.000…", hint `export_too_big`) e nada é gravado na auditoria; dentro do limite, a página 1 grava
--     `audit_export` como antes (agora com `actions` nos detalhes). Exportação cancelada no meio continua registrada:
--     a primeira página já saiu do servidor.
-- O corpo novo de get_admin_audit_page é o de produção com três trechos trocados (para com "trecho não encontrado" se
-- o texto em produção for outro).

CREATE OR REPLACE FUNCTION app_private.audit_is_sensitive(_action text, _entity text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(_entity IN ('fees', 'custom_user_fees', 'pix_keys', 'bank_accounts'), false)
      OR COALESCE(_action ~* '^(impersonate|reveal|pii_reveal|kill_switch|data_export|audit_export|balance_adjustment|freeze|unfreeze|ban_|unban_seller|block_user|approve_user|approve_kyc|reject_kyc|reject_withdrawal|approve_withdrawal|upload_withdrawal_proof|withdrawal_reject|withdrawal_proof|transaction_refund|refund_|update_custom_fees|custom_fees_reset|custom_fees_set|platform_fee_update|platform_settings|set_max_ticket|max_ticket_set|update_retention|reserve_set|reserve_clear|card_release|update_seller_auto_withdraw|auto_withdraw_disable|auto_withdrawal_disabled|update_seller_payment_methods|seller_payment_method_set|delete_pix_key|dispute_open|dispute_resolve|dispute_fee_policy_set|crypto_withdraw_|crypto_terms_set|crypto_hash_fix|subscription_cancel|commission_|financial_permission_set|create_staff|create_partner|reset_staff_password|update_staff|configure_staff|update_manager|manager_default|seller_manager|email_verif|update_require_email|manual_approval|set_seller_acquirer|seller_acquirer_set|update_acquirer|release_login_lockout|update_(profiles|withdrawals|transactions)$)', false);
$function$;

DO $mig$
DECLARE
  d text;
  o text; n text;
BEGIN
  IF to_regprocedure('app_private.get_admin_audit_page(text,integer,uuid,text,text,boolean,integer,integer,boolean,timestamptz,text[])') IS NOT NULL THEN
    RETURN;  -- já aplicada
  END IF;
  d := pg_get_functiondef('app_private.get_admin_audit_page(text,integer,uuid,text,text,boolean,integer,integer,boolean,timestamptz)'::regprocedure);

  -- 1. parâmetro novo
  o := $o$_until timestamp with time zone DEFAULT NULL::timestamp with time zone)$o$;
  IF position(o in d) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em get_admin_audit_page (assinatura)'; END IF;
  d := replace(d, o, $n$_until timestamp with time zone DEFAULT NULL::timestamp with time zone, _actions text[] DEFAULT NULL::text[])$n$);

  o := $o$  _res jsonb;$o$;
  IF position(o in d) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em get_admin_audit_page (declare)'; END IF;
  d := replace(d, o, $n$  _res jsonb;
  _acts text[];$n$);

  o := $o$  IF _export THEN PERFORM app_private.assert_recent_auth(); END IF;$o$;
  IF position(o in d) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em get_admin_audit_page (início)'; END IF;
  d := replace(d, o, $n$  IF _export THEN PERFORM app_private.assert_recent_auth(); END IF;
  -- lista de códigos de ação (a tela traduz o termo em português para os códigos cujo rótulo casa)
  IF _actions IS NOT NULL THEN
    SELECT array_agg(DISTINCT lower(btrim(a))) INTO _acts FROM unnest(_actions) a WHERE btrim(COALESCE(a, '')) <> '';
    IF cardinality(_acts) > 60 THEN RAISE EXCEPTION 'Lista de ações muito longa.'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(_acts) a WHERE a !~ '^[a-z0-9_.]{1,80}$') THEN RAISE EXCEPTION 'Código de ação inválido.'; END IF;
  END IF;$n$);

  -- 2. busca: termo OU lista de códigos
  o := $o$AND (_pat IS NULL OR b.action ILIKE _pat$o$;
  IF position(o in d) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em get_admin_audit_page (busca)'; END IF;
  d := replace(d, o, $n$AND ((_pat IS NULL AND _acts IS NULL)
            OR b.action = ANY(_acts) OR EXISTS (SELECT 1 FROM unnest(_acts) a WHERE right(a, 1) = '_' AND starts_with(b.action, a))
            OR b.action ILIKE _pat$n$);

  -- 3. exportação: limite antes da auditoria
  o := $o$  ELSIF _pg = 1 THEN
    PERFORM app_private.admin_audit(_uid, 'audit_export'$o$;
  IF position(o in d) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em get_admin_audit_page (exportação)'; END IF;
  d := replace(d, o, $n$  ELSIF _pg = 1 THEN
    IF (_res ->> 'total')::integer > 20000 THEN
      RAISE EXCEPTION 'Este recorte tem % registros e o limite por arquivo é 20.000. Escolha um período menor ou filtre por origem.',
        regexp_replace((_res ->> 'total'), '(\d)(?=(\d{3})+$)', '\1.', 'g')
        USING ERRCODE = '22023', HINT = 'export_too_big', DETAIL = (_res ->> 'total');
    END IF;
    PERFORM app_private.admin_audit(_uid, 'audit_export'$n$);

  o := $o$'search', _q, 'only_sensitive'$o$;
  IF position(o in d) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em get_admin_audit_page (detalhes)'; END IF;
  d := replace(d, o, $n$'search', _q, 'actions', _acts, 'only_sensitive'$n$);

  DROP FUNCTION app_private.get_admin_audit_page(text, integer, uuid, text, text, boolean, integer, integer, boolean, timestamp with time zone);
  EXECUTE d;
END
$mig$;

REVOKE ALL ON FUNCTION app_private.get_admin_audit_page(text, integer, uuid, text, text, boolean, integer, integer, boolean, timestamp with time zone, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_admin_audit_page(text, integer, uuid, text, text, boolean, integer, integer, boolean, timestamp with time zone, text[]) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.get_admin_audit_page(text, integer, uuid, text, text, boolean, integer, integer, boolean, timestamp with time zone);
CREATE OR REPLACE FUNCTION public.get_admin_audit_page(_source text DEFAULT 'all'::text, _days integer DEFAULT NULL::integer, _actor uuid DEFAULT NULL::uuid, _entity text DEFAULT NULL::text, _search text DEFAULT NULL::text, _only_sensitive boolean DEFAULT false, _page integer DEFAULT 1, _page_size integer DEFAULT 25, _export boolean DEFAULT false, _until timestamp with time zone DEFAULT NULL::timestamp with time zone, _actions text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_admin_audit_page(_source, _days, _actor, _entity, _search, _only_sensitive, _page, _page_size, _export, _until, _actions) $function$;
REVOKE ALL ON FUNCTION public.get_admin_audit_page(text, integer, uuid, text, text, boolean, integer, integer, boolean, timestamp with time zone, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_audit_page(text, integer, uuid, text, text, boolean, integer, integer, boolean, timestamp with time zone, text[]) TO authenticated, service_role;
