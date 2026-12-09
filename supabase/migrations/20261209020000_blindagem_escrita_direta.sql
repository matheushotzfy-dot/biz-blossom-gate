-- Blindagem de dinheiro contra escrita direta (2026-12-09).
-- Seller, afiliado e equipe já não conseguiam escrever em saldo, vendas ou saques. O que sobrava era a conta de
-- ADMIN falando direto com a API do banco (sessão roubada, extensão maliciosa no navegador): as políticas "admin
-- pode tudo" deixavam marcar venda como paga (credita saldo), inserir ajuste de saldo sem senha nem auditoria,
-- lançar comissão, trocar a chave Pix de um seller e aprovar saque. O painel nunca usa esses caminhos: tudo isso
-- passa por funções do servidor que pedem a senha de novo (assert_recent_auth) e gravam auditoria.
-- Agora a escrita direta fecha; as funções (SECURITY DEFINER) e a chave de serviço continuam funcionando.

-- 1) Vendas: ninguém logado altera uma venda direto. Status, valores e reembolso só pelas funções do servidor.
DROP POLICY IF EXISTS "Admins can update transactions" ON public.transactions;

-- 2) Ajuste de saldo: só leitura direta. Crédito/débito só por admin_request_balance_adjustment (senha + auditoria).
DROP POLICY IF EXISTS "Admin can manage adjustments" ON public.balance_adjustments;
DROP POLICY IF EXISTS "Admins read balance adjustments" ON public.balance_adjustments;
CREATE POLICY "Admins read balance adjustments" ON public.balance_adjustments FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::public.app_role));

-- 3) Comissão da equipe: lançamento só pelos gatilhos de venda e disputa.
DROP POLICY IF EXISTS "Admins insert commissions" ON public.staff_commissions_ledger;

-- 4) Comissão de afiliado: só leitura direta.
DROP POLICY IF EXISTS "Admins manage all affiliate sales" ON public.affiliate_sales;
DROP POLICY IF EXISTS "Admins read affiliate sales" ON public.affiliate_sales;
CREATE POLICY "Admins read affiliate sales" ON public.affiliate_sales FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::public.app_role));

-- 5) Destino do dinheiro: admin não cadastra chave Pix nem conta bancária para ninguém (remover continua valendo).
DROP POLICY IF EXISTS "Admins can insert pix keys" ON public.pix_keys;
DROP POLICY IF EXISTS "Admins can insert bank accounts" ON public.bank_accounts;
DROP POLICY IF EXISTS "Admins can update bank accounts" ON public.bank_accounts;

-- 6) Saque automático: admin só lê e desliga pela função (admin_disable_seller_auto_withdraw).
DROP POLICY IF EXISTS "Admins can manage seller auto withdraw" ON public.seller_auto_withdraw;
DROP POLICY IF EXISTS "Admins manage auto withdraw" ON public.seller_auto_withdraw;
DROP POLICY IF EXISTS "Admins read auto withdraw" ON public.seller_auto_withdraw;
CREATE POLICY "Admins read auto withdraw" ON public.seller_auto_withdraw FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::public.app_role));

-- 7) Saques: na escrita direta o admin só recusa (com motivo) e anexa comprovante. Aprovar e mexer em valor,
--    dono ou destino só pelo servidor. A função é INVOKER de propósito: `current_user` é 'authenticated' na escrita
--    direta e o dono da função quando a mudança vem de dentro de uma função do servidor.
CREATE OR REPLACE FUNCTION public.guard_withdrawal_direct_update()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.fee_amount IS DISTINCT FROM OLD.fee_amount OR NEW.net_amount IS DISTINCT FROM OLD.net_amount
     OR NEW.pix_key_id IS DISTINCT FROM OLD.pix_key_id OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
     OR NEW.withdrawal_type IS DISTINCT FROM OLD.withdrawal_type OR NEW.crypto_address IS DISTINCT FROM OLD.crypto_address
     OR NEW.crypto_network IS DISTINCT FROM OLD.crypto_network OR NEW.crypto_currency IS DISTINCT FROM OLD.crypto_currency
     OR NEW.pix_copy_paste_code IS DISTINCT FROM OLD.pix_copy_paste_code OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Valor, dono e destino do saque não podem ser alterados' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'rejected' THEN
    RAISE EXCEPTION 'Saque só é aprovado pelo servidor de pagamentos' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_01_guard_withdrawal_direct_update ON public.withdrawals;
CREATE TRIGGER trg_01_guard_withdrawal_direct_update BEFORE UPDATE ON public.withdrawals
  FOR EACH ROW EXECUTE FUNCTION public.guard_withdrawal_direct_update();

-- 7b) Admin não cria saque em nome de ninguém pela escrita direta (o pedido nasce no servidor, com a senha do seller).
DROP POLICY IF EXISTS "Admins can insert withdrawals" ON public.withdrawals;

-- 8) Perguntas de prova: a visão sem filtro deixava qualquer pessoa (até sem login) ler as perguntas de todos os
--    cursos. O aluno lê por get_quiz_questions_for_student, que confere a matrícula; ninguém usa a visão.
REVOKE ALL ON public.quiz_questions_safe FROM anon, authenticated;

-- 9) Chave Pix do perfil (campo antigo, que o admin enxerga na ficha do seller): o dono conseguia trocar direto,
--    sem senha, porque o gatilho que criptografa roda depois do guarda. A chave de saque de verdade fica em
--    pix_keys e só entra com senha; aqui a troca direta por quem não é admin passa a ser ignorada.
CREATE OR REPLACE FUNCTION public.lock_profile_pix_self_update()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;
  NEW.pix_key := NULL;
  NEW.pix_key_type := OLD.pix_key_type;
  NEW.pix_key_enc := OLD.pix_key_enc;
  NEW.pix_key_masked := OLD.pix_key_masked;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_a_lock_profile_pix_self ON public.profiles;
CREATE TRIGGER trg_a_lock_profile_pix_self BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.lock_profile_pix_self_update();
