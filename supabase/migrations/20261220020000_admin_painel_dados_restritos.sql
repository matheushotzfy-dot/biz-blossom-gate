-- Carga da casca do admin só para o administrador e sem dados sensíveis crus (revisão do admin, 2026-12-20;
-- relatório admin-01, bug 2).
-- Como era: get_admin_dashboard_data aceitava o papel `employee` além de `admin` e devolvia `SELECT *` de perfis,
-- vendas, produtos e saques. O funcionário não usa mais o painel do admin (vai para /gerentes/dashboard), mas a
-- chamada direta com a sessão dele trazia o cadastro inteiro da plataforma, passando por cima da regra "a equipe só
-- vê a própria carteira". E, mesmo para o admin, a cada minuto desciam ao navegador colunas que a tela não usa:
-- documento e chave Pix cifrados, impressão digital do documento, nota interna antiga e o QR Code dos Pix.
-- Agora: só admin (assert_admin), mesma assinatura e mesmo formato de resposta, sem estas colunas:
--   profiles:     document_number, document_number_enc, document_number_fingerprint, pix_key, pix_key_enc, admin_notes
--                 (as versões mascaradas document_number_masked e pix_key_masked continuam);
--   transactions: pix_qrcode, pix_copy_paste.
-- Saques pendentes ou em processamento vêm primeiro, para o teto de linhas nunca cortar quem espera há mais tempo.

CREATE OR REPLACE FUNCTION app_private.get_admin_dashboard_data(
  _from timestamp with time zone, _to timestamp with time zone,
  _tx_limit integer DEFAULT 2000, _profile_limit integer DEFAULT 1000,
  _product_limit integer DEFAULT 1000, _withdrawal_limit integer DEFAULT 2000)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _tx_limit_safe integer := LEAST(GREATEST(COALESCE(_tx_limit,2000),1),5000);
  _profile_limit_safe integer := LEAST(GREATEST(COALESCE(_profile_limit,1000),1),3000);
  _product_limit_safe integer := LEAST(GREATEST(COALESCE(_product_limit,1000),1),3000);
  _withdrawal_limit_safe integer := LEAST(GREATEST(COALESCE(_withdrawal_limit,2000),1),5000);
BEGIN
  PERFORM app_private.assert_admin();
  RETURN jsonb_build_object(
    'transactions', COALESCE((SELECT jsonb_agg(to_jsonb(t) - ARRAY['pix_qrcode','pix_copy_paste'] ORDER BY t.created_at DESC)
      FROM (SELECT * FROM public.transactions WHERE is_simulated = false AND created_at >= _from AND created_at <= _to
            ORDER BY created_at DESC LIMIT _tx_limit_safe) t), '[]'::jsonb),
    'profiles', COALESCE((SELECT jsonb_agg(to_jsonb(p) - ARRAY['document_number','document_number_enc','document_number_fingerprint','pix_key','pix_key_enc','admin_notes'] ORDER BY p.created_at DESC)
      FROM (SELECT * FROM public.profiles ORDER BY created_at DESC LIMIT _profile_limit_safe) p), '[]'::jsonb),
    'products', COALESCE((SELECT jsonb_agg(to_jsonb(pr) ORDER BY pr.created_at DESC)
      FROM (SELECT * FROM public.products ORDER BY created_at DESC LIMIT _product_limit_safe) pr), '[]'::jsonb),
    'withdrawals', COALESCE((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.created_at DESC)
      FROM (SELECT * FROM public.withdrawals
             WHERE (created_at >= _from AND created_at <= _to) OR status IN ('pending','processing')
             ORDER BY (status IN ('pending','processing')) DESC, created_at DESC
             LIMIT _withdrawal_limit_safe) w), '[]'::jsonb)
  );
END;
$function$;
