-- Busca de transações do Centro de comando: começo do código da venda e documento com ou sem pontuação
-- (revisão do admin, 2026-12-24; rodada 5, item 3).
-- Como era (20261006141840): só o código inteiro (36 caracteres) achava a venda pelo código, e o documento só batia
-- se fosse digitado exatamente como foi gravado (com a mesma pontuação ou a falta dela).
-- Agora (mesma assinatura e mesmas colunas de retorno; continua só para admin, 3 a 120 caracteres, até 15 vendas,
-- das mais novas para as mais antigas):
--   * código inteiro: igual a antes (só aquela venda);
--   * começo do código: de 6 a 35 caracteres hexadecimais/hífen (aceita "#" na frente e maiúsculas, como a tela
--     mostra "8F2A1C9E") acha as vendas cujo código começa assim;
--   * documento: quando o texto tem 11 dígitos (CPF) ou 14 (CNPJ), com ou sem pontos, traço e barra, compara só os
--     dígitos do texto com só os dígitos do documento gravado;
--   * e-mail/nome (parte do texto), documento exato e código externo exato continuam valendo.

CREATE OR REPLACE FUNCTION app_private.admin_search_transactions(_query text)
 RETURNS TABLE(id uuid, amount numeric, status text, customer_email text, customer_name text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
DECLARE
  q text := trim(_query);
  pattern text;
  prefix text := lower(regexp_replace(trim(COALESCE(_query, '')), '^#', ''));
  digits text := regexp_replace(COALESCE(_query, ''), '\D', '', 'g');
  by_prefix boolean;
  by_digits boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF q IS NULL OR length(q)<3 OR length(q)>120 THEN RAISE EXCEPTION 'Search must contain 3 to 120 characters' USING ERRCODE='22023'; END IF;
 IF q ~* '^#?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
 RETURN QUERY SELECT t.id,t.amount,t.status,t.customer_email,t.customer_name,t.created_at FROM public.transactions t WHERE t.id=prefix::uuid;
 ELSE
 pattern:='%'||replace(replace(replace(q,'\','\\'),'%','\%'),'_','\_')||'%';
 by_prefix := prefix ~ '^[0-9a-f][0-9a-f-]{5,34}$';
 -- documento: o texto só pode ter dígitos e pontuação de documento, e 11 (CPF) ou 14 (CNPJ) dígitos
 by_digits := q ~ '^[0-9.\-/ ]+$' AND length(digits) IN (11, 14);
 RETURN QUERY SELECT t.id,t.amount,t.status,t.customer_email,t.customer_name,t.created_at FROM public.transactions t
  WHERE t.customer_email ILIKE pattern OR t.customer_name ILIKE pattern OR t.customer_document=q OR t.external_id=q
     OR (by_prefix AND left(t.id::text, length(prefix)) = prefix)
     OR (by_digits AND regexp_replace(COALESCE(t.customer_document, ''), '\D', '', 'g') = digits)
  ORDER BY t.created_at DESC,t.id DESC LIMIT 15;
 END IF;
END $function$;
