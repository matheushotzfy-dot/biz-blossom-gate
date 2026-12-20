-- Aplicada em produção em 2026-12-20 (teste no banco antes do COMMIT).
-- FASE 2: o admin deixa de escrever direto em saques, taxas individuais, permissões financeiras e comissão
-- (revisão do admin, 2026-12-20). APLICAR SÓ DEPOIS que as telas passarem a usar as funções criadas em
-- 20261220030000 (admin_reject_withdrawal, admin_set_withdrawal_proof), 20261220070000
-- (admin_create_commission_payout, admin_decide_commission_payout) e 20261220110000 (admin_set_financial_permission,
-- admin_set_custom_fees, admin_set_commission_pct, admin_set_commission_override, admin_remove_commission_override).
-- Antes disso, estas telas quebram: recusar saque e anexar comprovante (Visão geral, Saques, ficha do seller),
-- "Salvar taxas" da ficha do seller, o cartão de permissões financeiras e a aba Comissões (percentual, comissão
-- específica e pagamentos).
-- Segue a regra da blindagem de 2026-12-09: nem o admin escreve direto em dinheiro; tudo passa por função com senha
-- recente e auditoria, então uma sessão de admin roubada falando direto com a API não muda taxa, não libera
-- permissão de dinheiro e não registra pagamento de comissão.
-- O que NÃO muda: a leitura do admin; o gerente continua pedindo o próprio pagamento (insert com as travas do
-- gatilho) e mudando a taxa de seller da própria carteira dentro do piso (políticas "Assigned staff ...").

-- saques: a escrita direta do navegador (que só podia recusar e anexar comprovante) fecha de vez
DROP POLICY IF EXISTS "Admins can update withdrawals" ON public.withdrawals;

-- taxas individuais
DROP POLICY IF EXISTS "Admin can manage custom fees" ON public.custom_user_fees;
DROP POLICY IF EXISTS "Admins read custom fees" ON public.custom_user_fees;
CREATE POLICY "Admins read custom fees" ON public.custom_user_fees FOR SELECT TO authenticated
  USING (app_private.has_role(auth.uid(), 'admin'::app_role));

-- permissões financeiras por cargo
DROP POLICY IF EXISTS "Admins insert financial permissions" ON public.financial_role_permissions;
DROP POLICY IF EXISTS "Admins update financial permissions" ON public.financial_role_permissions;

-- comissão do gerente (as políticas de leitura "Staff read own ..." já incluem o admin)
DROP POLICY IF EXISTS "Admins manage commission config" ON public.staff_commission_config;
DROP POLICY IF EXISTS "Admins manage overrides" ON public.staff_commission_overrides;
DROP POLICY IF EXISTS "Admins manage payouts" ON public.staff_commission_payouts;
