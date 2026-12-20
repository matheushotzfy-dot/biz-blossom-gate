import { useQuery } from "@tanstack/react-query";
import { endOfDay, startOfDay } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import { commandCenterSchema } from "@/features/admin-finance/commandCenterModel";

/**
 * O que espera decisão no admin, contado no SERVIDOR (`get_admin_command_center` + pedidos da equipe pendentes).
 * Uma consulta só (`["admin-queues", conta]`) serve o menu, o sino e a fila "Esperando você" da Visão geral,
 * então os números nunca divergem entre os três.
 */
export interface QueueRow {
  /** Tela onde a fila se resolve (`adminNav.ts`). */
  tabId: string;
  label: string;
  count: number;
  /** Soma em reais, quando a fila é de dinheiro (saques). */
  amount?: number | null;
  /** Data do pedido mais antigo, quando o servidor informa. */
  oldest?: string | null;
}

type CommandCenter = ReturnType<typeof commandCenterSchema.parse>;

/** Monta as filas na ordem em que aparecem (dinheiro primeiro). `staff` nulo = a leitura dos pedidos falhou. */
export function queueRows(cc: CommandCenter, staff: number | null): QueueRow[] {
  const rows: QueueRow[] = [
    { tabId: "withdrawals", label: "Saques na fila", count: cc.withdrawals.count, amount: cc.withdrawals.amount, oldest: cc.withdrawals.oldest },
    { tabId: "kyc", label: "Verificações para analisar", count: cc.kyc },
    { tabId: "medpix", label: "MED Pix abertos", count: cc.med },
    { tabId: "chargeback", label: "Chargebacks abertos", count: cc.chargebacks },
    { tabId: "refund-approvals", label: "Reembolsos a confirmar", count: cc.refunds },
    // Rodada 5: `support_waiting` = estágio "esperando a equipe" (o filtro Aguardando do Suporte). Sem ele (servidor
    // antigo), `support` conta os chamados não encerrados, e o nome diz exatamente isso.
    typeof cc.support_waiting === "number"
      ? { tabId: "support", label: "Chamados esperando a equipe", count: cc.support_waiting }
      : { tabId: "support", label: "Chamados não encerrados", count: cc.support },
  ];
  if (staff !== null) rows.push({ tabId: "staff-requests", label: "Pedidos da equipe", count: staff });
  return rows;
}

export const QUEUES_KEY = "admin-queues";

/** Filas do admin. Só para administrador (`enabled`); relê a cada minuto com a aba do navegador visível. */
export function useAdminQueues(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [QUEUES_KEY, user?.id],
    enabled: enabled && !!user,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
    queryFn: async () => {
      // As filas não dependem do período; a função pede um intervalo (para "sellers em risco"), então vai o dia de hoje.
      const today = todayInSaoPaulo();
      const [cc, staff] = await Promise.all([
        supabase.rpc("get_admin_command_center", { _from: startOfDay(today).toISOString(), _to: endOfDay(today).toISOString() }),
        supabase.from("staff_action_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      ]);
      if (cc.error) throw cc.error;
      const staffCount = staff.error ? null : (staff.count ?? (Array.isArray(staff.data) ? staff.data.length : 0));
      return queueRows(commandCenterSchema.parse(cc.data), staffCount);
    },
  });
}
