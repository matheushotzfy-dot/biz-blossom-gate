import { useEffect, useMemo, useState } from "react";
import { Inbox, Receipt } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { uniqueChannelName } from "@/lib/realtime";
import type { Tables } from "@/integrations/supabase/types";
import {
  AdminButton, AdminPage, DataTable, DetailSheet, EmptyState, IdentityCell, MoneyCell, Notice, Section, SkeletonRows, StatusBadge, ViewTabs,
  count, money, type Column,
} from "@/features/admin-ui";
import { useAdminQueues, type QueueRow } from "@/features/admin-ui/adminQueues";
import { AdminOverviewMetrics, PaymentMethods, useOverviewMetrics } from "@/features/admin-finance/AdminOverviewMetrics";
import { VolumeChart } from "@/features/admin-finance/OverviewCharts";
import { waitingLabel } from "@/features/admin-finance/format";
import { AdminAlertsBanner } from "@/components/admin/AdminAlertsBanner";
import { txCardMeta, txColumns, txRowLabel } from "@/features/admin-transactions/TransactionRows";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { friendlyError } from "@/lib/friendlyError";

type Tx = Tables<"transactions">;
type Withdrawal = Tables<"withdrawals">;

interface Props {
  transactions: Tx[];
  profiles: Tables<"profiles">[];
  products: Tables<"products">[];
  withdrawals: Withdrawal[];
  onWithdrawalAction: (id: string, action: "approved" | "rejected") => void;
  dateRange?: { from: Date; to: Date };
  onNavigate?: (tabId: string) => void;
  /** A carga da casca falhou antes de trazer qualquer dado: listas vazias NÃO querem dizer "nenhum". */
  loadFailed?: boolean;
}

type View = "waiting" | "sales";
const LIVE_ROWS = 10;
/** Saque a partir deste valor ganha a etiqueta "Valor alto". */
export const HIGH_WITHDRAWAL = 5000;

const WD_TYPE: Record<string, string> = { pix: "Pix", pix_copy_paste: "Pix copia e cola", crypto: "Cripto" };
export function withdrawalType(w: Withdrawal): string {
  const raw = String((w as { withdrawal_type?: string | null }).withdrawal_type ?? "pix");
  if (raw === "crypto") {
    const c = w as { crypto_currency?: string | null; crypto_network?: string | null };
    return [c.crypto_currency || "Cripto", c.crypto_network].filter(Boolean).join(" na rede ");
  }
  return WD_TYPE[raw] ?? "Pix";
}
const isCrypto = (w: Withdrawal) => (w as { withdrawal_type?: string | null }).withdrawal_type === "crypto";

/**
 * Visão geral: o dinheiro do período e a fila do que espera decisão. Números, alertas, "Esperando você" (contado no
 * servidor, o mesmo número do menu) e "Últimas vendas" (abre a ficha da venda), um gráfico e as formas de pagamento.
 */
