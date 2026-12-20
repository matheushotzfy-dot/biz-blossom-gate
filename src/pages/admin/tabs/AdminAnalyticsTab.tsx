import { useState } from "react";
import { CreditCard, ShieldCheck } from "lucide-react";
import {
  AdminPage, DataTable, EmptyState, ErrorState, IdentityCell, InfoList, MoneyCell, Notice, Section, SkeletonRows, Stat, StatRow, ViewTabs,
  count, money, percent, useAdminShell, type Column,
} from "@/features/admin-ui";
import { useAnalytics } from "@/features/admin-finance/useAnalytics";
import { initialAnalyticsFilters, occurrences, type AnalyticsFilters, type AnalyticsSummaryData } from "@/features/admin-finance/analyticsModel";
import { AnalyticsActivity } from "@/features/admin-finance/AnalyticsActivity";
import { AnalyticsSellerTable } from "@/features/admin-finance/AnalyticsSellerTable";
import { OverviewCharts } from "@/features/admin-finance/OverviewCharts";
import { methodName } from "@/features/admin-finance/AdminOverviewMetrics";
import { dateKey, ratio, type OverviewMetrics } from "@/features/admin-finance/overviewModel";
import { plural } from "@/features/admin-finance/sellersModel";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import { friendlyError } from "@/lib/friendlyError";
import "@/features/admin-finance/commandCenter.css";

interface Props { dateRange: { from: Date; to: Date }; /** Mantido pela casca; a tela usa o formatador único do kit. */ fmtCurrency?: (value: number) => string }
type View = "sellers" | "daily" | "methods" | "risk";

export default function AdminAnalyticsTab(props: Props) {
  // trocar o período remonta a tela: filtros e página voltam ao começo
  return <AnalyticsContent key={`${dateKey(props.dateRange.from)}:${dateKey(props.dateRange.to)}`} {...props} />;
}

/**
 * Análises: relatório do período. Sellers (lista com a ficha completa), atividade e totais por dia, formas de
 * pagamento e ocorrências. Cada bloco desenha com a consulta de que depende: se uma falha, a outra continua.
 * O resumo (`get_admin_analytics_summary`) só é lido quando o período muda; a lista de sellers
 * (`get_admin_analytics_sellers_page`) é a única leitura refeita ao buscar, paginar, ordenar ou filtrar.
 */
