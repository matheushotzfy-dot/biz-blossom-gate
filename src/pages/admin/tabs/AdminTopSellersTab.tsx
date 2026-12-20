import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Trophy } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, MoneyCell, Notice, Pager, ResultCount, SearchInput, Segmented, Stat, StatRow, Toolbar,
  count, money, percent, type Column,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { analyticsSchema, type AnalyticsFilters, type AnalyticsSeller, type AnalyticsSort } from "@/features/admin-finance/analyticsModel";
import { dateKey, overviewSchema } from "@/features/admin-finance/overviewModel";
import { occurrencesText, plural } from "@/features/admin-finance/sellersModel";
import { topSellersCSV } from "@/features/admin-finance/topSellersExport";
import { friendlyError } from "@/lib/friendlyError";

export interface AdminTopSellersProps { dateRange: { from: Date; to: Date }; fmtCurrency?: (value: number) => string }

type Sort = Exclude<AnalyticsSort, "newest">;
const SORTS: { value: Sort; label: string }[] = [{ value: "volume", label: "Maior volume" }, { value: "sales", label: "Mais vendas" }, { value: "risk", label: "Mais ocorrências" }];
type Ranked = AnalyticsSeller & { rank: number };

export default function AdminTopSellersTab(props: AdminTopSellersProps) {
  // trocar o período refaz o ranking e volta para a primeira página
  return <TopSellers key={`${dateKey(props.dateRange.from)}:${dateKey(props.dateRange.to)}`} {...props} />;
}

const columns: Column<Ranked>[] = [
  { key: "seller", header: "Seller", cell: (s) => <span className="ss-rank"><b>{s.rank}º</b><IdentityCell primary={s.name} secondary={s.email} /></span> },
  { key: "sales", header: "Vendas", align: "end", tabular: true, cell: (s) => <MoneyCell value={count(s.sales)} sub={plural(s.clients, "cliente", "clientes")} /> },
  { key: "volume", header: "Volume aprovado", align: "end", card: "aside", cell: (s) => <MoneyCell value={money(s.volume)} sub={`Ticket ${money(s.sales ? s.volume / s.sales : 0)}`} /> },
  { key: "conv", header: "Conversão", align: "end", tabular: true, cell: (s) => <MoneyCell value={percent(s.attempts ? (s.sales / s.attempts) * 100 : 0)} sub={plural(s.attempts, "tentativa", "tentativas")} /> },
  { key: "result", header: "Resultado das taxas", align: "end", cell: (s) => <MoneyCell value={money(s.fees - s.acquirer)} tone={s.fees - s.acquirer < 0 ? "bad" : undefined} sub={`Taxas ${money(s.fees)}`} /> },
  {
    key: "risk", header: "Ocorrências", align: "end", cell: (s) => {
      const text = occurrencesText(s);
      const n = s.med + s.chargebacks + s.refunds;
      return text ? <MoneyCell value={plural(n, "ocorrência", "ocorrências")} tone="bad" sub={text} /> : <span className="ss-soft">Nenhuma</span>;
    },
  },
];