export default function AdminOverviewTab({ transactions, profiles, products, withdrawals, onWithdrawalAction, dateRange, onNavigate, loadFailed }: Props) {
  const [view, setView] = useState<View>("waiting");
  const [selected, setSelected] = useState<Tx | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [live, setLive] = useState<Tx[]>([]);
  const metrics = useOverviewMetrics(dateRange);
  const queues = useAdminQueues(true);

  // Só escuta vendas novas quando o período chega até agora; com "Ontem", a lista é a do período e fica parada.
  const listening = !dateRange || dateRange.to.getTime() >= Date.now() - 60_000;
  useEffect(() => { setLive(transactions.slice(0, 25)); }, [transactions]);
  useEffect(() => {
    if (!listening) return;
    const channel = supabase
      .channel(uniqueChannelName("admin-god-mode-tx"))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "transactions" }, (payload) => {
        const row = payload.new as Tx;
        if (row.is_simulated) return; // a lista do painel nunca mostra venda simulada
        setLive((prev) => [row, ...prev.filter((t) => t.id !== row.id)].slice(0, 25));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "transactions" }, (payload) => {
        const row = payload.new as Tx;
        setLive((prev) => prev.map((t) => (t.id === row.id ? row : t)));
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [listening]);

  const profileOf = useMemo(() => new Map(profiles.map((p) => [p.user_id, p])), [profiles]);
  const productName = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const nameOf = (id: string) => { const p = profileOf.get(id); return p?.full_name || p?.email || `Conta ${id.slice(0, 8)}`; };
  const productOf = (id: string | null) => (id ? productName.get(id) ?? `Produto ${id.slice(0, 8)}` : "Sem produto");

  const pendingWd = useMemo(() => withdrawals.filter((w) => w.status === "pending").sort((a, b) => a.created_at.localeCompare(b.created_at)), [withdrawals]);
  const rows = queues.data ?? [];
  const waiting = rows.reduce((n, q) => n + q.count, 0);
  const wdQueue = rows.find((q) => q.tabId === "withdrawals");
  const wdCount = wdQueue?.count ?? pendingWd.length;

  const queueColumns: Column<QueueRow>[] = [
    { key: "label", header: "Fila", cell: (q) => <IdentityCell primary={<span style={q.count ? undefined : { color: "var(--au-soft)", fontWeight: 500 }}>{q.label}</span>} secondary={q.count && q.oldest ? `O mais antigo espera ${waitingLabel(q.oldest).replace(/^há /, "")}` : undefined} /> },
    { key: "count", header: "Itens", align: "end", tabular: true, width: 96, card: "aside", cell: (q) => <MoneyCell value={count(q.count)} tone={q.count ? undefined : "soft"} /> },
    { key: "amount", header: "Valor", align: "end", tabular: true, width: 160, card: (q) => (q.amount ? undefined : "hide"), cell: (q) => (q.amount ? <MoneyCell value={money(q.amount)} /> : <span style={{ color: "var(--au-soft)" }}>—</span>) },
    { key: "act", header: "", align: "end", width: 120, card: (q) => (q.tabId === "withdrawals" && q.count > 0 ? undefined : "hide"), cell: (q) => (q.tabId === "withdrawals" && q.count > 0 ? <AdminButton size="sm" onClick={() => setQueueOpen(true)}>Ver fila</AdminButton> : null) },
  ];

  const salesColumns = txColumns({ nameOf, productOf });
  const salesRows = live.slice(0, LIVE_ROWS);

  return (
    <AdminPage
      title="Visão geral"
      description="Vendas do período e o que espera uma decisão sua."
      actions={wdCount > 0 && onNavigate ? <AdminButton variant="primary" onClick={() => onNavigate("withdrawals")}>Revisar saques</AdminButton> : undefined}
    >
      <AdminOverviewMetrics query={metrics} onNavigate={onNavigate} />
      <AdminAlertsBanner isAdmin />

      <div>
        <ViewTabs<View> label="Listas da visão geral" value={view} onChange={setView} panelId="ov-lista"
          tabs={[{ value: "waiting", label: "Esperando você", count: queues.data ? waiting : null }, { value: "sales", label: "Últimas vendas" }]} />
        <div id="ov-lista" role="tabpanel" style={{ marginTop: 16 }}>
          {view === "waiting" ? (
            <DataTable<QueueRow>
              caption="Filas que esperam decisão"
              columns={queueColumns}
              rows={[...rows].sort((a, b) => Number(b.count > 0) - Number(a.count > 0))}
              rowKey={(q) => q.tabId}
              onRowClick={onNavigate ? (q) => onNavigate(q.tabId) : undefined}
              rowLabel={(q) => `Abrir ${q.label}`}
              loading={queues.isPending}
              error={queues.isError ? { title: "Não foi possível conferir as filas.", text: friendlyError(queues.error, "Tente de novo em instantes."), onRetry: () => void queues.refetch(), retrying: queues.isFetching } : null}
              empty={<EmptyState icon={Inbox} title="Nada esperando decisão" />}
            />
          ) : (
            <DataTable<Tx>
              caption="Últimas vendas do período"
              columns={salesColumns}
              rows={loadFailed ? [] : salesRows}
              rowKey={(t) => t.id}
              onRowClick={setSelected}
              rowLabel={txRowLabel}
              cardMeta={txCardMeta}
              error={loadFailed ? { title: "Não foi possível carregar as vendas.", text: "Use o \"Tentar de novo\" do aviso no topo." } : null}
              empty={<EmptyState icon={Receipt} title="Nenhuma venda neste período" text={listening ? "Vendas novas aparecem aqui assim que chegam." : undefined} />}
              footer={<>
                <span className="au-pager-text">{listening ? "As mais recentes, atualizadas ao vivo" : "As mais recentes do período"}</span>
                {onNavigate && <AdminButton size="sm" onClick={() => onNavigate("transactions")}>Abrir Transações</AdminButton>}
              </>}
            />
          )}
        </div>
      </div>

      <div className="au-split">
        {metrics.data ? <VolumeChart data={metrics.data} /> : <Section boxed title="Volume do período"><SkeletonRows rows={4} /></Section>}
        <Section boxed title="Formas de pagamento" description="Quantas cobranças de cada forma viraram venda paga.">
          {metrics.data ? <PaymentMethods methods={metrics.data.methods} /> : metrics.isError ? <p className="au-empty-text">Não carregou.</p> : <SkeletonRows rows={2} />}
        </Section>
      </div>

      <TransactionSheet tx={selected} onClose={() => setSelected(null)} productOf={productOf}
        sellerOf={(id) => ({ name: nameOf(id), email: profileOf.get(id)?.email ?? null })} onNavigate={onNavigate} />

      <WithdrawalQueue open={queueOpen} onClose={() => setQueueOpen(false)} rows={pendingWd} failed={!!loadFailed}
        sellerOf={(id) => profileOf.get(id) ?? null} onReject={(id) => { setQueueOpen(false); onWithdrawalAction(id, "rejected"); }}
        onOpenTab={onNavigate ? () => { setQueueOpen(false); onNavigate("withdrawals"); } : undefined} />
    </AdminPage>
  );
}

/** Fila de saques na ficha lateral: mais antigos primeiro, com o tipo, há quanto tempo espera e a ação possível. */
function WithdrawalQueue({ open, onClose, rows, failed, sellerOf, onReject, onOpenTab }: {
  open: boolean; onClose: () => void; rows: Withdrawal[]; failed: boolean;
  sellerOf: (id: string) => Tables<"profiles"> | null;
  onReject: (id: string) => void;
  onOpenTab?: () => void;
}) {
  const total = rows.reduce((n, w) => n + Number(w.amount), 0);
  return (
    <DetailSheet open={open} onClose={onClose} title="Saques na fila" subtitle={rows.length ? `${rows.length === 1 ? "1 pedido" : `${count(rows.length)} pedidos`}, ${money(total)}` : undefined}
      footer={onOpenTab ? <AdminButton variant="primary" onClick={onOpenTab}>Abrir Saques</AdminButton> : undefined}>
      <div style={{ paddingTop: 16 }}>
        <Notice tone="info">Saque por Pix só se aprova com uma adquirente configurada; recusar continua valendo. Saque em cripto se conclui em Saques, com "Informar envio".</Notice>
      </div>
      {failed ? <EmptyState title="Não foi possível carregar a fila" text={"Use o \"Tentar de novo\" do aviso no topo."} />
        : rows.length === 0 ? <EmptyState title="Nenhum saque na fila" />
          : (
            <ul className="au-wdq">
              {rows.map((w) => {
                const seller = sellerOf(w.user_id);
                const isNew = seller ? Date.now() - new Date(seller.created_at).getTime() < 30 * 86400000 : false;
                return (
                  <li key={w.id}>
                    <div className="au-wdq-main">
                      <b>{money(Number(w.amount))}</b>
                      <span>{seller?.full_name || seller?.email || `Conta ${w.user_id.slice(0, 8)}`}</span>
                      <small>{withdrawalType(w)}, pedido {waitingLabel(w.created_at)}</small>
                    </div>
                    <div className="au-wdq-tags">
                      {Number(w.amount) >= HIGH_WITHDRAWAL && <StatusBadge tone="warn">Valor alto</StatusBadge>}
                      {isNew && <StatusBadge tone="info">Conta nova</StatusBadge>}
                    </div>
                    <div className="au-wdq-act">
                      {isCrypto(w)
                        ? (onOpenTab ? <AdminButton size="sm" onClick={onOpenTab}>Informar envio em Saques</AdminButton> : null)
                        : <AdminButton size="sm" variant="danger" aria-label={`Recusar saque de ${money(Number(w.amount))}`} onClick={() => onReject(w.id)}>Recusar</AdminButton>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
    </DetailSheet>
  );
}
