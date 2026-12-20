-- Curadoria de produto sem atalho (revisão do admin, 2026-12-20; relatório admin-10, bugs 1 e 2).
-- Como era: o gatilho guard_product_self_update deixava o seller ir para `inactive` a partir de QUALQUER situação
-- e voltar de `inactive` para `active` sempre que não houvesse motivo da equipe. Então rascunho -> inativo -> ativo
-- (ou em revisão -> inativo -> ativo) punha no ar um produto que a equipe nunca aprovou, com duas escritas diretas.
-- Agora:
--   * products.approved_at guarda a primeira vez que o produto foi ao ar (só o admin ou a chave de serviço chegam a
--     `active` a partir de rascunho/revisão, então essa data marca a aprovação). O seller não mexe nela.
--   * O seller só pausa (active -> inactive) produto que está no ar, ou apaga (deleted_at + inactive juntos).
--   * O seller só reativa (inactive -> active) produto que já foi aprovado alguma vez e que a equipe não desativou.
--   * Mandar para revisão continua livre (qualquer situação -> pending_review).
-- Preenchimento inicial de approved_at: produto no ar hoje, e produto que já esteve `active` segundo o histórico
-- (activity_logs gravado por log_product_changes). Produto inativo sem nenhum registro de ter ido ao ar fica sem a
-- data e precisa passar pela revisão para voltar.
-- admin_restore_product continua devolvendo o produto como inativo; o aviso ao seller muda conforme o produto já
-- tenha sido aprovado ("reative quando quiser") ou não ("envie para revisão").

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS approved_at timestamptz;
COMMENT ON COLUMN public.products.approved_at IS 'Primeira vez que o produto foi ao ar (aprovação da equipe). Só o servidor grava.';

UPDATE public.products p
   SET approved_at = COALESCE(p.updated_at, p.created_at, now())
 WHERE p.approved_at IS NULL
   AND p.status = 'active';

UPDATE public.products p
   SET approved_at = COALESCE((SELECT min(a.created_at) FROM public.activity_logs a
                                WHERE a.entity_type = 'product' AND a.entity_id = p.id::text
                                  AND a.new_data ->> 'status' = 'active'), p.created_at)
 WHERE p.approved_at IS NULL
   AND p.status <> 'active'
   AND EXISTS (SELECT 1 FROM public.activity_logs a
                WHERE a.entity_type = 'product' AND a.entity_id = p.id::text
                  AND a.new_data ->> 'status' = 'active');

CREATE OR REPLACE FUNCTION public.guard_product_self_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _caller uuid := auth.uid();
BEGIN
  -- chave de serviço, jobs internos e admin passam; a primeira ida ao ar fica registrada
  IF _caller IS NULL OR public.has_role(_caller, 'admin'::app_role) THEN
    IF NEW.status = 'active' AND NEW.approved_at IS NULL THEN
      NEW.approved_at := now();
    END IF;
    RETURN NEW;
  END IF;

  -- Colunas da equipe ficam como estavam
  NEW.classification := OLD.classification;
  NEW.rejection_reason := OLD.rejection_reason;
  NEW.approved_at := OLD.approved_at;

  -- Produto apagado: o seller não desfaz o apagar nem muda a situação
  IF OLD.deleted_at IS NOT NULL THEN
    NEW.deleted_at := OLD.deleted_at;
    NEW.status := OLD.status;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'pending_review' THEN
      RETURN NEW;
    END IF;
    IF NEW.status = 'inactive' AND (OLD.status = 'active' OR NEW.deleted_at IS NOT NULL) THEN
      RETURN NEW;
    END IF;
    IF NEW.status = 'active' AND OLD.status = 'inactive' THEN
      IF OLD.rejection_reason IS NOT NULL THEN
        RAISE EXCEPTION 'A equipe desativou este produto. Envie para revisão para ele voltar ao ar.'
          USING ERRCODE = 'insufficient_privilege', HINT = 'product_status_restricted';
      END IF;
      IF OLD.approved_at IS NULL THEN
        RAISE EXCEPTION 'Este produto ainda não foi aprovado pela equipe. Envie para revisão para ele ir ao ar.'
          USING ERRCODE = 'insufficient_privilege', HINT = 'product_status_restricted';
      END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Alteração de status não permitida'
      USING ERRCODE = 'insufficient_privilege', HINT = 'product_status_restricted';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.admin_restore_product(_id uuid, _reason text)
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
  IF _p.deleted_at IS NULL THEN RAISE EXCEPTION 'o produto não está apagado'; END IF;
  -- volta inativo. Se já foi aprovado, o seller reativa quando quiser; se nunca foi, precisa passar pela revisão
  -- (o gatilho guard_product_self_update confere approved_at).
  UPDATE public.products SET deleted_at = NULL, status = 'inactive', rejection_reason = NULL WHERE id = _id;
  INSERT INTO public.notifications (user_id, title, message, type)
  VALUES (_p.user_id, 'Produto restaurado',
          CASE WHEN _p.approved_at IS NOT NULL
               THEN format('O seu produto "%s" foi restaurado e está inativo. Reative quando quiser.', _p.name)
               ELSE format('O seu produto "%s" foi restaurado e está inativo. Envie para revisão para ele ir ao ar.', _p.name) END,
          'product');
  PERFORM app_private.admin_audit(_admin, 'product_restored', 'product', _id::text,
    jsonb_build_object('reason', _r, 'seller', _p.user_id, 'approved_before', _p.approved_at IS NOT NULL));
  RETURN jsonb_build_object('id', _id, 'deleted', false, 'approved_before', _p.approved_at IS NOT NULL);
END $function$;