/** Ranking de sellers: quem mais vendeu no período do cabeçalho. A linha abre a ficha completa do seller. */
function TopSellers({ dateRange }: AdminTopSellersProps) {
  const { user } = useAuth();
  const [filters, setFilters] = useState<AnalyticsFilters>({ page: 0, search: "", sellingOnly: true, sort: "volume" });
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const from = dateKey(dateRange.from), to = dateKey(dateRange.to);

  useEffect(() => {
    const t = window.setTimeout(() => { const term = search.trim().slice(0, 120); setFilters((f) => (f.search === term ? f : { ...f, search: term, page: 0 })); }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const details = useQuery({
    queryKey: ["admin-analytics-detail", user?.id, from, to, filters], enabled: !!user, staleTime: 60_000, retry: 1, placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const res = await supabase.rpc("get_admin_analytics_detail", { _from: from, _to: to, _page: filters.page, _search: filters.search, _selling_only: filters.sellingOnly, _sort: filters.sort }).abortSignal(signal);
      if (res.error) throw res.error;
      return analyticsSchema.parse(res.data);
    },
  });
  const overview = useQuery({
    queryKey: ["admin-analytics-overview", user?.id, from, to], enabled: !!user, staleTime: 60_000, retry: 1,
    queryFn: async ({ signal }) => {
      const res = await supabase.rpc("get_admin_overview_metrics", { _from: from, _to: to }).abortSignal(signal);
      if (res.error) throw res.error;
      return overviewSchema.parse(res.data);
    },
  });
  const data = details.data;
  const m = overview.data?.summary;
  const change = (next: Partial<AnalyticsFilters>) => setFilters((f) => ({ ...f, ...next, page: 0 }));
  const rows: Ranked[] = (data?.sellers ?? []).map((s, i) => ({ ...s, rank: (data?.page ?? 0) * (data?.page_size ?? 25) + i + 1 }));
  const dash = overview.isError ? "Indisponível" : "Carregando";

  const exportPage = () => {
    if (!data || !data.sellers.length) { toast.error("Não há sellers nesta página para exportar."); return; }
    const url = URL.createObjectURL(new Blob([topSellersCSV(data.sellers, from, to, data.page * data.page_size)], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url; a.download = `ranking-sellers-${from}-${to}-pagina-${data.page + 1}.csv`; a.click();
    URL.revokeObjectURL(url);
    toast.success(`${plural(data.sellers.length, "seller exportado", "sellers exportados")}.`);
  };

  return (
    <AdminPage title="Ranking de sellers" description="Quem mais vendeu no período, no horário de Brasília."
      actions={<AdminButton variant="primary" icon={Download} disabled={!data?.sellers.length || details.isError} onClick={exportPage}>Exportar CSV desta página</AdminButton>}>
      <StatRow cols={4} label="Totais da operação no período">
        <Stat label="Sellers vendendo" value={data ? count(data.summary.selling_sellers) : "—"} hint={data ? `De ${count(data.summary.registered_sellers)} contas` : details.isError ? "Indisponível" : "Carregando"} />
        <Stat label="Volume aprovado" value={m ? money(m.gross) : "—"} hint={m ? plural(m.sales, "venda paga", "vendas pagas") : dash} />
        <Stat label="Ticket médio" value={m ? money(m.sales ? m.gross / m.sales : 0) : "—"} hint={m ? "Volume dividido pelas vendas pagas" : dash} />
        <Stat label="Resultado das taxas" value={m ? money(m.fees - m.acquirer) : "—"} tone={m && m.fees - m.acquirer < 0 ? "bad" : "neutral"} hint={m ? `Taxas menos ${money(m.acquirer)} de adquirentes` : dash} />
      </StatRow>
      {overview.isError && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void overview.refetch() }}>Os totais do período não carregaram. Dado que falta não é zero.</Notice>}

      <Toolbar end={data ? <ResultCount>{plural(data.seller_count, "conta", "contas")}</ResultCount> : undefined}>
        <SearchInput label="Buscar seller no ranking" placeholder="Nome, e-mail ou ID" value={search} onChange={(v) => setSearch(v.slice(0, 120))} />
        <FilterSelect<Sort> label="Ordenar o ranking" value={filters.sort as Sort} onChange={(sort) => change({ sort })} options={SORTS} />
        <Segmented<"selling" | "all"> label="Quem entra no ranking" value={filters.sellingOnly ? "selling" : "all"} onChange={(v) => change({ sellingOnly: v === "selling" })}
          options={[{ value: "selling", label: "Só quem vendeu" }, { value: "all", label: "Todas as contas" }]} />
      </Toolbar>

      <DataTable<Ranked>
        caption="Ranking de sellers"
        columns={columns}
        rows={rows}
        rowKey={(s) => s.user_id}
        onRowClick={(s) => setOpen(s.user_id)}
        rowLabel={(s) => `Abrir ficha de ${s.name}`}
        loading={details.isPending}
        stale={details.isPlaceholderData}
        error={details.isError && !details.isFetching ? { title: "Não foi possível carregar o ranking.", text: friendlyError(details.error, "Dado que falta não é zero. Tente de novo."), onRetry: () => void details.refetch() } : null}
        empty={<EmptyState icon={Trophy} title="Ninguém no ranking" text={filters.search ? "Nenhuma conta bate com essa busca neste período." : "Ninguém vendeu neste período ainda."} />}
        footer={<Pager page={filters.page + 1} pageSize={data?.page_size ?? 25} total={data?.seller_count ?? 0} onPage={(p) => setFilters((f) => ({ ...f, page: p - 1 }))} busy={details.isFetching} noun="contas" />}
      />
      <SellerSheet userId={open} onClose={() => setOpen(null)} />
    </AdminPage>
  );
}
