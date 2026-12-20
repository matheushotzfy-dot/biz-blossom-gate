import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Receipt } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import {
  AdminButton, AdminPage, DataTable, EmptyState, ErrorState, FilterSelect, InfoList, MoneyCell, Notice, PeriodControl, Section, SellerFilter, SkeletonRows, Stat, StatRow,
  Toolbar, ViewTabs, count, money, percent, useAdminShell, type AdminRange, type Column,
} from "@/features/admin-ui";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { matchDatePreset, presetRange, type DatePresetId } from "@/pages/admin/adminNav";
import { friendlyError } from "@/lib/friendlyError";
import type { Tables } from "@/integrations/supabase/types";
import { FinancialChart, useFinancialSeries } from "./FinancialCharts";
import { SellerSheet } from "./SellerSheet";
import { dailyRows, methodRows, metricsCsv, noSales, outflowTotal, result, sellerRows, withdrawalsAllAcquirers, ymd, type Metrics, type TableRow } from "./financialMetricsModel";
import { rpcErrorMessage } from "./types";
import "./finMetrics.css";

/** O banco recusa períodos maiores que isso. */
export const MAX_RANGE_DAYS = 400;
const DAY_MS = 86_400_000;

/** Data civil de São Paulo (yyyy-mm-dd). Usar UTC faz "hoje" virar "amanhã" depois das 21h. */
export const brDay = (d: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** Valida o período e devolve o intervalo em ISO para as funções do banco. */
export function resolveRange(from: string, to: string): { error: string | null; s: string; e: string } {
  if (!from || !to) return { error: "Escolha a data inicial e a final.", s: "", e: "" };
  const s = new Date(`${from}T00:00:00-03:00`);
  const end = new Date(`${to}T00:00:00-03:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(end.getTime())) return { error: "Data inválida.", s: "", e: "" };
  if (end < s) return { error: "A data final precisa ser igual ou depois da inicial.", s: "", e: "" };
  const e = new Date(end.getTime() + DAY_MS);
  if (e.getTime() - s.getTime() > MAX_RANGE_DAYS * DAY_MS) return { error: `O período máximo é de ${MAX_RANGE_DAYS} dias.`, s: "", e: "" };
  return { error: null, s: s.toISOString(), e: e.toISOString() };
}

/** Intervalo do seletor (datas do calendário de São Paulo) para o que o banco recebe: do 00:00 do primeiro dia ao 00:00 do dia seguinte ao último, em -03:00. */
export const rangeToIso = (range: AdminRange) => resolveRange(ymd(range.from), ymd(range.to));

type View = "day" | "method" | "seller";
const VIEW_FIRST: Record<View, string> = { day: "Dia", method: "Forma de pagamento", seller: "Seller" };

/**
 * Período próprio da tela. Guarda o atalho, não as datas: com a tela aberta de um dia para o outro, "Hoje" passa a
 * ser o dia novo na próxima leitura (antes o atalho continuava aceso apontando para ontem).
 */
function useOwnPeriod(initial: DatePresetId = "30d") {
  const [state, setState] = useState<{ preset: DatePresetId | null; range: AdminRange | null }>({ preset: initial, range: null });
  const today = todayInSaoPaulo();
  const range = state.preset ? presetRange(state.preset, today) : state.range!;
  const onChange = (r: AdminRange) => { const p = matchDatePreset(r, todayInSaoPaulo()); setState(p ? { preset: p, range: null } : { preset: null, range: r }); };
  return { range, onChange };
}

/**
 * Métricas financeiras (corpo): os números, o gráfico, o extrato e a tabela do período, por seller e adquirente.
 * Também é usado pelo painel do sócio, sem o filtro de seller e sem a casca do admin.
 */
export function FinancialMetricsPanel({ allowSellerFilter = true }: { profiles?: Tables<"profiles">[]; allowSellerFilter?: boolean }) {
  const shell = useAdminShell();
  const own = useOwnPeriod();
  const period = shell.period ?? own;
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [acquirer, setAcquirer] = useState("all");
  const [view, setView] = useState<View>("day");
  const [openSeller, setOpenSeller] = useState<string | null>(null);

  const acqs = useQuery({
    queryKey: ["acq-basic"], staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_acquirers_basic");
      if (error) throw error;
      return data ?? [];
    },
  });

  const range = rangeToIso(period.range);
  const sellerId = allowSellerFilter ? seller?.user_id ?? "" : "";
  const acq = acquirer === "all" ? "" : acquirer;
  const byAcquirer = !!acq;

  const q = useQuery({
    queryKey: ["fin-metrics", range.s, range.e, sellerId, acquirer], staleTime: 30_000, enabled: !range.error,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_financial_metrics", { _from: range.s, _to: range.e, _seller: sellerId || undefined, _acquirer: acq || undefined });
      if (error) throw new Error(rpcErrorMessage(error));
      return data as unknown as Metrics;
    },
  });
  const series = useFinancialSeries(range.s, range.e, sellerId, acq, !range.error);

  const m = q.data;
  const empty = !!m && noSales(m);
  const res = m ? result(m, byAcquirer) : null;
  const dash = q.isError ? "Indisponível" : "Carregando";

  const rows: TableRow[] = useMemo(() => {
    if (view === "seller") return series.data ? sellerRows(series.data) : [];
    if (!m) return [];
    return view === "day" ? dailyRows(m) : methodRows(m);
  }, [view, m, series.data]);
  const tableQ = view === "seller" ? series : q;

  const columns: Column<TableRow>[] = [
    { key: "label", header: VIEW_FIRST[view], cell: (r) => <span style={{ fontWeight: 600 }}>{r.label}</span> },
    { key: "sales", header: "Vendas", align: "end", tabular: true, cell: (r) => count(r.sales) },
    { key: "gross", header: "Volume", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.gross)} /> },
    { key: "fees", header: "Taxas", align: "end", tabular: true, cell: (r) => money(r.fees) },
    ...(view === "seller" ? [] : [
      { key: "cost", header: "Custo da adquirente", align: "end" as const, tabular: true, cell: (r: TableRow) => money(r.cost ?? 0) },
      { key: "margin", header: "Margem de taxas", align: "end" as const, cell: (r: TableRow) => <MoneyCell value={money(r.margin ?? 0)} tone={(r.margin ?? 0) < 0 ? "bad" : undefined} /> },
    ]),
  ];

  const exportCsv = () => {
    if (rows.length === 0) { toast.error("Não há linhas para exportar nesta visão."); return; }
    const url = URL.createObjectURL(new Blob([metricsCsv(VIEW_FIRST[view], rows)], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url; a.download = `metricas-${view === "day" ? "por-dia" : view === "method" ? "por-forma" : "por-seller"}-${ymd(period.range.from)}-a-${ymd(period.range.to)}.csv`; a.click();
    URL.revokeObjectURL(url);
    toast.success(`${count(rows.length)} ${rows.length === 1 ? "linha exportada" : "linhas exportadas"}.`);
  };

  const acqOptions = [{ value: "all", label: "Todas as adquirentes" }, ...(acqs.data ?? []).map((a) => ({ value: a.id, label: a.name }))];
  // Saques não têm adquirente: com uma escolhida, os números de saque são de todas (o servidor diz em `scope`).
  const allNote = m && withdrawalsAllAcquirers(m, byAcquirer) ? " (todas as adquirentes)" : "";
  // Taxa de disputa: o servidor novo filtra pela adquirente; o antigo não.
  const disputeNote = byAcquirer && m && !m.scope ? " (todas as adquirentes)" : "";
  const scoped = !!m?.scope;

  return (
    <div className="au-page-body">
      <StatRow cols={4} label="Números do período">
        <Stat label="Total que passou" value={m ? money(m.totals.gross) : "—"} hint={m ? (empty ? "Nenhuma venda no período" : `${count(m.totals.count)} aprovadas de ${count(m.totals.all_count)} tentativas`) : dash} />
        <Stat label="Taxas que ficaram" value={m ? money(m.totals.platform_fee) : "—"} hint={m ? "Já sem a taxa devolvida em reembolso" : dash} />
        <Stat label={res?.label ?? (byAcquirer ? "Margem de taxas" : "Lucro da plataforma")} value={res ? money(res.value) : "—"} hint={res?.hint ?? dash}
          tone={res ? (res.value > 0 ? "good" : res.value < 0 ? "bad" : "neutral") : "neutral"} />
        <Stat label="Saídas" value={m ? money(outflowTotal(m)) : "—"} hint={m ? "Reembolsos, chargebacks e MED" : dash} tone={m && outflowTotal(m) > 0 ? "bad" : "neutral"} />
      </StatRow>

      {byAcquirer && (m ? scoped : true) && <Notice tone="info">Com adquirente escolhida, os saques são de todas as adquirentes e o lucro não soma a taxa de saque.</Notice>}
      {byAcquirer && m && !scoped && <Notice tone="info">Saques, taxas de saque e taxas de disputa não seguem o filtro de adquirente: no extrato eles valem para todas.</Notice>}
      {acqs.isError && <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void acqs.refetch() }}>A lista de adquirentes não carregou; o filtro fica em todas.</Notice>}
      {range.error && <Notice tone="bad">{range.error}</Notice>}

      <Toolbar label="Filtros das métricas" end={<AdminButton icon={Download} disabled={rows.length === 0} onClick={exportCsv}>Exportar CSV</AdminButton>}>
        {!shell.period && <PeriodControl range={own.range} onChange={own.onChange} compact />}
        {allowSellerFilter && <SellerFilter value={seller} onChange={setSeller} />}
        <FilterSelect label="Filtrar por adquirente" value={acquirer} onChange={setAcquirer} options={acqOptions} />
      </Toolbar>

      {q.isError && !m ? (
        <ErrorState title="Não foi possível carregar as métricas." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : (
        <>
          <FinancialChart q={series} />

          <Section boxed title="Extrato do período" description={`${scoped ? "Taxas percentual e fixa já vêm sem o que foi devolvido e somam as taxas que ficaram." : "Taxas percentual e fixa são as cobradas na venda, antes das devoluções."} O lucro não desconta a comissão dos gerentes. Saques contam pelo dia do pedido; MED em aberto é o valor de agora.`}>
            {!m ? <SkeletonRows rows={4} label="Carregando o extrato" /> : (
              <div className="fm-ledger">
                <section aria-label="Entradas">
                  <h3>Entradas</h3>
                  <InfoList items={[
                    { label: "Vendas aprovadas", value: `${count(m.totals.count)} de ${count(m.totals.all_count)}` },
                    { label: "Conversão", value: percent(m.totals.conversion) },
                    { label: "Líquido dos sellers", value: money(m.totals.seller_net) },
                    { label: "Descontos de cupom", value: money(m.totals.discounts) },
                  ]} />
                </section>
                <section aria-label="Taxas e custos">
                  <h3>Taxas e custos</h3>
                  <InfoList items={[
                    { label: "Taxa percentual cobrada", value: money(m.totals.fee_percent) },
                    { label: "Taxa fixa cobrada", value: money(m.totals.fee_fixed) },
                    { label: "Custo das adquirentes", value: money(m.totals.acquirer_fee) },
                    { label: `Taxas de saque${allNote}`, value: money(m.withdrawals.fee) },
                    { label: `Taxas de disputa${disputeNote}`, value: money(m.outflows.dispute_fees) },
                  ]} />
                </section>
                <section aria-label="Saídas e saques">
                  <h3>Saídas e saques</h3>
                  <InfoList items={[
                    { label: "Reembolsos", value: money(m.outflows.refunds) },
                    { label: "Chargebacks", value: money(m.outflows.chargebacks) },
                    { label: "MED perdido", value: money(m.outflows.med_lost) },
                    { label: "MED em aberto hoje", value: money(m.outflows.med_open), tone: m.outflows.med_open > 0 ? "warn" : undefined },
                    { label: `Saques pagos${allNote}`, value: `${money(m.withdrawals.paid_amount)} em ${count(m.withdrawals.paid_count)} ${m.withdrawals.paid_count === 1 ? "saque" : "saques"}` },
                    { label: `Saques pendentes${allNote}`, value: `${money(m.withdrawals.pending_amount)} em ${count(m.withdrawals.pending_count)} ${m.withdrawals.pending_count === 1 ? "saque" : "saques"}` },
                    { label: "Ajustes de crédito", value: money(m.outflows.adjust_credit) },
                    { label: "Ajustes de débito", value: money(m.outflows.adjust_debit) },
                  ]} />
                </section>
              </div>
            )}
          </Section>

          <ViewTabs<View> label="Tabela do período" value={view} onChange={setView} panelId="fm-table" tabs={[
            { value: "day", label: "Por dia" }, { value: "method", label: "Por forma de pagamento" }, { value: "seller", label: "Por seller" },
          ]} />
          <div id="fm-table" role="tabpanel" aria-label={`Tabela ${VIEW_FIRST[view].toLowerCase()}`}>
            <DataTable<TableRow> caption={`Métricas por ${VIEW_FIRST[view].toLowerCase()}`} columns={columns} rows={rows} rowKey={(r) => r.key}
              onRowClick={view === "seller" && allowSellerFilter ? (r) => r.sellerId && setOpenSeller(r.sellerId) : undefined}
              rowLabel={view === "seller" ? (r) => `Abrir ficha de ${r.label}` : undefined}
              loading={tableQ.isPending && !tableQ.isError}
              error={tableQ.isError ? { title: "Não foi possível carregar esta tabela.", text: friendlyError(tableQ.error, "Tente de novo em instantes."), onRetry: () => void tableQ.refetch(), retrying: tableQ.isFetching } : null}
              empty={<EmptyState icon={Receipt} title="Nenhuma venda neste período" text="Troque o período ou os filtros para ver as vendas." />}
              footer={<span className="au-pager-text">{view === "seller" ? "Os 10 sellers com mais entradas no período." : view === "day" ? "Do dia mais novo para o mais antigo." : "Da forma com mais volume para a com menos."}</span>} />
          </div>
        </>
      )}
      {allowSellerFilter && <SellerSheet userId={openSeller} onClose={() => setOpenSeller(null)} />}
    </div>
  );
}

/** A aba do admin: o cabeçalho da página e o corpo. */
export default function FinancialMetricsTab({ profiles }: { profiles?: Tables<"profiles">[] }) {
  return (
    <AdminPage title="Métricas financeiras" description="Quanto entrou, quanto ficou com a plataforma e quanto saiu no período.">
      <FinancialMetricsPanel profiles={profiles} />
    </AdminPage>
  );
}
