-- Verificações (KYC) do admin: decisão com situação esperada, fila e documentos (revisão do admin, 2026-12-22;
-- relatório admin-04, bugs 4, 6, 14 e 15, e pedido do coordenador).
-- Como era (20261126020000_kyc_documentos_analise.sql):
--   1. admin_reject_kyc(_user_id, _reason) reprovava em qualquer situação: ficha aberta havia tempo reprovava uma
--      conta que outra pessoa já tinha aprovado (saque e produto novo travam).
--   2. O resumo da fila não contava as bloqueadas: a pílula "Todas" (soma das quatro) não batia com a lista.
--   3. `documents_uploaded` contava qualquer arquivo da pasta ("3 de 3" faltando o verso numa conta CPF com
--      cnpj_card_*, ou "4 de 3").
--   4. A busca por documento comparava com os dígitos visíveis da MÁSCARA: CPF ou CNPJ colado inteiro nunca achava.
--   5. A política do storage aceitava selfie em PDF (`selfie_*.pdf`), que a tela recusa e a análise não abre.
--   6. A ficha do seller (Sellers, Info & KYC, `SellerKycDocs`) usava get_kyc_review, que devolve o documento inteiro
--      descriptografado, telefone e endereço, só para mostrar os arquivos.
-- Agora:
--   1. NOVA sobrecarga admin_reject_kyc(_user_id, _reason, _expected_status) (sem valores padrão, para não ficar
--      ambígua): com a situação mudada recusa "Esta conta não está mais esperando análise" (hint `not pending`), igual
--      a admin_approve_seller_decision. A de dois parâmetros segue igual.
--   2. summary ganha `blocked` e `all` (todas as contas de seller, inclusive as bloqueadas).
--   3. `documents_uploaded` conta só os tipos obrigatórios do tipo de conta (`documents_required` não muda).
--   4. Busca com 11 ou 14 dígitos compara pela impressão digital (document_number_fingerprint); com menos, continua
--      pelos dígitos visíveis da máscara.
--   5. Selfie só em JPG, PNG ou WebP no storage (frente, verso e cartão CNPJ continuam aceitando PDF).
--   6. NOVA get_seller_kyc_documents(_seller): só os documentos atuais, os obrigatórios, os últimos 10 envios e o
--      documento MASCARADO; mesmo acesso (admin ou equipe que analisa a carteira) e mesmo limite da ficha de análise,
--      auditoria `kyc_docs_open` com fields ['kyc_documents'].

