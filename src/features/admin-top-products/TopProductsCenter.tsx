import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BarChart3, Download } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, MoneyCell, Notice, Pager, ResultCount, SearchInput, Segmented, Stat, StatRow, StatusBadge, Toolbar, count, money,
  type BadgeSpec, type Column, type InfoItem,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { dateKey } from "@/features/admin-finance/overviewModel";
import { ItemCell, NumCell, kitTone, plural } from "@/features/admin-products/catalog";
import { ProductSheet } from "@/features/admin-products/ProductSheet";
import { CLASS_INFO } from "@/features/admin-products/productsModel";
import { friendlyError } from "@/lib/friendlyError";
import { PAGE_SIZE, SORT_NOTE, SORT_PILLS, approval, issueParts, parseTopProducts, pct, productStateLabel, share, ticket, topProductsCSV, type SortKey, type TopProduct } from "./topProductsModel";

type Money = (v: number) => string;
export interface TopProductsProps { dateRange: { from: Date; to: Date }; fmtCurrency?: Money }

const EXPORT_SIZE = 100;
const EXPORT_PAGES = 20;
const dm = (key: string) => key.split("-").reverse().join("/");

async function fetchRanking(from: string, to: string, sort: SortKey, search: string, page: number, size: number) {
  const { data, error } = await supabase.rpc("get_admin_top_products" as never, { _from: from, _to: to, _search: search || null, _sort: sort, _page: page, _page_size: size } as never);
  if (error) throw error;
  return parseTopProducts(data);
}