function AnalyticsContent({ dateRange }: Props) {
  const shell = useAdminShell();
  const [view, setView] = useState<View>("sellers");
  const [filters, setFilters] = useState<AnalyticsFilters>(initialAnalyticsFilters);
  const { summary: details, sellers, overview } = useAnalytics(dateRange, filters);
  const d = details.data;
  const s = d?.summary;
  const today = dateKey(todayInSaoPaulo());
  const onlyToday = dateKey(dateRange.from) === today && dateKey(dateRange.to) === today;
  const wait = details.isError && !d ? "Não carregou" : "Carregando";
  const occ = s ? occurrences(s) : null;

  return (
    <AdminPage title="Análises" description="Sellers, clientes e ocorrências do período. Só vendas reais, dias de Brasília.">
      <StatRow cols={onlyToday ? 4 : 5} label="Sellers e clientes no período">
        <Stat label="Sellers vendendo" value={s ? count(s.selling_sellers) : "—"} hint={s ? `De ${count(s.active_sellers)} ativas e ${count(s.registered_sellers)} cadastradas` : wait} />
        {!onlyToday && <Stat label="Vendendo hoje" value={s ? count(s.selling_today) : "—"} hint={s ? "Hoje em Brasília, fora do período" : wait} />}
        <Stat label="Clientes únicos" value={s ? count(s.clients) : "—"}
          hint={s ? `${count(s.repeat_clients)} recorrentes (${percent(ratio(s.repeat_clients, s.clients))})${s.unidentified_sales ? `; ${`${count(s.unidentified_sales)} sem e-mail`}` : ""}` : wait} />
        <Stat label="Novos cadastros" value={s ? count(s.new_registrations) : "—"} hint={s ? "Contas de sellers criadas no período" : wait} />
        <Stat label="Ocorrências" value={occ ? count(occ.count) : "—"} tone={occ?.count ? "warn" : "neutral"}
          hint={occ ? (occ.count ? `${money(occ.amount)} em reembolsos, chargebacks e MED` : "Nenhum reembolso, chargeback ou MED") : wait}
          onClick={() => setView("risk")} actionLabel="Ver ocorrências" />
      </StatRow>

      {details.isError && !details.isFetching && (
        <Notice tone={d ? "warn" : "bad"} action={{ label: "Tentar de novo", onClick: () => void details.refetch() }}>
          {d ? "Não foi possível atualizar os números de sellers e clientes. Os que aparecem são da última leitura." : "Os números de sellers e clientes não carregaram. Dado que falta não é zero."}
        </Notice>
      )}

      <div>
        <ViewTabs<View> label="Assuntos das análises" value={view} onChange={setView} panelId="an-panel"
          tabs={[
            { value: "sellers", label: "Sellers", count: sellers.data ? sellers.data.seller_count : null },
            { value: "daily", label: "Por dia" },
            { value: "methods", label: "Formas de pagamento" },
            { value: "risk", label: "Ocorrências", count: occ ? occ.count : null },
          ]} />
        <div id="an-panel" role="tabpanel" className="cc-panel" style={{ marginTop: 16, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
          {view === "sellers" && <AnalyticsSellerTable query={sellers} filters={filters} onFilters={setFilters} onRanking={shell.navigate ? () => shell.navigate?.("top-sellers") : undefined} />}
          {view === "daily" && <DailyView overview={overview} details={details} />}
          {view === "methods" && <MethodsView overview={overview} />}
          {view === "risk" && <RiskView data={d} loading={details.isPending} failed={details.isError && !d} onRetry={() => void details.refetch()} onOpen={shell.navigate} />}
        </div>
      </div>
    </AdminPage>
  );
}

type OverviewQuery = { data?: OverviewMetrics; isPending: boolean; isError: boolean; isFetching: boolean; error: unknown; refetch: () => unknown };
type DetailsQuery = { data?: AnalyticsSummaryData; isPending: boolean; isError: boolean; isFetching: boolean; error: unknown; refetch: () => unknown };

const loadError = (q: OverviewQuery | DetailsQuery, title: string) => (
  <div className="au-table-wrap"><ErrorState title={title} text={friendlyError(q.error, "Dado que falta não é zero. Tente de novo.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
);

/** Totais do período, o volume por dia (por hora num dia só), taxas x custo e a atividade de sellers e clientes. */
function DailyView({ overview, details }: { overview: OverviewQuery; details: DetailsQuery }) {
  const m = overview.data?.summary;
  const s = details.data?.summary;
  const wait = overview.isError ? "Não carregou" : "Carregando";
  return (
    <>
      <StatRow cols={6} label="Totais de venda do período">
        <Stat label="Volume pago" value={m ? money(m.gross) : "—"} hint={m ? `${plural(m.sales, "venda paga", "vendas pagas")}, ticket ${money(m.sales ? m.gross / m.sales : 0)}` : wait} />
        <Stat label="Conversão" value={m ? percent(ratio(m.sales, m.attempts)) : "—"} hint={m ? `De ${plural(m.attempts, "tentativa", "tentativas")}` : wait} />
        <Stat label="Taxas arrecadadas" value={m ? money(m.fees) : "—"} hint={m ? "Cobradas dos sellers" : wait} />
        <Stat label="Custo das adquirentes" value={m ? money(m.acquirer) : "—"} hint={m ? "Pago às adquirentes" : wait} />
        <Stat label="Resultado de taxas" value={m ? money(m.profit) : "—"} tone={m && m.profit < 0 ? "bad" : "neutral"} hint={m ? "Sem despesas nem impostos" : wait} />
        <Stat label="Recusas e expirações" value={s ? count(s.failed_transactions) : "—"} hint={s ? `${plural(s.pending_transactions, "tentativa ainda pendente", "tentativas ainda pendentes")}` : details.isError ? "Não carregou" : "Carregando"} />
      </StatRow>
      {overview.data ? <OverviewCharts data={overview.data} />
        : overview.isError ? loadError(overview, "Não foi possível carregar os gráficos de venda.")
          : <Section boxed title="Volume do período"><SkeletonRows rows={4} /></Section>}
      {details.data ? <AnalyticsActivity daily={details.data.daily} />
        : details.isError ? loadError(details, "Não foi possível carregar a atividade por dia.")
          : <Section boxed title="Atividade por dia"><SkeletonRows rows={4} /></Section>}
    </>
  );
}

type Method = OverviewMetrics["methods"][number];
const methodColumns: Column<Method>[] = [
  { key: "m", header: "Forma de pagamento", cell: (r) => <b style={{ fontWeight: 600 }}>{methodName(r.method)}</b> },
  { key: "t", header: "Tentativas", align: "end", tabular: true, cell: (r) => count(r.total) },
  { key: "s", header: "Vendas pagas", align: "end", tabular: true, cell: (r) => count(r.sales) },
  { key: "c", header: "Conversão", align: "end", tabular: true, cell: (r) => percent(ratio(r.sales, r.total)) },
  { key: "g", header: "Movimentado", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.gross)} /> },
];

function MethodsView({ overview }: { overview: OverviewQuery }) {
  return (
    <DataTable<Method>
      caption="Pagamentos por forma de pagamento" columns={methodColumns} rows={overview.data?.methods ?? []} rowKey={(r) => r.method}
      loading={overview.isPending}
      error={overview.isError ? { title: "Não foi possível carregar as formas de pagamento.", text: friendlyError(overview.error, "Dado que falta não é zero. Tente de novo."), onRetry: () => void overview.refetch(), retrying: overview.isFetching } : null}
      empty={<EmptyState icon={CreditCard} title="Nenhuma cobrança neste período" text="As formas de pagamento aparecem aqui quando houver venda real." />}
      footer={<span className="au-pager-text">Conversão: vendas pagas sobre as tentativas de cada forma.</span>}
    />
  );
}

interface RiskRow { id: string; label: string; count: number; amount: number; by: string; tab: string }

/** Reembolsos, chargebacks e MED do período (a linha abre Disputas filtrada) e o que está parado agora. */
function RiskView({ data, loading, failed, onRetry, onOpen }: { data?: AnalyticsSummaryData; loading: boolean; failed: boolean; onRetry: () => void; onOpen?: (tab: string) => void }) {
  const s = data?.summary;
  const rows: RiskRow[] = s ? [
    { id: "refunds", label: "Reembolsos efetivados", count: s.refunds, amount: s.refund_amount, by: "Pela data em que a devolução foi confirmada", tab: "refunds" },
    { id: "chargebacks", label: "Chargebacks", count: s.chargebacks, amount: s.chargeback_amount, by: "Pela data de abertura", tab: "chargeback" },
    { id: "med", label: "MED Pix e pré-MED", count: s.med, amount: s.med_amount, by: "Pela data de abertura; é reclamação, não perda confirmada", tab: "disputes" },
  ] : [];
  const columns: Column<RiskRow>[] = [
    { key: "what", header: "Ocorrência", cell: (r) => <IdentityCell primary={r.label} secondary={r.by} /> },
    { key: "n", header: "Quantidade", align: "end", tabular: true, width: 120, cell: (r) => count(r.count) },
    { key: "v", header: "Valor", align: "end", width: 160, card: "aside", cell: (r) => <MoneyCell value={money(r.amount)} tone={r.count ? "bad" : "soft"} /> },
  ];
  const o = data?.operations;
  return (
    <>
      <DataTable<RiskRow>
        caption="Ocorrências do período" columns={columns} rows={rows} rowKey={(r) => r.id}
        onRowClick={onOpen ? (r) => onOpen(r.tab) : undefined} rowLabel={(r) => `Abrir ${r.label.toLowerCase()} em Disputas`}
        loading={loading} error={failed ? { title: "Não foi possível carregar as ocorrências.", text: "Dado que falta não é zero. Tente de novo.", onRetry } : null}
        empty={<EmptyState icon={ShieldCheck} title="Sem dados de ocorrência" />}
      />
      {o && (
        <Section boxed title="Agora, fora do período" description="O que está parado neste momento e não muda com o período.">
          <InfoList items={[
            { label: "Saldo congelado", value: plural(o.frozen_sellers, "conta", "contas"), tone: o.frozen_sellers ? "warn" : undefined },
            { label: "Reembolsos a aprovar", value: o.pending_refunds ? `${count(o.pending_refunds)}, ${money(o.refunds_reserved)} já descontados dos sellers` : "Nenhum" },
          ]} />
        </Section>
      )}
    </>
  );
}
