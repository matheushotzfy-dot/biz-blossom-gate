import { DetailSheet, ErrorState, SkeletonRows, useAdminShell, useLastValue } from "@/features/admin-ui";
import { useSaleRecord } from "@/features/admin-finance/useCommandCenter";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { friendlyError } from "@/lib/friendlyError";

/**
 * A ficha da venda de Transações, aberta pelo código da venda a partir de outra tela (Entregas, Auditoria).
 * Lê a venda inteira (`useSaleRecord`) e, enquanto lê, mostra a ficha carregando no mesmo lugar.
 */
export function SaleSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const shell = useAdminShell();
  const q = useSaleRecord(id);
  const record = id && q.data && q.data.tx.id === id ? q.data : null;
  const last = useLastValue(record);
  if (id && !record) {
    return (
      <DetailSheet open onClose={onClose} title="Venda">
        {q.isError
          ? <div style={{ paddingTop: 16 }}><ErrorState title="Não foi possível abrir a venda." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
          : <SkeletonRows rows={6} label="Carregando a venda" />}
      </DetailSheet>
    );
  }
  return (
    <TransactionSheet tx={record?.tx ?? null} onClose={onClose} onNavigate={shell.navigate}
      productOf={() => last?.product ?? "Sem produto"} sellerOf={() => last?.seller ?? { name: "Seller" }} />
  );
}