/** Ranking de produtos do período escolhido no cabeçalho. Tudo calculado no servidor, em dias de São Paulo. */
export default function TopProductsCenter({ dateRange }: TopProductsProps) {
  const from = dateKey(dateRange.from), to = dateKey(dateRange.to);
  const [sort, setSort] = useState<SortKey>("gross");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<TopProduct | null>(null);
  const [exporting, setExporting] = useState(false);

  // trocar o período volta para a primeira página e mantém busca e ordenação (antes a tela inteira remontava)
  useEffect(() => { setPage(1); }, [from, to]);

  const q = useQuery({
    queryKey: ["admin-top-products", from, to, sort, debounced, page],
    staleTime: 60_000,
    queryFn: () => fetchRanking(from, to, sort, debounced, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  });

  const data = q.data;
  const items = data?.items ?? [];
  const s = data?.summary;
  const totalGross = s?.gross ?? 0;
  const searching = !!debounced;
  const periodText = from === to ? `em ${dm(from)}` : `de ${dm(from)} a ${dm(to)}`;
  const dash = q.isError ? "Indisponível" : "Carregando";

  const badge: BadgeSpec | null = q.isError ? { tone: "bad", label: "Não foi possível carregar" }
    : !s ? null
      : s.sales === 0 ? { tone: "neutral", label: "Nenhuma venda no período" }
        : { tone: "neutral", label: `${plural(s.sales, "venda", "vendas")} em ${plural(s.selling, "produto", "produtos")}` };

  const exportAll = async () => {
    if (!data || data.total === 0) { toast.error("Não há produtos para exportar neste período."); return; }
    setExporting(true);
    try {
      const rows: TopProduct[] = [];
      const pages = Math.min(EXPORT_PAGES, Math.ceil(data.total / EXPORT_SIZE));
      for (let pg = 1; pg <= pages; pg++) {
        const res = await fetchRanking(from, to, sort, debounced, pg, EXPORT_SIZE);
        rows.push(...res.items);
        if (res.items.length < EXPORT_SIZE) break;
      }
      const csv = topProductsCSV(rows, from, to, totalGross);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url; a.download = `ranking-produtos-${from}-${to}.csv`; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (rows.length < data.total) toast.warning(`${count(rows.length)} de ${count(data.total)} produtos exportados (limite de ${count(EXPORT_SIZE * EXPORT_PAGES)}). Estreite o período ou a busca para o resto.`);
      else toast.success(`${plural(rows.length, "produto exportado", "produtos exportados")}.`);
    } catch (e) {
      toast.error("Não foi possível exportar. Nada foi baixado.", { description: friendlyError(e, "Tente de novo em instantes.") });
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<Column<TopProduct>[]>(() => {
    const cols: Column<TopProduct>[] = [
      {
        key: "product", header: "Posição e produto", cell: (p) => (
          <span className="cat-ranked">
            {/* a posição é a do ranking inteiro (rodada 5): continua certa com a busca aberta */}
            <span className="cat-rank" data-top={p.rank <= 3 ? "true" : undefined}>{p.rank}º</span>
            <ItemCell url={p.image_url} name={p.name} sub={p.seller_name} />
          </span>
        ),
      },
      {
        key: "state", header: "Situação", card: "hide", cell: (p) => {
          const st = productStateLabel(p);
          return (
            <span className="cat-state-tags">
              <StatusBadge tone={p.deleted ? "bad" : st ? "warn" : "good"}>{st ?? "No ar"}</StatusBadge>
              {p.classification !== "white" && <StatusBadge tone={kitTone(CLASS_INFO[p.classification].tone)}>{CLASS_INFO[p.classification].label}</StatusBadge>}
            </span>
          );
        },
      },
      { key: "sales", header: "Vendas", align: "end", cell: (p) => <NumCell value={count(p.sales)} sub={p.buyers > 0 ? plural(p.buyers, "comprador", "compradores") : undefined} /> },
      { key: "gross", header: "Faturamento", align: "end", card: "aside", cell: (p) => <MoneyCell value={money(p.gross)} sub={`${pct(share(p.gross, totalGross))} do total`} /> },
      { key: "approval", header: "Aprovação", align: "end", cell: (p) => <NumCell value={pct(approval(p))} sub={`de ${plural(p.attempts, "tentativa", "tentativas")}`} /> },
      {
        key: "issues", header: "Contestações", align: "end", cell: (p) => {
          const parts = issueParts(p);
          return parts.length === 0
            ? <NumCell value="Nenhuma" tone="soft" />
            : <NumCell value={parts[0]} tone={p.chargebacks > 0 ? "bad" : p.disputed > 0 ? "warn" : undefined} sub={parts.length > 1 ? parts.slice(1).join(", ") : undefined} />;
        },
      },
    ];
    return cols;
  }, [totalGross]);

  const period = open ? {
    title: `No período (${from === to ? dm(from) : `${dm(from)} a ${dm(to)}`})`,
    items: [
      { label: "Posição no ranking", value: `${open.rank}º por ${SORT_PILLS.find((o) => o.value === sort)?.label.toLowerCase()}` },
      { label: "Vendas pagas", value: `${count(open.sales)} de ${plural(open.attempts, "tentativa", "tentativas")}`, strong: true },
      { label: "Compradores", value: count(open.buyers) },
      { label: "Faturamento", value: money(open.gross) },
      { label: "Líquido do seller", value: money(open.net) },
      { label: "Taxas", value: money(open.fees) },
      { label: "Ticket médio", value: money(ticket(open)) },
      { label: "Aprovação", value: pct(approval(open)) },
      { label: "Reembolsos", value: `${count(open.refunds)}, ${money(open.refunded)}`, tone: "warn", hidden: open.refunds === 0 },
      { label: "Chargebacks", value: `${count(open.chargebacks)}, ${money(open.chargeback_amount)}`, tone: "bad", hidden: open.chargebacks === 0 },
      { label: "Em disputa", value: `${count(open.disputed)}, ${money(open.disputed_amount)}`, tone: "warn", hidden: open.disputed === 0 },
      { label: "Parte do faturamento", value: pct(share(open.gross, totalGross)) },
    ] as InfoItem[],
  } : null;

  return (
    <AdminPage
      title="Ranking de produtos"
      description={`Quais produtos mais venderam ${periodText}, no horário de Brasília.`}
      badge={badge}
      actions={<AdminButton variant="primary" icon={Download} busy={exporting} disabled={q.isError || !data || data.total === 0} onClick={() => void exportAll()}>{exporting ? "Exportando" : "Exportar CSV"}</AdminButton>}
    >
      <StatRow cols={4} label="Números do período">
        <Stat label="Faturamento" value={s ? money(s.gross) : "—"} hint={s ? `${money(s.net)} líquido` : dash} />
        <Stat label="Vendas pagas" value={s ? count(s.sales) : "—"} hint={s ? `Ticket médio de ${money(s.sales ? s.gross / s.sales : 0)}` : dash} />
        <Stat label="Reembolsos" value={s ? count(s.refunds) : "—"} tone={s && s.refunds > 0 ? "warn" : "neutral"} hint={s ? (s.refunds > 0 ? `${money(s.refunded)} devolvidos` : "Nenhum no período") : dash} />
        <Stat label="Chargebacks" value={s ? count(s.chargebacks) : "—"} tone={s && s.chargebacks > 0 ? "bad" : "neutral"} hint={s ? (s.chargebacks > 0 ? `${money(s.chargeback_amount)} contestados` : "Nenhum no período") : dash} />
      </StatRow>

      {data && !q.isError && (
        <Notice tone="info" details={<>
          <p>Os números de cima somam todos os produtos do período, sem depender da busca, e a posição de cada produto é a do ranking inteiro. Conta como venda o que está pago, inclusive com reembolso parcial ou em disputa (até perder a disputa). Reembolso conta o valor devolvido, parcial ou inteiro, e chargeback pelo status atual da venda.{s && s.disputed > 0 ? ` ${plural(s.disputed, "venda está", "vendas estão")} em disputa agora, ${money(s.disputed_amount)}.` : ""} Vendas simuladas ficam de fora.</p>
          <p style={{ marginTop: 6 }}>Aprovação é a parte das tentativas que chegou a ser paga, inclusive as que depois foram reembolsadas ou contestadas.{data.generatedAt ? ` Consultado às ${new Date(data.generatedAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}.` : ""}</p>
        </>}>
          {s && s.without_sales > 0
            ? `${plural(s.without_sales, "produto teve", "produtos tiveram")} tentativas e nenhuma paga no período e ${s.without_sales === 1 ? "fica" : "ficam"} fora do ranking.`
            : "Só entram no ranking produtos com pelo menos uma tentativa paga no período, mesmo que depois reembolsada ou contestada."}
        </Notice>
      )}

      <Toolbar end={q.data && <ResultCount>{plural(q.data.total, "produto", "produtos")}</ResultCount>}>
        <SearchInput label="Buscar no ranking" placeholder="Produto, seller, e-mail ou código" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <Segmented<SortKey> label="Ordenar o ranking" value={sort} onChange={(v) => { setSort(v); setPage(1); }} options={SORT_PILLS} />
      </Toolbar>

      <div role="region" aria-label="Ranking">
        <DataTable<TopProduct>
          caption={`Ranking de produtos, ${SORT_NOTE[sort].toLowerCase()}`}
          columns={columns}
          rows={items}
          rowKey={(p) => p.product_id}
          onRowClick={setOpen}
          rowLabel={(p) => `Abrir ${p.name}, de ${p.seller_name}`}
          cardMeta={(p) => <><StatusBadge tone={p.deleted ? "bad" : productStateLabel(p) ? "warn" : "good"}>{productStateLabel(p) ?? "No ar"}</StatusBadge></>}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar o ranking.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={BarChart3} title={searching ? "Nenhum produto aqui" : "Nenhuma venda no período"}
            text={searching ? "Nenhum produto com venda no período bate com essa busca." : "Quando um produto vender nesse período, ele entra no ranking. Troque o período no cabeçalho para ver outros dias."}
            action={searching ? { label: "Limpar busca", onClick: () => setSearch("") } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} busy={q.isFetching} noun="produtos" />}
        />
      </div>

      <ProductSheet id={open?.product_id ?? null} onClose={() => setOpen(null)} initialView="sales" period={period}
        seed={open ? { name: open.name, seller_name: open.seller_name, status: open.product_status, deleted_at: open.deleted ? "apagado" : null, created_at: "" } : null} />
    </AdminPage>
  );
}
