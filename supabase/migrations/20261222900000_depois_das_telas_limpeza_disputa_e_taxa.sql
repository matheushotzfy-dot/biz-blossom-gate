-- Aplicada em produção em 2026-12-20 (teste no banco antes do COMMIT).
-- DEPOIS DAS TELAS (revisão do admin, 2026-12-22). Aplicar só quando a aba Configurações chamar
-- admin_set_platform_fee(_id, _value, _reason) (de 20261222050000); antes disso "Salvar taxa" quebra.
--   1. Sai a versão antiga admin_set_platform_fee(_id, _value), que muda a taxa da plataforma sem motivo.
--   2. Sai o gatilho morto trg_staff_commission_dispute (apply_staff_commission_on_dispute, 20260614124521:475-526).
--      Por que é morto: quando uma disputa é decidida a favor do cliente, handle_dispute_balance (BEFORE UPDATE em
--      disputes) muda a venda para `refunded`/`chargeback`, e o gatilho trg_staff_commission_tx (AFTER UPDATE OF status
--      em transactions) já lança o estorno da comissão (`clawback_refund`/`clawback_chargeback`) nessa mesma instrução.
--      Quando o gatilho da disputa roda (AFTER UPDATE em disputes) o estorno já existe e ele sai sem fazer nada.
--      Conferido no banco local: nenhuma outra função chama apply_staff_commission_on_dispute. Tirar não muda nenhum
--      número; deixa um caminho só para o estorno (o que 20261222040000 sabe desfazer em "Não efetivada").

DROP FUNCTION IF EXISTS public.admin_set_platform_fee(uuid, numeric);
DROP FUNCTION IF EXISTS app_private.admin_set_platform_fee(uuid, numeric);

DROP TRIGGER IF EXISTS trg_staff_commission_dispute ON public.disputes;
DROP FUNCTION IF EXISTS public.apply_staff_commission_on_dispute();
