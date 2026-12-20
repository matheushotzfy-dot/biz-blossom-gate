-- Avisos ao seller sobre o produto: excluir sempre avisa "Produto removido" e o aviso "pela equipe" só sai quando
-- foi a equipe (revisão do admin, 2026-12-24; rodada 5, item 7; relatório admin-10, bugs 9 e 10).
-- Substitui inteiras admin_delete_product (20261125170000) e notify_product_status_change (20261128090000).
-- Como era:
--   * bug 9: admin_delete_product só avisava quando o produto já estava inativo; rascunho excluído sumia sem aviso,
--     e produto ativo ou em revisão excluído recebia "Produto desativado" (do gatilho), não "Produto removido".
--   * bug 10: o gatilho não olhava quem mudou: o seller que pausava o próprio produto recebia "foi desativado pela
--     equipe", e pedir revisão dava "entrou em revisão pela equipe"; o seller que apagava o próprio produto ativo
--     também recebia "desativado pela equipe".
-- Agora:
--   * admin_delete_product insere sempre "Produto removido" com o motivo (o diálogo já diz que o seller vê o motivo).
--   * o gatilho ignora a mudança que apaga ou restaura (deleted_at mudou: as funções avisam) e a mudança feita pelo
--     próprio seller (auth.uid() = dono). Mudança da equipe, da chave de serviço ou do sistema continua avisando.

CREATE OR REPLACE FUNCTION public.notify_product_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _title text;
  _message text;
  _reason text;
BEGIN
  IF TG_OP <> 'UPDATE' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;
  -- Rascunho é do seller: ele mesmo envia para revisão, sem aviso.
  IF NEW.status = 'draft' OR OLD.status = 'draft' THEN
    RETURN NEW;
  END IF;
  -- Apagar e restaurar avisam nas próprias funções (admin_delete_product / admin_restore_product); o seller que
  -- apaga o próprio produto não precisa de aviso.
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RETURN NEW;
  END IF;
  -- O próprio seller pausou, reativou ou pediu revisão: não é "pela equipe".
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.user_id THEN
    RETURN NEW;
  END IF;

  _reason := NULLIF(trim(COALESCE(NEW.rejection_reason, '')), '');

  IF NEW.status = 'pending_review' THEN
    _title := 'Produto em revisão';
    _message := format('O produto "%s" entrou em revisão pela equipe e saiu do ar até a análise terminar.%s',
      NEW.name, CASE WHEN _reason IS NOT NULL THEN ' Motivo: ' || _reason ELSE '' END);
  ELSIF NEW.status = 'inactive' THEN
    _title := 'Produto desativado';
    _message := format('O produto "%s" foi desativado pela equipe.%s',
      NEW.name, CASE WHEN _reason IS NOT NULL THEN ' Motivo: ' || _reason ELSE '' END);
  ELSIF NEW.status = 'active' AND OLD.status = 'pending_review' THEN
    _title := 'Produto aprovado';
    _message := format('O produto "%s" foi aprovado e o checkout já pode receber vendas.', NEW.name);
  ELSIF NEW.status = 'active' AND OLD.status = 'inactive' THEN
    _title := 'Produto reativado';
    _message := format('O produto "%s" voltou a ficar ativo.', NEW.name);
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (NEW.user_id, _title, _message, 'product');
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.admin_delete_product(_id uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _p public.products%ROWTYPE;
  _r text := left(regexp_replace(btrim(COALESCE(_reason, '')), '[<>]', '', 'g'), 1000);
BEGIN
  IF length(_r) < 5 THEN RAISE EXCEPTION 'explique o motivo (mínimo 5 caracteres)'; END IF;
  SELECT * INTO _p FROM public.products WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'produto não encontrado'; END IF;
  IF _p.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'o produto já está apagado'; END IF;
  -- mesmo efeito da exclusão feita pelo seller: some da vitrine e do checkout, o histórico de vendas fica
  UPDATE public.products SET deleted_at = now(), status = 'inactive', rejection_reason = _r WHERE id = _id;
  -- o aviso sai sempre daqui (de rascunho, em revisão, ativo ou inativo); o gatilho de situação ignora a exclusão
  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (_p.user_id, 'Produto removido', format('O seu produto "%s" foi removido pela equipe. Motivo: %s', _p.name, _r), 'product');
  PERFORM app_private.admin_audit(_admin, 'product_deleted', 'product', _id::text, jsonb_build_object('from', _p.status, 'reason', _r, 'seller', _p.user_id));
  RETURN jsonb_build_object('id', _id, 'deleted', true);
END $function$;
