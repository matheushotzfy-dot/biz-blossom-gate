-- Cadastro: um celular por conta, qualquer que seja o jeito de escrever.
--
-- O que já existia e continua valendo:
--   e-mail      -> único em auth.users e em profiles (idx_profiles_email_unique);
--   CPF/CNPJ    -> único pela impressão digital dos dígitos (idx_profiles_document_fingerprint_unique);
--   celular     -> único em profiles (idx_profiles_phone_unique), mas comparando o TEXTO como chegou.
--
-- O furo: a função secure-signup grava só os dígitos, mas quem chamasse o cadastro direto podia mandar
-- "(11) 90000-0001" ou "5511900000001" e passar pelo índice com o celular de outra conta.
-- Agora o banco limpa o celular antes de gravar (só dígitos, sem o 55 do país), em qualquer caminho.

CREATE OR REPLACE FUNCTION app_private.normalize_phone(_raw text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d = '' THEN NULL
              WHEN length(d) IN (12, 13) AND left(d, 2) = '55' THEN substr(d, 3)
              ELSE d END
  FROM (SELECT regexp_replace(coalesce(_raw, ''), '\D', '', 'g') AS d) s
$$;

CREATE OR REPLACE FUNCTION app_private.profiles_phone_normalize_tg()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, app_private AS $$
DECLARE _p text;
BEGIN
  IF NEW.phone IS NULL OR btrim(NEW.phone) = '' THEN
    NEW.phone := NULL;
    RETURN NEW;
  END IF;
  _p := app_private.normalize_phone(NEW.phone);
  IF _p IS NULL OR length(_p) NOT BETWEEN 10 AND 13 THEN
    RAISE EXCEPTION 'Telefone inválido.' USING ERRCODE = '22023';
  END IF;
  NEW.phone := _p;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_profiles_phone_normalize ON public.profiles;
CREATE TRIGGER trg_profiles_phone_normalize
  BEFORE INSERT OR UPDATE OF phone ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION app_private.profiles_phone_normalize_tg();

-- Os celulares já gravados (todos só com dígitos na conferência de 2026-12-14) passam pela mesma limpeza.
UPDATE public.profiles SET phone = app_private.normalize_phone(phone)
WHERE phone IS NOT NULL AND phone <> '' AND phone IS DISTINCT FROM app_private.normalize_phone(phone);
