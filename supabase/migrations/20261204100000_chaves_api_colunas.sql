-- Chaves de API: o navegador não precisa (nem deve) ler o hash do segredo, nem ter UPDATE na tabela inteira.
-- O gatilho guard_api_keys_update já barrava a troca dos campos sensíveis; isto fecha também a leitura do hash
-- e deixa o UPDATE só nas colunas que a tela usa. Já aplicado em produção; repetir não muda nada.
REVOKE SELECT, UPDATE, REFERENCES, TRIGGER ON public.api_keys FROM authenticated;
GRANT SELECT (id, user_id, name, public_key, secret_key_prefix, is_active, last_used_at, expires_at, created_at, updated_at, ip_allowlist, revoked_at, permissions, hash_version) ON public.api_keys TO authenticated;
GRANT UPDATE (name, is_active, revoked_at, permissions, expires_at, ip_allowlist) ON public.api_keys TO authenticated;
