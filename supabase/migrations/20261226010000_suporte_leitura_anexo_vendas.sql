-- Suporte do admin: quem só lê não marca como lido, resposta só com anexo e números de venda só para quem pode ver vendas
-- (revisão 14 do admin, bugs 7, 8 e 17; rodada 7 do banco, 2026-12-26).
-- Como era:
--   * admin_mark_ticket_read (20261125270000:397-409) só pedia `view_support`: um funcionário que só lê abria a conversa
--     e o chamado saía de "Não lidos" para quem responde.
--   * admin_reply_ticket (:320-326) aceitava resposta só com anexo (grava "(anexo)" no corpo), mas a trava de clique duplo
--     comparava só o corpo: a segunda resposta só com anexo em menos de 10 s era recusada como repetida, mesmo com
--     outros arquivos. E o aviso "Resposta do suporte" (notify_support_ticket_reply) só saía quando o texto copiado em
--     support_tickets.admin_reply mudava: duas respostas seguidas só com anexo (ou com o mesmo texto) davam um aviso só.
--   * get_admin_support_ticket (:262-280) devolvia vendas pagas, total vendido e última venda do seller a qualquer
--     pessoa da equipe com `view_support`, mesmo sem `view_transactions`.
-- Agora:
--   * admin_mark_ticket_read só marca quando a pessoa pode responder; quem só lê recebe {ok: true, marked: false} e
--     nada muda (sem erro, para a tela de hoje não quebrar).
--   * a trava de clique duplo compara o corpo E os anexos (nome, tamanho e tipo; o caminho muda a cada envio): a mesma
--     resposta com os mesmos arquivos em 10 s continua recusada; com outros arquivos, passa.
--   * o aviso ao seller sai a cada resposta da equipe (também quando `replied_at` muda), não só quando o texto muda.
--   * a ficha do chamado manda `user.sales_visible`; sem `view_transactions` (o admin sempre tem), `user.sales`,
--     `user.gross` e `user.last_sale` vêm nulos e o banco nem soma as vendas.
-- Não mudou: o nome de quem responde já não usa o e-mail desde a 20261220130000 (cai em "Suporte"); o corpo de resposta
-- só com anexo continua "(anexo)" (a coluna exige ao menos 1 caractere e a área do seller usa a mesma marca; a tela do
-- admin já mostra "Arquivo anexado").
-- Remendos por trecho: se o texto em produção for outro, para com "trecho não encontrado".

CREATE OR REPLACE FUNCTION pg_temp.patch_once(_fn regprocedure, _old text, _new text, _marker text) RETURNS void LANGUAGE plpgsql AS $p$
DECLARE _def text := pg_get_functiondef(_fn);
BEGIN
  IF position(_marker in _def) > 0 THEN RETURN; END IF;
  IF position(_old in _def) = 0 THEN RAISE EXCEPTION 'trecho não encontrado em %', _fn; END IF;
  EXECUTE replace(_def, _old, _new);
END $p$;

-- 1. Marcar como lido: só quem pode responder.
CREATE OR REPLACE FUNCTION app_private.admin_mark_ticket_read(_ticket_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := app_private.assert_support('view');
BEGIN
  -- "Não lidos" é um contador da equipe toda: quem só lê não zera para quem responde.
  IF NOT app_private.can_support(v_uid, 'reply') THEN
    RETURN jsonb_build_object('ok', true, 'marked', false);
  END IF;
  UPDATE public.support_tickets SET unread_by_staff = 0 WHERE id = _ticket_id AND unread_by_staff <> 0;
  UPDATE public.ticket_messages SET read_by_staff = true WHERE ticket_id = _ticket_id AND sender_type = 'customer' AND read_by_staff = false;
  RETURN jsonb_build_object('ok', true, 'marked', true);
END;
$function$;

-- 2. Resposta só com anexo: a trava de clique duplo olha também os arquivos.
SELECT pg_temp.patch_once('app_private.admin_reply_ticket(uuid,text,jsonb)'::regprocedure,
  $o$AND m.body = v_body AND m.created_at > now() - interval '10 seconds') THEN$o$,
  $n$AND m.body = v_body AND m.created_at > now() - interval '10 seconds'
                AND COALESCE((SELECT jsonb_agg(x - 'path') FROM jsonb_array_elements(m.attachments) x), '[]'::jsonb)
                  = COALESCE((SELECT jsonb_agg(x - 'path') FROM jsonb_array_elements(v_att) x), '[]'::jsonb)) THEN$n$,
  $m$jsonb_agg(x - 'path')$m$);

-- 3. Um aviso por resposta da equipe (replied_at muda a cada mensagem da equipe em sync_ticket_on_message).
SELECT pg_temp.patch_once('public.notify_support_ticket_reply()'::regprocedure,
  $o$AND (OLD.admin_reply IS NULL OR NEW.admin_reply IS DISTINCT FROM OLD.admin_reply) THEN$o$,
  $n$AND (OLD.admin_reply IS NULL OR NEW.admin_reply IS DISTINCT FROM OLD.admin_reply
          OR NEW.replied_at IS DISTINCT FROM OLD.replied_at) THEN$n$,
  $m$NEW.replied_at IS DISTINCT FROM OLD.replied_at$m$);

-- 4. Números de venda do seller só para quem tem view_transactions.
SELECT pg_temp.patch_once('app_private.get_admin_support_ticket(uuid)'::regprocedure,
  $o$  v_prev jsonb;
BEGIN$o$,
  $n$  v_prev jsonb;
  v_sales_ok boolean := app_private.has_staff_permission(v_uid, 'view_transactions');
BEGIN$n$,
  $m$v_sales_ok boolean := app_private.has_staff_permission(v_uid, 'view_transactions')$m$);

SELECT pg_temp.patch_once('app_private.get_admin_support_ticket(uuid)'::regprocedure,
  $o$INTO v_ctx FROM public.transactions tx WHERE tx.user_id = t.user_id AND COALESCE(tx.is_simulated, false) = false;$o$,
  $n$INTO v_ctx FROM public.transactions tx WHERE v_sales_ok AND tx.user_id = t.user_id AND COALESCE(tx.is_simulated, false) = false;$n$,
  $m$WHERE v_sales_ok AND tx.user_id = t.user_id$m$);

SELECT pg_temp.patch_once('app_private.get_admin_support_ticket(uuid)'::regprocedure,
  $o$'sales', COALESCE((v_ctx ->> 'sales')::int, 0), 'gross', COALESCE((v_ctx ->> 'gross')::numeric, 0), 'last_sale', v_ctx -> 'last_sale',$o$,
  $n$'sales_visible', v_sales_ok,
      'sales', CASE WHEN v_sales_ok THEN COALESCE((v_ctx ->> 'sales')::int, 0) END,
      'gross', CASE WHEN v_sales_ok THEN COALESCE((v_ctx ->> 'gross')::numeric, 0) END,
      'last_sale', CASE WHEN v_sales_ok THEN v_ctx -> 'last_sale' END,$n$,
  $m$'sales_visible', v_sales_ok$m$);
