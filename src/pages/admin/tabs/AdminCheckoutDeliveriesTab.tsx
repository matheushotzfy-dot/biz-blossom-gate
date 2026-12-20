import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { waitingLabel } from "@/features/admin-finance/format";
import { friendlyError } from "@/lib/friendlyError";
import { deliveryCardMeta, deliveryColumns, deliveryRowLabel, productName, type DeliveryContext } from "@/features/admin-deliveries/DeliveryRows";
import { DeliverySheet } from "@/features/admin-deliveries/DeliverySheet";
import { SaleSheet } from "@/features/admin-deliveries/SaleSheet";
import { PAGE_SIZE, deliveryState, parseDeliveriesPage, retryError, retryOutcome, type Delivery, type DeliveriesPage, type DeliveryFilter } from "@/features/admin-deliveries/deliveriesModel";

async function fetchDeliveries(search: string, status: DeliveryFilter, page: number): Promise<DeliveriesPage> {
  const { data, error } = await supabase.rpc("get_admin_checkout_deliveries_page" as never, { _search: search || null, _status: status, _page: page, _page_size: PAGE_SIZE } as never);
  if (error) throw error;
  return parseDeliveriesPage(data);
}

/** Entregas: o acesso ao curso liberado depois de cada compra paga de produto com curso. */
export default function AdminCheckoutDeliveriesTab() {
  const qc = useQueryClient();
  const sensitive = useSensitiveConfirm();
  const [status, setStatus] = useState<DeliveryFilter>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [held, setHeld] = useState<Delivery | null>(null);
  const [saleId, setSaleId] = useState<string | null>(null);
  const [sellerId, setSellerId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const q = useQuery({
    queryKey: ["admin-checkout-deliveries", debounced, status, page],
    queryFn: () => fetchDeliveries(debounced, status, page),
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const summary = q.data?.summary;
  const total = q.data?.total ?? 0;
  const open = openId ? items.find((d) => d.id === openId) ?? (held?.id === openId ? held : null) : null;

  const retry = useMutation({
    mutationFn: async (d: Delivery) => {
      const { data, error } = await supabase.rpc("admin_retry_checkout_delivery", { _delivery_id: d.id });
      if (error) throw new Error(retryError(error));
      return data;
    },
    onSuccess: (data, d) => {
      const out = retryOutcome(data, d.customer_email);
      if (out.kind === "success") toast.success(out.message); else toast.warning(out.message);
      void qc.invalidateQueries({ queryKey: ["admin-checkout-deliveries"] });
    },
    onError: (e) => toast.error("Não foi possível reprocessar a entrega.", { description: friendlyError(e, "Tente de novo em instantes.") }),
    onSettled: () => setRetrying(null),
  });

  const onRetry = (d: Delivery) => sensitive.confirm(
    `Reprocessar a entrega de "${productName(d)}" para ${d.customer_email}. Se o comprador já tiver conta com o e-mail confirmado, o acesso ao curso é liberado agora, sem duplicar.`,
    async () => { setRetrying(d.id); await retry.mutateAsync(d).catch(() => undefined); },
  );

  const ctx: DeliveryContext = { retrying, busy: retry.isPending, onRetry, onSale: setSaleId, onSeller: setSellerId };
  const columns = useMemo(() => deliveryColumns(ctx), [retrying, retry.isPending]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtersActive = status !== "all" || !!debounced;
  const clear = () => { setStatus("all"); setSearch(""); setDebounced(""); setPage(1); };
  const pick = (v: DeliveryFilter) => { setStatus(v); setPage(1); };
  const dash = q.isError ? "Indisponível" : "Carregando";

  const tabs: ViewTab<DeliveryFilter>[] = [
    { value: "all", label: "Todas", count: summary?.total },
    { value: "failed", label: "Falhas", count: summary?.failed },
    { value: "pending", label: "Aguardando", count: summary?.pending },
    { value: "delivered", label: "Entregues", count: summary?.delivered },
    { value: "revoked", label: "Revogadas", count: summary?.revoked },
  ];
  /* A contagem de falhas do servidor junta produto sem curso (que só o seller resolve): a etiqueta não pulsa. */
  const badge: BadgeSpec | null = !summary ? (q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : summary.failed > 0 ? { tone: "warn", label: `${count(summary.failed)} ${summary.failed === 1 ? "falha" : "falhas"}` } : null;

  return (
    <AdminPage title="Entregas" description="Acesso ao curso liberado depois de cada compra paga de produto com curso." badge={badge}>
      <StatRow cols={4}>
        <Stat label="Falhas" value={summary ? count(summary.failed) : "—"} hint={summary ? "Contando produto sem curso" : dash} tone={summary && summary.failed > 0 ? "warn" : "neutral"}
          onClick={summary ? () => pick("failed") : undefined} actionLabel="Ver as falhas" />
        <Stat label="Aguardando" value={summary ? count(summary.pending) : "—"} hint={summary ? "Comprador ainda sem conta" : dash}
          onClick={summary ? () => pick("pending") : undefined} actionLabel="Ver as que aguardam" />
        <Stat label="Entregues" value={summary ? count(summary.delivered) : "—"} hint={summary ? `De ${count(summary.total)} ${summary.total === 1 ? "compra" : "compras"}` : dash} />
        <Stat label="Mais antiga em aberto" value={summary ? (summary.oldest_open ? waitingLabel(summary.oldest_open).replace(/^há /, "") : "Nenhuma") : "—"} hint={summary ? "Entre falhas e aguardando" : dash} />
      </StatRow>

      <ViewTabs<DeliveryFilter> label="Situação das entregas" value={status} onChange={pick} tabs={tabs} panelId="dl-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {summary && <ResultCount>{count(total)} {total === 1 ? "entrega" : "entregas"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar entrega" placeholder="E-mail, produto, vendedor ou código da compra" value={search} onChange={setSearch} />
      </Toolbar>

      <div id="dl-lista" role="tabpanel" aria-label="Lista de entregas">
        <DataTable<Delivery>
          caption="Entregas do checkout"
          columns={columns}
          rows={items}
          rowKey={(d) => d.id}
          onRowClick={(d) => { setHeld(d); setOpenId(d.id); }}
          rowLabel={deliveryRowLabel}
          rowTone={(d) => (deliveryState(d).key === "failed" ? "bad" : undefined)}
          cardMeta={deliveryCardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar as entregas.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={PackageCheck} title="Nenhuma entrega aqui"
            text={filtersActive ? "Nenhuma entrega bate com esses filtros." : "Quando uma compra de produto com curso for paga, a liberação do acesso aparece aqui."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="entregas" />}
        />
      </div>

      <DeliverySheet delivery={open} onClose={() => setOpenId(null)} ctx={ctx} />
      <SaleSheet id={saleId} onClose={() => setSaleId(null)} />
      <SellerSheet userId={sellerId} onClose={() => setSellerId(null)} />
      {sensitive.dialog}
    </AdminPage>
  );
}