-- 1. reprovar conferindo a situação
CREATE OR REPLACE FUNCTION app_private.admin_reject_kyc(_user_id uuid, _reason text, _expected_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _status text;
BEGIN
  PERFORM app_private.assert_admin();
  SELECT account_status INTO _status FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller not found'; END IF;
  IF NULLIF(btrim(COALESCE(_expected_status, '')), '') IS NOT NULL AND _status IS DISTINCT FROM btrim(_expected_status) THEN
    RAISE EXCEPTION 'Esta conta não está mais esperando análise' USING HINT = 'not pending';
  END IF;
  PERFORM app_private.admin_reject_kyc(_user_id, _reason);
END $function$;
REVOKE ALL ON FUNCTION app_private.admin_reject_kyc(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.admin_reject_kyc(uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_reject_kyc(_user_id uuid, _reason text, _expected_status text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.admin_reject_kyc(_user_id, _reason, _expected_status) $function$;
REVOKE ALL ON FUNCTION public.admin_reject_kyc(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_kyc(uuid, text, text) TO authenticated, service_role;

-- 2, 3 e 4. fila
CREATE OR REPLACE FUNCTION app_private.get_admin_kyc_queue(_status text DEFAULT 'pending_review'::text, _search text DEFAULT NULL::text, _page integer DEFAULT 1, _page_size integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'extensions'
AS $function$
DECLARE
  _admin uuid := app_private.assert_admin();
  _st text := COALESCE(NULLIF(_status, ''), 'pending_review');
  _q text := NULLIF(btrim(COALESCE(_search, '')), '');
  _size int := LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  _offset int := (GREATEST(COALESCE(_page, 1), 1) - 1) * LEAST(GREATEST(COALESCE(_page_size, 25), 1), 100);
  _items jsonb;
  _total int;
  _summary jsonb;
  _like text;
  _digits text;
  _fp text;
BEGIN
  IF _st NOT IN ('pending_review', 'pending', 'rejected', 'approved', 'all') THEN RAISE EXCEPTION 'invalid status'; END IF;
  IF _q IS NOT NULL AND char_length(_q) > 120 THEN _q := left(_q, 120); END IF;
  -- % e _ digitados são texto, não curinga.
  _like := '%' || replace(replace(replace(COALESCE(_q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  _digits := NULLIF(regexp_replace(COALESCE(_q, ''), '\D', '', 'g'), '');
  IF _digits IS NOT NULL AND char_length(_digits) < 3 THEN _digits := NULL; END IF;
  -- CPF ou CNPJ inteiro: compara pela impressão digital (mesma conta do gatilho que cifra o documento).
  IF _digits IS NOT NULL AND char_length(_digits) IN (11, 14) THEN
    _fp := encode(extensions.hmac(convert_to(_digits, 'UTF8'), app_private.get_key('field_v1'), 'sha256'), 'hex');
  END IF;

  WITH sellers AS (
    SELECT p.user_id, p.full_name, p.nickname, p.email, p.document_type, p.document_number_masked, p.account_status,
           p.created_at, p.updated_at, p.kyc_rejection_reason,
           s.submitted_at, s.status AS submission_status,
           (SELECT count(*) FROM public.kyc_submissions k WHERE k.user_id = p.user_id AND k.status <> 'superseded') AS attempts
      FROM public.profiles p
      LEFT JOIN LATERAL (
        SELECT k.submitted_at, k.status FROM public.kyc_submissions k
         WHERE k.user_id = p.user_id ORDER BY k.submitted_at DESC LIMIT 1
      ) s ON true
     WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role IN ('admin', 'employee', 'manager', 'partner'))
       AND (_st = 'all' OR p.account_status = _st)
       AND (_q IS NULL OR p.full_name ILIKE _like OR p.email ILIKE _like OR p.nickname ILIKE _like
            OR (_fp IS NOT NULL AND p.document_number_fingerprint = _fp)
            OR (_fp IS NULL AND _digits IS NOT NULL AND regexp_replace(COALESCE(p.document_number_masked, ''), '\D', '', 'g') LIKE '%' || _digits || '%'))
  )
  SELECT
    (SELECT count(*) FROM sellers),
    COALESCE((SELECT jsonb_agg(row_to_json(x)::jsonb) FROM (
      SELECT s.*,
             (SELECT count(*) FROM jsonb_array_elements(app_private.kyc_current_documents(s.user_id)) e
                WHERE e->>'type' = ANY (app_private.kyc_required_types(CASE WHEN s.document_type = 'cnpj' THEN 'cnpj' ELSE 'cpf' END))) AS documents_uploaded,
             cardinality(app_private.kyc_required_types(CASE WHEN s.document_type = 'cnpj' THEN 'cnpj' ELSE 'cpf' END)) AS documents_required
        FROM sellers s
       ORDER BY
         CASE WHEN s.account_status = 'pending_review' THEN 0 ELSE 1 END,
         CASE WHEN s.account_status = 'pending_review' THEN COALESCE(s.submitted_at, s.updated_at) END ASC NULLS LAST,
         COALESCE(s.submitted_at, s.updated_at, s.created_at) DESC,
         s.user_id
       LIMIT _size OFFSET _offset
    ) x), '[]'::jsonb)
  INTO _total, _items;

  SELECT jsonb_build_object(
    'pending_review', count(*) FILTER (WHERE p.account_status = 'pending_review'),
    'pending', count(*) FILTER (WHERE p.account_status = 'pending'),
    'rejected', count(*) FILTER (WHERE p.account_status = 'rejected'),
    'approved', count(*) FILTER (WHERE p.account_status = 'approved'),
    'blocked', count(*) FILTER (WHERE p.account_status = 'blocked'),
    'all', count(*),
    'oldest_waiting_at', (SELECT min(k.submitted_at) FROM public.kyc_submissions k
                           JOIN public.profiles pp ON pp.user_id = k.user_id AND pp.account_status = 'pending_review'
                          WHERE k.status = 'pending'),
    'decided_7d', (SELECT count(*) FROM public.kyc_submissions k WHERE k.reviewed_at >= now() - interval '7 days'),
    'approved_7d', (SELECT count(*) FROM public.kyc_submissions k WHERE k.reviewed_at >= now() - interval '7 days' AND k.status = 'approved')
  ) INTO _summary
    FROM public.profiles p
   WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role IN ('admin', 'employee', 'manager', 'partner'));

  RETURN jsonb_build_object('items', _items, 'total', _total, 'summary', _summary);
END $function$;

-- 5. selfie só imagem
DROP POLICY IF EXISTS "KYC: dono envia enquanto pode editar" ON storage.objects;
CREATE POLICY "KYC: dono envia enquanto pode editar" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'kyc-documents'
    AND app_private.kyc_folder_owner(name) = auth.uid()
    AND split_part(name, '/', 2) ~ '^((front|back|cnpj_card)_[A-Za-z0-9]{4,32}\.(jpg|png|webp|pdf)|selfie_[A-Za-z0-9]{4,32}\.(jpg|png|webp))$'
    AND split_part(name, '/', 3) = ''
    AND app_private.kyc_docs_editable(auth.uid())
  );

-- 6. documentos da ficha do seller, sem o documento inteiro
CREATE OR REPLACE FUNCTION app_private.get_seller_kyc_documents(_seller uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'app_private'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _is_admin boolean := app_private.has_role(auth.uid(), 'admin'::app_role);
  _allowed boolean;
  _p public.profiles%ROWTYPE;
BEGIN
  IF NOT app_private.can_review_kyc(_uid, _seller) THEN RAISE EXCEPTION 'Access denied'; END IF;
  SELECT rl.allowed INTO _allowed FROM public.bump_rate_limit('kyc_review_open:' || _uid::text, 600, 120) rl LIMIT 1;
  IF NOT COALESCE(_allowed, false) THEN RAISE EXCEPTION 'rate limit exceeded'; END IF;
  SELECT * INTO _p FROM public.profiles WHERE user_id = _seller;
  IF NOT FOUND THEN RAISE EXCEPTION 'seller not found'; END IF;

  IF _is_admin THEN
    INSERT INTO public.audit_logs (admin_user_id, action, entity_type, entity_id, details)
    VALUES (_uid, 'kyc_docs_open', 'profile', _seller::text, jsonb_build_object('fields', jsonb_build_array('kyc_documents')));
  ELSE
    INSERT INTO public.staff_audit_log (staff_user_id, action, entity_type, entity_id, before, after)
    VALUES (_uid, 'kyc_docs_open', 'seller', _seller::text, NULL, jsonb_build_object('fields', jsonb_build_array('kyc_documents')));
  END IF;

  RETURN jsonb_build_object(
    'seller', jsonb_build_object(
      'user_id', _p.user_id, 'full_name', _p.full_name, 'account_status', _p.account_status,
      'document_type', CASE WHEN _p.document_type = 'cnpj' THEN 'cnpj' ELSE 'cpf' END,
      'document_number_masked', _p.document_number_masked, 'kyc_rejection_reason', _p.kyc_rejection_reason),
    'documents', app_private.kyc_current_documents(_seller),
    'required', to_jsonb(app_private.kyc_required_types(CASE WHEN _p.document_type = 'cnpj' THEN 'cnpj' ELSE 'cpf' END)),
    'submissions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', k.id, 'submitted_at', k.submitted_at, 'status', k.status, 'documents', k.documents,
               'reviewed_at', k.reviewed_at, 'review_reason', k.review_reason,
               'reviewer', CASE WHEN k.reviewed_by IS NULL THEN NULL
                                ELSE COALESCE((SELECT NULLIF(btrim(rp.full_name), '') FROM public.profiles rp WHERE rp.user_id = k.reviewed_by), 'Equipe') END
             ) ORDER BY k.submitted_at DESC)
        FROM (SELECT * FROM public.kyc_submissions WHERE user_id = _seller ORDER BY submitted_at DESC LIMIT 10) k
    ), '[]'::jsonb),
    'is_admin', _is_admin
  );
END $function$;
REVOKE ALL ON FUNCTION app_private.get_seller_kyc_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_seller_kyc_documents(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_seller_kyc_documents(_seller uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $function$ SELECT app_private.get_seller_kyc_documents(_seller) $function$;
REVOKE ALL ON FUNCTION public.get_seller_kyc_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_seller_kyc_documents(uuid) TO authenticated, service_role;
