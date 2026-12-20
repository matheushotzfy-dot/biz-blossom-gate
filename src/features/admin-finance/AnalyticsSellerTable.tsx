import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import {
  AdminButton, DataTable, EmptyState, FilterSelect, IdentityCell, MoneyCell, Pager, ResultCount, SearchInput, Segmented, StatusBadge, Toolbar,
  count, money, percent, type Column,
} from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { SellerSheet } from "./SellerSheet";
import { occurrencesText, plural } from "./sellersModel";
import { sellerSituation, type AnalyticsFilters, type AnalyticsSellersPage, type AnalyticsSeller, type AnalyticsSort } from "./analyticsModel";

const SORTS: { value: AnalyticsSort; label: string }[] = [
  { value: "volume", label: "Maior volume" }, { value: "sales", label: "Mais vendas" }, { value: "risk", label: "Mais ocorrências" }, { value: "newest", label: "Mais recentes" },
];

const columns: Column<AnalyticsSeller>[] = [
  { key: "seller", header: "Seller", cell: (s) => <IdentityCell primary={s.name} secondary={s.email} /> },
  { key: "state", header: "Situação", card: "hide", cell: (s) => { const st = sellerSituation(s); return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>; } },
  { key: "sales", header: "Vendas", align: "end", cell: (s) => <MoneyCell value={count(s.sales)} sub={plural(s.clients, "cliente", "clientes")} /> },
  { key: "volume", header: "Movimentado", align: "end", card: "aside", cell: (s) => <MoneyCell value={money(s.volume)} sub={`Ticket ${money(s.sales ? s.volume / s.sales : 0)}`} /> },
  { key: "conv", header: "Conversão", align: "end", cell: (s) => <MoneyCell value={percent(s.attempts ? (s.sales / s.attempts) * 100 : 0)} sub={plural(s.attempts, "tentativa", "tentativas")} /> },
  {
    key: "result", header: "Resultado de taxas", align: "end", cell: (s) => {
      const r = s.fees - s.acquirer;
      return <MoneyCell value={money(r)} tone={r < 0 ? "bad" : undefined} sub={s.acquirer > 0 ? `Adquirente ${money(s.acquirer)}` : `Taxas ${money(s.fees)}`} />;
    },
  },
  {
    key: "risk", header: "Ocorrências", align: "end", cell: (s) => {
      const text = occurrencesText(s);
      const amount = s.refund_amount + s.chargeback_amount + s.med_amount;
      const n = s.refunds + s.chargebacks + s.med;
      // o detalhe por tipo fica no título (passar o mouse) e na ficha do seller
      return text ? <span title={text}><MoneyCell value={money(amount)} tone="bad" sub={plural(n, "ocorrência", "ocorrências")} /></span> : <span style={{ color: "var(--au-soft)" }}>Nenhuma</span>;
    },
  },
];

export interface AnalyticsSellerTableProps {
  query: { data?: AnalyticsSellersPage; isPending: boolean; isFetching: boolean; isError: boolean; isPlaceholderData: boolean; error: unknown; refetch: () => unknown };
  filters: AnalyticsFilters;
  onFilters: (update: (f: AnalyticsFilters) => AnalyticsFilters) => void;
  /** Abre o Ranking de sellers (exporta CSV). */
  onRanking?: () => void;
}

/**
 * Desempenho de cada seller no período: busca (espera 300 ms), ordenação, "Só quem vendeu", página de 25 do
 * servidor. A linha abre a ficha completa do seller (a mesma de Sellers e do Ranking).
 */
export function AnalyticsSellerTable({ query, filters, onFilters, onRanking }: AnalyticsSellerTableProps) {
  const [search, setSearch] = useState(filters.search);
  const [open, setOpen] = useState<string | null>(null);
  const data = query.data;

  useEffect(() => {
    const t = window.setTimeout(() => { const term = search.trim().slice(0, 120); onFilters((f) => (f.search === term ? f : { ...f, search: term, page: 0 })); }, 300);
    return () => window.clearTimeout(t);
  }, [search, onFilters]);

  const change = (next: Partial<AnalyticsFilters>) => onFilters((f) => ({ ...f, ...next, page: 0 }));

  return (
    <>
      <Toolbar end={<>
        {data && <ResultCount>{plural(data.seller_count, "conta", "contas")}</ResultCount>}
        {onRanking && <AdminButton size="sm" onClick={onRanking}>Abrir ranking</AdminButton>}
      </>}>
        <SearchInput label="Buscar seller" placeholder="Nome, e-mail ou ID do seller" value={search} onChange={(v) => setSearch(v.slice(0, 120))} />
        <FilterSelect<AnalyticsSort> label="Ordenar sellers" value={filters.sort} onChange={(sort) => change({ sort })} options={SORTS} />
        <Segmented<"all" | "selling"> label="Quem aparece" value={filters.sellingOnly ? "selling" : "all"} onChange={(v) => change({ sellingOnly: v === "selling" })}
          options={[{ value: "all", label: "Todas as contas" }, { value: "selling", label: "Só quem vendeu" }]} />
      </Toolbar>
      <DataTable<AnalyticsSeller>
        caption="Desempenho de cada seller no período"
        columns={columns}
        rows={data?.sellers ?? []}
        rowKey={(s) => s.user_id}
        onRowClick={(s) => setOpen(s.user_id)}
        rowLabel={(s) => `Abrir ficha de ${s.name}`}
        cardMeta={(s) => { const st = sellerSituation(s); return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>; }}
        loading={query.isPending}
        stale={query.isPlaceholderData}
        error={query.isError && !query.isFetching ? { title: "Não foi possível carregar os sellers.", text: friendlyError(query.error, "Dado que falta não é zero. Tente de novo."), onRetry: () => void query.refetch() } : null}
        empty={<EmptyState icon={Users} title="Nenhum seller encontrado" text={filters.search ? "Nenhuma conta bate com essa busca neste período." : filters.sellingOnly ? "Ninguém vendeu neste período." : undefined} />}
        footer={<Pager page={filters.page + 1} pageSize={data?.page_size ?? 25} total={data?.seller_count ?? 0} onPage={(p) => onFilters((f) => ({ ...f, page: p - 1 }))} busy={query.isFetching} noun="contas" />}
      />
      <SellerSheet userId={open} onClose={() => setOpen(null)} />
    </>
  );
}
