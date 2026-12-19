import { useCallback, useEffect, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { CreditCard, Download } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, Notice, ResultCount, SearchInput, SellerFilter, Stat, StatRow, Toolbar, ViewTabs,
  count, money, type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { usePeople } from "@/features/admin-finance/usePeople";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { txCardMeta, txColumns, txRowLabel } from "@/features/admin-transactions/TransactionRows";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import {
  CHARGEBACK_ALERT_PCT, EXPORT_PAGE, PAGE_SIZE, approvalRate, chargebackRate, exportPlan, paidCount, parsePage, pct, transactionsCsv, txRowTone, uniqueById,
  type StatusKey, type Tx, type TxPage,
} from "@/features/admin-transactions/transactionsModel";
import { friendlyError } from "@/lib/friendlyError";

interface Props {
  profiles: Tables<"profiles">[];
  products: Tables<"products">[];
  dateRange: { from: Date; to: Date };
  /** Só para quem pode abrir as outras telas (MED Pix, Chargeback, Reembolsos). */
  onNavigate?: (tab: string) => void;
}

interface Filters { status: StatusKey; method: string; seller: string; search: string }
type Method = "all" | "pix" | "credit_card" | "boleto";

const METHODS: { value: Method; label: string }[] = [
  { value: "all", label: "Todos os métodos" }, { value: "pix", label: "Pix" }, { value: "credit_card", label: "Cartão" }, { value: "boleto", label: "Boleto" },
];

async function fetchPage(from: string, to: string, f: Filters, page: number, size: number): Promise<TxPage> {
  const { data, error } = await supabase.rpc("get_admin_transactions_page" as never, {
    _from: from, _to: to, _page: page, _page_size: size, _status: f.status, _method: f.method,
    _seller_id: f.seller || null, _search: f.search.trim() || null,
  } as never);
  if (error) throw error;
  return parsePage(data);
}

/** Transações: todas as vendas do período, com filtros, números do período inteiro e a ficha da venda. */
export default function AdminTransactionsTab({ profiles, products, dateRange, onNavigate }: Props) {
  const [status, setStatus] = useState<StatusKey>("all");
  const [method, setMethod] = useState<Method>("all");
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<Tx | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const fromIso = dateRange.from.toISOString();
  const toIso = dateRange.to.toISOString();
  const filters = useMemo<Filters>(() => ({ status, method, seller: seller?.user_id ?? "", search: debounced }), [status, method, seller, debounced]);

  const q = useInfiniteQuery({
    queryKey: ["admin-tx", fromIso, toIso, filters],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchPage(fromIso, toIso, filters, pageParam, PAGE_SIZE),
    getNextPageParam: (last, all) => (all.reduce((n, p) => n + p.items.length, 0) < last.total && last.items.length > 0 ? all.length + 1 : undefined),
    placeholderData: keepPreviousData,
  });
  const pages = q.data?.pages ?? [];
  const items = useMemo(() => uniqueById(pages.flatMap((p) => p.items)), [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const matching = pages[0]?.total ?? 0;
  const summary = pages[0]?.summary;

  /* Nomes de seller e de produto: o que a casca não carregou é buscado sob demanda. */
  const { nameOf, emailOf, lookupFailed, retry: retryPeople } = usePeople(profiles, useMemo(() => items.map((t) => t.user_id), [items]));
  const knownProducts = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const missingProducts = useMemo(() => [...new Set(items.map((t) => t.product_id).filter((id): id is string => !!id && !knownProducts.has(id)))].sort().slice(0, 100), [items, knownProducts]);
  const extraProducts = useQuery({
    queryKey: ["admin-tx-products", missingProducts.join(",")],
    enabled: missingProducts.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("products").select("id, name").in("id", missingProducts);
      if (error) throw error;
      return (data ?? []) as { id: string; name: string }[];
    },
  });
  const productOf = useCallback((id: string | null) => {
    if (!id) return "Sem produto";
    return knownProducts.get(id) ?? extraProducts.data?.find((p) => p.id === id)?.name ?? `Produto ${id.slice(0, 8)}`;
  }, [knownProducts, extraProducts.data]);

  const columns = useMemo(() => txColumns({ nameOf: (id) => nameOf(id), productOf }), [nameOf, productOf]);

  const filtersActive = status !== "all" || method !== "all" || !!seller || !!search.trim();
  const clearFilters = () => { setStatus("all"); setMethod("all"); setSeller(null); setSearch(""); setDebounced(""); };

  const cbRate = summary ? chargebackRate(summary) : 0;
  const badge: BadgeSpec | null = !summary ? (q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : cbRate >= CHARGEBACK_ALERT_PCT ? { tone: "bad", label: `Chargeback em ${pct(cbRate, 2)}, acima de ${CHARGEBACK_ALERT_PCT}%`, pulse: true }
      : summary.chargeback > 0 ? { tone: "warn", label: `${summary.chargeback} ${summary.chargeback === 1 ? "chargeback" : "chargebacks"} no período` }
        : null;

  /* Exportação: busca TODAS as linhas do filtro (até o limite), não só as que estão na tela. */
  const exportCsv = async () => {
    if (matching === 0) { toast.error("Não há transações para exportar."); return; }
    const plan = exportPlan(matching);
    setExporting(true);
    try {
      const rows: Tx[] = [];
      for (let page = 1; page <= plan.pages; page++) {
        const res = await fetchPage(fromIso, toIso, filters, page, EXPORT_PAGE);
        rows.push(...res.items);
        if (res.items.length === 0) break;
      }
      const unique = uniqueById(rows).slice(0, plan.count);
      const names = new Map<string, string>();
      for (const t of unique) if (!names.has(t.user_id)) names.set(t.user_id, nameOf(t.user_id));
      const csv = transactionsCsv(unique, (id) => names.get(id) ?? "", productOf);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url; a.download = `transacoes-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      URL.revokeObjectURL(url);
      const n = unique.length;
      if (plan.truncated) toast.warning(`${count(n)} de ${count(matching)} transações exportadas (limite de ${count(plan.count)}). Estreite o período ou os filtros para o resto.`);
      else toast.success(`${count(n)} ${n === 1 ? "transação exportada" : "transações exportadas"}.`);
    } catch (e) {
      toast.error("Não foi possível exportar. Nada foi baixado.", { description: friendlyError(e, "Tente de novo em instantes.") });
    } finally {
      setExporting(false);
    }
  };

  const tabs: ViewTab<StatusKey>[] = [
    { value: "all", label: "Tudo", count: summary?.total },
    { value: "completed", label: "Aprovadas", count: summary?.approved },
    { value: "pending", label: "Pendentes", count: summary?.pending },
    { value: "failed", label: "Recusadas e expiradas", count: summary?.failed },
    { value: "refunded", label: "Reembolsadas", count: summary?.refunded },
    { value: "chargeback", label: "Chargebacks", count: summary?.chargeback },
  ];
  const dash = q.isError ? "Indisponível" : "Carregando";

  return (
    <AdminPage
      title="Transações"
      description="Todas as vendas do período. Os números somam o período inteiro, com os filtros aplicados."
      badge={badge}
      refresh={{ onRefresh: () => void q.refetch(), busy: q.isFetching && !q.isFetchingNextPage }}
      actions={<AdminButton variant="primary" icon={Download} busy={exporting} disabled={q.isError} onClick={() => void exportCsv()}>{exporting ? "Exportando" : "Exportar CSV"}</AdminButton>}
    >
      <StatRow cols={4}>
        <Stat label="Volume aprovado" value={summary ? money(summary.gross) : "—"} hint={summary ? `${count(summary.approved)} ${summary.approved === 1 ? "venda aprovada" : "vendas aprovadas"}` : dash} />
        <Stat label="Líquido dos sellers" value={summary ? money(summary.net) : "—"} hint={summary ? `Taxas de ${money(summary.fees)}` : dash} />
        <Stat label="Aprovação" value={summary ? pct(approvalRate(summary)) : "—"} hint={summary ? `${count(paidCount(summary))} pagas de ${count(summary.total)} tentativas` : dash} />
        <Stat label="Chargeback" value={summary ? pct(cbRate, 2) : "—"} hint={summary ? `${count(summary.chargeback)} ${summary.chargeback === 1 ? "chargeback" : "chargebacks"}` : dash} tone={cbRate >= CHARGEBACK_ALERT_PCT ? "bad" : "neutral"} />
      </StatRow>

      <ViewTabs<StatusKey> label="Situação das vendas" value={status} onChange={setStatus} tabs={tabs} panelId="tx-lista" />

      <Toolbar
        end={<>
          {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clearFilters}>Limpar filtros</AdminButton>}
          {summary && <ResultCount>{count(matching)} {matching === 1 ? "transação" : "transações"}</ResultCount>}
        </>}
      >
        <SearchInput label="Buscar transação" placeholder="Cliente, CPF, e-mail, seller ou código" value={search} onChange={setSearch} />
        <FilterSelect<Method> label="Filtrar por método" value={method} onChange={setMethod} options={METHODS} />
        <SellerFilter value={seller} onChange={setSeller} />
      </Toolbar>

      {(lookupFailed || extraProducts.isError) && (
        <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => { retryPeople(); void extraProducts.refetch(); } }}>Alguns nomes de seller ou de produto não carregaram.</Notice>
      )}

      <div id="tx-lista" role="tabpanel" aria-label="Lista de transações">
        <DataTable<Tx>
          caption="Transações do período"
          columns={columns}
          rows={items}
          rowKey={(t) => t.id}
          onRowClick={setSelected}
          rowLabel={txRowLabel}
          cardMeta={txCardMeta}
          rowTone={txRowTone}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar as transações.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={CreditCard} title="Nenhuma transação aqui"
            text={filtersActive ? "Nenhuma transação bate com esses filtros neste período." : "Ainda não houve transações neste período."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clearFilters } : undefined} />}
          footer={<>
            <span className="au-pager-text">Mostrando {count(items.length)} de {count(matching)}</span>
            {q.isFetchNextPageError && <span role="alert" className="au-pager-text" style={{ color: "var(--au-bad)" }}>Não foi possível carregar mais. Tente de novo.</span>}
            {q.hasNextPage && <AdminButton size="sm" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Carregar mais</AdminButton>}
          </>}
        />
      </div>

      <TransactionSheet tx={selected} onClose={() => setSelected(null)} sellerOf={(id) => ({ name: nameOf(id), email: emailOf(id) })} productOf={productOf} onNavigate={onNavigate} />
    </AdminPage>
  );
}
