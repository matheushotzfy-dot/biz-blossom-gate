-- Aplicada em produção em 2026-12-20 (teste no banco antes do COMMIT).
-- DEPOIS DAS TELAS: apaga a tabela morta manager_fee_limits (revisão do admin, 2026-12-21; relatório admin-07, bug 4).
-- APLICAR SÓ DEPOIS que a aba Gerentes (src/pages/admin/tabs/AdminManagersTab.tsx) deixar de ler e gravar essa tabela
-- (o painel "Limites mínimos de taxas para gerentes"). Antes disso a aba mostra erro ao carregar e ao salvar.
-- Por que é morta: desde 20261006150631 o piso de taxa de cada conta da equipe mora em staff_fee_limits
-- (enforce_manager_fee_limits e set_staff_seller_fees leem só ela). Conferido no banco remontado com todas as
-- migrations: nenhuma função, visão, gatilho de outra tabela ou chave estrangeira usa manager_fee_limits; no código só
-- a aba acima e um rótulo de auditoria em src/features/admin-audit/auditModel.ts (texto, não consulta). As edge
-- functions não a usam. O histórico em audit_logs/staff_audit_log que cita a tabela fica.

DROP TABLE IF EXISTS public.manager_fee_limits;
