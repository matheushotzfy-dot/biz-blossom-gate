import { useMemo, useRef, useState } from "react";
import { CheckCircle2, Inbox, Search, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, DetailSheet, EmptyState, ErrorState, IdentityCell, InfoList, MoneyCell, Notice, ResultCount, SearchInput, Segmented,
  SheetSection, SkeletonRows, Stat, StatRow, StatusBadge, Toolbar, ViewTabs, count, money, percent, useLastValue, type Column, type ErrorStateProps,
} from "@/features/admin-ui";
import { useCommandCenter, useFailedDeliveries, useSaleRecord, FAILED_LIMIT } from "@/features/admin-finance/useCommandCenter";
import { useOverviewMetrics } from "@/features/admin-finance/AdminOverviewMetrics";
import {
  appName, buildAlerts, deliveryAnswer, deliveryStatus, isShortCode, validateCommandSearch,
  type CcAlert, type CcError, type CcFraud, type CcRisky, type DeliveryKind, type FailedDelivery,
} from "@/features/admin-finance/commandCenterModel";
import { fmtDateTime, waitingLabel } from "@/features/admin-finance/format";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { txSituation } from "@/features/admin-transactions/transactionsModel";
import { trailTypeLabel } from "@/features/admin-antifraud/antifraudModel";
import { kindLabel } from "@/features/admin-errors/errorsModel";
import { friendlyError } from "@/lib/friendlyError";
import "@/features/admin-finance/commandCenter.css";

interface Props {
  dateRange: { from: Date; to: Date };
  /** Mantido pela casca; a tela usa o formatador único do kit. */
  fmtCurrency?: (v: number) => string;
  /**
   * Abre outra tela. `params` vai junto na URL (`?tab=risk-compliance&visao=trilha`) quando a casca aceitar;
   * hoje a casca só usa o id e a tela abre na visão padrão.
   */
  onNavigate: (tabId: string, params?: Record<string, string>) => void;
}

type View = "alerts" | "deliveries" | "errors" | "fraud" | "risky" | "search";

interface SearchHit { id: string; amount: number; status: string; customer_email: string | null; customer_name: string | null; created_at: string }

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;
const ago = (iso: string) => { const t = waitingLabel(iso); return t.charAt(0).toUpperCase() + t.slice(1); };

/**
 * Centro de comando: o que está fora do normal agora. Alertas, entregas com falha, erros, bloqueios, sellers em
 * risco e a busca de venda de qualquer data. As filas que esperam decisão ficam na Visão geral (mesmo número do
 * servidor); aqui nada escreve no banco.
 */
export default function AdminCommandCenterTab({ dateRange, onNavigate }: Props) {
  const ops = useCommandCenter(dateRange);
  const metrics = useOverviewMetrics(dateRange);
  const [view, setView] = useState<View>("alerts");
  const [kind, setKind] = useState<DeliveryKind>("webhook");
  const [alert, setAlert] = useState<CcAlert | null>(null);
  const [delivery, setDelivery] = useState<FailedDelivery | null>(null);
  const [error, setError] = useState<CcError | null>(null);
  const [fraud, setFraud] = useState<CcFraud | null>(null);
  const [seller, setSeller] = useState<string | null>(null);
  const [sale, setSale] = useState<string | null>(null);

  const o = ops.data;
  const m = metrics.data;
  const alerts = useMemo(() => (o ? buildAlerts(o, m ? { sales: m.summary.sales, attempts: m.summary.attempts, chargebacks: m.risk.chargebacks } : null) : []), [o, m]);
  const failedTotal = o ? o.webhooks.failed + o.apps.failed : 0;
  const wait = ops.isError ? "Não carregou" : "Carregando";

  const go = (target: CcAlert["target"]) => {
    setAlert(null);
    if (target.kind === "tab") onNavigate(target.tab);
    else { if (target.deliveries) setKind(target.deliveries); setView(target.view); }
  };

  const badge = !o ? null : alerts.length
    ? { tone: "warn" as const, label: plural(alerts.length, "alerta", "alertas") }
    : { tone: "good" as const, label: "Sem alertas nos dados consultados" };

  const opsError = ops.isError && !o
    ? { title: "Não foi possível conferir a operação.", text: friendlyError(ops.error, "Nada nesta lista foi confirmado. Tente de novo."), onRetry: () => void ops.refetch(), retrying: ops.isFetching }
    : null;

  return (
    <AdminPage title="Centro de comando" description="Saúde da operação agora. Conversão, chargeback e sellers em risco seguem o período." badge={badge}>
      <StatRow cols={4} label="Saúde da operação">
        <Stat label="Alertas ativos" value={o ? count(alerts.length) : "—"} tone={alerts.length ? "warn" : "neutral"}
          hint={o ? (metrics.isError ? "Conversão e chargeback não conferidos" : alerts.length ? "Abra para ver o que disparou" : "Nenhuma regra disparou") : wait}
          onClick={() => setView("alerts")} actionLabel="Ver alertas" />
        <Stat label="Saque mais antigo" value={o ? (o.withdrawals.oldest && o.withdrawals.count ? waitingLabel(o.withdrawals.oldest).replace(/^há /, "") : "Fila vazia") : "—"}
          tone={alerts.some((a) => a.id === "withdrawal") ? "warn" : "neutral"}
          hint={o ? (o.withdrawals.count ? `${plural(o.withdrawals.count, "pedido", "pedidos")}, ${money(o.withdrawals.amount)}` : "Nenhum pedido esperando") : wait}
          onClick={() => onNavigate("withdrawals")} actionLabel="Abrir Saques" />
        <Stat label="Entregas com falha" value={o ? count(failedTotal) : "—"} tone={failedTotal ? "bad" : "neutral"}
          hint={o ? `Últimas 24 h: ${count(o.webhooks.failed)} de webhook, ${count(o.apps.failed)} de integração` : wait}
          onClick={() => setView("deliveries")} actionLabel="Ver entregas" />
        <Stat label="Erros sem resolver" value={o ? count(o.error_count) : "—"} tone={o?.error_count ? "warn" : "neutral"}
          hint={o ? (o.error_count ? "No log de erros do site" : "Nenhum erro aberto") : wait}
          onClick={() => setView("errors")} actionLabel="Ver erros" />
      </StatRow>

      {ops.isError && (o
        ? <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void ops.refetch(), busy: ops.isFetching }}>Não foi possível atualizar. Os dados são de {hhmm(o.checked_at)} e podem estar velhos.</Notice>
        : <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void ops.refetch(), busy: ops.isFetching }}>Não foi possível conferir a operação. Nada nesta tela foi confirmado.</Notice>)}

      <div>
        <ViewTabs<View> label="Assuntos do centro de comando" value={view} onChange={setView} panelId="cc-panel"
          tabs={[
            { value: "alerts", label: "Alertas", count: o ? alerts.length : null },
            { value: "deliveries", label: "Entregas", count: o ? failedTotal : null },
            { value: "errors", label: "Erros", count: o ? o.error_count : null },
            { value: "fraud", label: "Bloqueios" },
            { value: "risky", label: "Sellers em risco", count: o ? o.risky_sellers.length : null },
            { value: "search", label: "Buscar venda" },
          ]} />
        <div id="cc-panel" role="tabpanel" className="cc-panel" style={{ marginTop: 16, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
          {view === "alerts" && <AlertsView alerts={alerts} loading={ops.isPending} error={opsError} metricsFailed={metrics.isError} onRetryMetrics={() => void metrics.refetch()} retryingMetrics={metrics.isFetching} onOpen={setAlert} onGo={go} />}
          {view === "deliveries" && <DeliveriesView kind={kind} onKind={setKind} stats={o ? { webhook: o.webhooks, app: o.apps } : null} onOpen={setDelivery} />}
          {view === "errors" && <ErrorsView rows={o?.errors ?? []} total={o?.error_count ?? 0} loading={ops.isPending} error={opsError} onOpen={setError} onAll={() => onNavigate("error-logs")} />}
          {view === "fraud" && <FraudView rows={o?.fraud ?? []} loading={ops.isPending} error={opsError} onOpen={setFraud} onAll={() => onNavigate("risk-compliance", { visao: "trilha" })} />}
          {view === "risky" && <RiskyView rows={o?.risky_sellers ?? []} loading={ops.isPending} error={opsError} onOpen={(r) => setSeller(r.user_id)} onAll={() => onNavigate("sellers")} />}
          {view === "search" && <SearchView onOpen={setSale} />}
        </div>
      </div>

      <AlertSheet alert={alert} onClose={() => setAlert(null)} onGo={go} />
      <DeliverySheet delivery={delivery} onClose={() => setDelivery(null)} onSeller={(id) => { setDelivery(null); setSeller(id); }} />
      <ErrorSheet item={error} onClose={() => setError(null)} onAll={() => { setError(null); onNavigate("error-logs"); }} />
      <FraudSheet item={fraud} onClose={() => setFraud(null)} onAll={() => { setFraud(null); onNavigate("risk-compliance", { visao: "trilha" }); }} />
      <SellerSheet userId={seller} onClose={() => setSeller(null)} />
      <SaleSheet id={sale} onClose={() => setSale(null)} onNavigate={onNavigate} />
    </AdminPage>
  );
}

/* ───────────── Alertas ───────────── */

function AlertsView({ alerts, loading, error, metricsFailed, onRetryMetrics, retryingMetrics, onOpen, onGo }: {
  alerts: CcAlert[]; loading: boolean; error: ErrorStateProps | null; metricsFailed: boolean;
  onRetryMetrics: () => void; retryingMetrics: boolean; onOpen: (a: CcAlert) => void; onGo: (t: CcAlert["target"]) => void;
}) {
  const columns: Column<CcAlert>[] = [
    { key: "what", header: "Alerta", cell: (a) => <IdentityCell primary={a.label} secondary={a.detail} /> },
    { key: "tone", header: "Gravidade", width: 140, card: "hide", cell: (a) => <StatusBadge tone={a.tone}>{a.tone === "bad" ? "Risco" : "Atenção"}</StatusBadge> },
    { key: "act", header: "", align: "end", width: 170, cell: (a) => <AdminButton size="sm" onClick={() => onGo(a.target)}>{a.target.label}</AdminButton> },
  ];
  return (
    <>
      {metricsFailed && <Notice tone="warn" action={{ label: "Tentar de novo", onClick: onRetryMetrics, busy: retryingMetrics }}>Os números do período não carregaram: conversão e chargeback não foram conferidos.</Notice>}
      <DataTable<CcAlert>
        caption="Alertas de anomalia" columns={columns} rows={alerts} rowKey={(a) => a.id}
        onRowClick={onOpen} rowLabel={(a) => `Abrir alerta ${a.label}`} rowTone={(a) => a.tone}
        cardMeta={(a) => <StatusBadge tone={a.tone}>{a.tone === "bad" ? "Risco" : "Atenção"}</StatusBadge>}
        loading={loading} error={error}
        empty={<EmptyState icon={CheckCircle2} title="Nenhuma anomalia nos dados consultados" text="As regras olham o período, as últimas 24 horas e as filas de agora." />}
      />
    </>
  );
}

function AlertSheet({ alert, onClose, onGo }: { alert: CcAlert | null; onClose: () => void; onGo: (t: CcAlert["target"]) => void }) {
  const a = useLastValue(alert);
  if (!a) return null;
  return (
    <DetailSheet open={!!alert} onClose={onClose} title={a.label} badge={{ tone: a.tone, label: a.tone === "bad" ? "Risco" : "Atenção" }}
      footer={<AdminButton variant="primary" onClick={() => onGo(a.target)}>{a.target.label}</AdminButton>}>
      <SheetSection title="O que disparou"><p className="cc-text">{a.detail}.</p></SheetSection>
      <SheetSection title="Regra"><p className="cc-text">{a.rule}</p></SheetSection>
    </DetailSheet>
  );
}

/* ───────────── Entregas ───────────── */

function DeliveriesView({ kind, onKind, stats, onOpen }: {
  kind: DeliveryKind; onKind: (k: DeliveryKind) => void;
  stats: Record<DeliveryKind, { delivered?: number; failed?: number; pending?: number }> | null;
  onOpen: (d: FailedDelivery) => void;
}) {
  const q = useFailedDeliveries(true);
  const rows = q.data?.[kind] ?? [];
  const raw = stats?.[kind];
  const s = raw ? { delivered: raw.delivered ?? 0, failed: raw.failed ?? 0, pending: raw.pending ?? 0 } : null;
  const done = s ? s.delivered + s.failed : 0;
  const columns: Column<FailedDelivery>[] = [
    { key: "event", header: "Evento", cell: (d) => <IdentityCell primary={d.event} secondary={d.seller ?? `Conta ${d.user_id.slice(0, 8)}`} /> },
    { key: "target", header: kind === "webhook" ? "Endereço" : "Integração", soft: true, card: "hide", cell: (d) => <span className="cc-clip">{(kind === "app" ? appName(d.target) : d.target) ?? "Não informado"}</span> },
    { key: "answer", header: "Resposta", card: "hide", cell: (d) => <span className="cc-clip">{deliveryAnswer(d)}</span> },
    { key: "attempt", header: "Tentativas", align: "end", tabular: true, width: 110, cell: (d) => count(d.attempt) },
    { key: "when", header: "Quando", align: "end", tabular: true, width: 130, card: "aside", cell: (d) => ago(d.created_at) },
  ];
  return (
    <>
      <Toolbar label="Tipo de entrega" end={s ? <ResultCount>{count(s.delivered)} entregues, {count(s.pending)} na fila{done ? `, ${percent((s.delivered / done) * 100)} de sucesso` : ""}</ResultCount> : undefined}>
        <Segmented<DeliveryKind> label="Tipo de entrega" value={kind} onChange={onKind}
          options={[{ value: "webhook", label: "Webhooks", count: stats ? count(stats.webhook.failed ?? 0) : null }, { value: "app", label: "Integrações", count: stats ? count(stats.app.failed ?? 0) : null }]} />
      </Toolbar>
      <DataTable<FailedDelivery>
        caption={kind === "webhook" ? "Webhooks com falha nas últimas 24 horas" : "Integrações com falha nas últimas 24 horas"}
        columns={columns} rows={rows} rowKey={(d) => d.id} onRowClick={onOpen} rowLabel={(d) => `Abrir entrega ${d.event} de ${d.seller ?? "seller sem nome"}`}
        cardMeta={(d) => deliveryAnswer(d)} rowTone={() => "bad"}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar as entregas.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={<EmptyState icon={CheckCircle2} title={kind === "webhook" ? "Nenhum webhook falhou nas últimas 24 horas" : "Nenhuma integração falhou nas últimas 24 horas"} text="Entregas que ainda estão sendo tentadas não entram aqui." />}
        footer={<span className="au-pager-text">{rows.length >= FAILED_LIMIT ? `As ${FAILED_LIMIT} mais recentes` : "Falhas de vez nas últimas 24 horas, mais recentes primeiro"}</span>}
      />
    </>
  );
}

function DeliverySheet({ delivery, onClose, onSeller }: { delivery: FailedDelivery | null; onClose: () => void; onSeller: (id: string) => void }) {
  const d = useLastValue(delivery);
  if (!d) return null;
  return (
    <DetailSheet open={!!delivery} onClose={onClose} title={d.event} subtitle={d.kind === "webhook" ? "Webhook para o seller" : `Integração ${appName(d.target) ?? ""}`.trim()}
      badge={{ tone: "bad", label: deliveryStatus(d.status) }}
      footer={<AdminButton variant="primary" onClick={() => onSeller(d.user_id)}>Abrir ficha do seller</AdminButton>}>
      <SheetSection title="Entrega">
        <InfoList items={[
          { label: "Seller", value: d.seller ?? `Conta ${d.user_id.slice(0, 8)}` },
          { label: d.kind === "webhook" ? "Endereço" : "Integração", value: (d.kind === "app" ? appName(d.target) : d.target) ?? "Não informado", copy: d.kind === "webhook" ? d.target : null },
          { label: "Tentativas", value: count(d.attempt) },
          { label: "Criada em", value: fmtDateTime(d.created_at) },
          { label: "Venda", value: d.transaction_id ?? "", copy: d.transaction_id, hidden: !d.transaction_id },
          { label: "Código da entrega", value: d.id, copy: d.id },
        ]} />
      </SheetSection>
      <SheetSection title="O que o destino respondeu">
        <InfoList items={[
          { label: "Código HTTP", value: d.response_status ? String(d.response_status) : "Sem resposta", tone: "bad" },
          { label: "Erro", value: d.error ?? "", hidden: !d.error },
        ]} />
        {d.response_body && <pre className="au-pre" tabIndex={0} aria-label="Corpo da resposta" style={{ marginTop: 12 }}>{d.response_body}</pre>}
      </SheetSection>
      {d.kind === "webhook" && <SheetSection><p className="cc-note">Reenviar é com o seller, na tela de Webhooks do painel dele.</p></SheetSection>}
    </DetailSheet>
  );
}

/* ───────────── Erros ───────────── */

function ErrorsView({ rows, total, loading, error, onOpen, onAll }: { rows: CcError[]; total: number; loading: boolean; error: ErrorStateProps | null; onOpen: (e: CcError) => void; onAll: () => void }) {
  const columns: Column<CcError>[] = [
    { key: "what", header: "Erro", cell: (e) => <IdentityCell primary={kindLabel(null, e.error_type)} secondary={<span className="cc-clip">{e.message}</span>} /> },
    { key: "when", header: "Quando", align: "end", tabular: true, width: 130, card: "aside", cell: (e) => ago(e.created_at) },
  ];
  return (
    <DataTable<CcError>
      caption="Erros sem resolver" columns={columns} rows={rows} rowKey={(e) => e.id} onRowClick={onOpen} rowLabel={(e) => `Abrir erro ${kindLabel(null, e.error_type)}`}
      loading={loading} error={error}
      empty={<EmptyState icon={CheckCircle2} title="Nenhum erro sem resolver" />}
      footer={<><span className="au-pager-text">{total > rows.length ? `Os ${count(rows.length)} mais recentes de ${count(total)}` : "Todos os erros abertos"}</span><AdminButton size="sm" onClick={onAll}>Abrir Erros</AdminButton></>}
    />
  );
}

function ErrorSheet({ item, onClose, onAll }: { item: CcError | null; onClose: () => void; onAll: () => void }) {
  const e = useLastValue(item);
  if (!e) return null;
  return (
    <DetailSheet open={!!item} onClose={onClose} title={kindLabel(null, e.error_type)} subtitle={fmtDateTime(e.created_at)} badge={{ tone: "warn", label: "Sem resolver" }}
      footer={<AdminButton variant="primary" onClick={onAll}>Abrir Erros</AdminButton>}>
      <SheetSection title="Mensagem"><pre className="au-pre" tabIndex={0} aria-label="Mensagem do erro">{e.message}</pre></SheetSection>
      <SheetSection description="Pilha, página e quantas vezes aconteceu ficam em Erros, onde também se marca como resolvido."><InfoList items={[{ label: "Código", value: e.id, copy: e.id }]} /></SheetSection>
    </DetailSheet>
  );
}

/* ───────────── Bloqueios ───────────── */

function FraudView({ rows, loading, error, onOpen, onAll }: { rows: CcFraud[]; loading: boolean; error: ErrorStateProps | null; onOpen: (f: CcFraud) => void; onAll: () => void }) {
  const columns: Column<CcFraud>[] = [
    { key: "why", header: "O que barrou", cell: (f) => <IdentityCell primary={f.block_reason} secondary={`${trailTypeLabel(f.block_type)}${f.matched_value ? `, ${f.matched_value}` : ""}`} /> },
    { key: "when", header: "Quando", align: "end", tabular: true, width: 130, card: "aside", cell: (f) => ago(f.created_at) },
  ];
  return (
    <DataTable<CcFraud>
      caption="Últimos bloqueios do Antifraude" columns={columns} rows={rows} rowKey={(f) => f.id} onRowClick={onOpen} rowLabel={(f) => `Abrir bloqueio ${f.block_reason}`}
      loading={loading} error={error}
      empty={<EmptyState icon={ShieldCheck} title="Nenhum bloqueio registrado" />}
      footer={<><span className="au-pager-text">Os {count(rows.length)} registros mais recentes, de qualquer data</span><AdminButton size="sm" onClick={onAll}>Abrir Antifraude</AdminButton></>}
    />
  );
}

function FraudSheet({ item, onClose, onAll }: { item: CcFraud | null; onClose: () => void; onAll: () => void }) {
  const f = useLastValue(item);
  if (!f) return null;
  return (
    <DetailSheet open={!!item} onClose={onClose} title={f.block_reason} subtitle={fmtDateTime(f.created_at)}
      footer={<AdminButton variant="primary" onClick={onAll}>Abrir Antifraude</AdminButton>}>
      <SheetSection title="Registro">
        <InfoList items={[
          { label: "Origem", value: trailTypeLabel(f.block_type) },
          { label: "O que casou", value: f.matched_value ?? "", copy: f.matched_value, hidden: !f.matched_value },
          { label: "Quando", value: fmtDateTime(f.created_at) },
        ]} />
      </SheetSection>
      <SheetSection><p className="cc-note">A trilha completa, com o cliente, o seller e a regra, fica em Antifraude.</p></SheetSection>
    </DetailSheet>
  );
}

/* ───────────── Sellers em risco ───────────── */

function RiskyView({ rows, loading, error, onOpen, onAll }: { rows: CcRisky[]; loading: boolean; error: ErrorStateProps | null; onOpen: (r: CcRisky) => void; onAll: () => void }) {
  const columns: Column<CcRisky>[] = [
    { key: "who", header: "Seller", cell: (r) => <IdentityCell primary={r.name} secondary={plural(r.approved, "venda aprovada", "vendas aprovadas")} /> },
    { key: "volume", header: "Volume aprovado", align: "end", cell: (r) => <MoneyCell value={money(r.volume)} /> },
    { key: "bad", header: "Reembolsos e chargebacks", align: "end", tabular: true, cell: (r) => count(r.bad) },
    { key: "rate", header: "Taxa", align: "end", width: 110, card: "aside", cell: (r) => <MoneyCell value={percent(r.rate)} tone={r.rate > 5 ? "bad" : undefined} /> },
  ];
  return (
    <DataTable<CcRisky>
      caption="Sellers em risco no período" columns={columns} rows={rows} rowKey={(r) => r.user_id} onRowClick={onOpen} rowLabel={(r) => `Abrir ficha de ${r.name}`}
      rowTone={(r) => (r.rate > 5 ? "bad" : undefined)} loading={loading} error={error}
      empty={<EmptyState icon={ShieldCheck} title="Nenhum seller em risco no período" text="Entra quem teve 5 ou mais vendas decididas e ao menos um reembolso ou chargeback." />}
      footer={<><span className="au-pager-text">Taxa: reembolsos e chargebacks sobre as vendas decididas do período. Os 5 maiores.</span><AdminButton size="sm" onClick={onAll}>Abrir Sellers</AdminButton></>}
    />
  );
}

/* ───────────── Buscar venda ───────────── */

function SearchView({ onOpen }: { onOpen: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const run = async () => {
    if (searching) return;
    let q: string;
    try { q = validateCommandSearch(query); } catch (e) { toast.error(e instanceof Error ? e.message : "Digite entre 3 e 120 caracteres"); return; }
    const id = ++request.current;
    setSearching(true); setHits(null); setFailed(false);
    try {
      const { data, error } = await supabase.rpc("admin_search_transactions", { _query: q });
      if (error) throw error;
      if (id === request.current) setHits((data ?? []) as SearchHit[]);
    } catch {
      // mensagem crua do banco não ajuda: diz o que aconteceu e o que fazer
      if (id === request.current) { setFailed(true); toast.error("Não foi possível buscar agora. Tente de novo em instantes."); }
    } finally {
      if (id === request.current) setSearching(false);
    }
  };

  const columns: Column<SearchHit>[] = [
    { key: "who", header: "Cliente", cell: (h) => <IdentityCell primary={h.customer_name || h.customer_email || `Código ${h.id.slice(0, 8)}`} secondary={`${h.customer_name && h.customer_email ? `${h.customer_email}, ` : ""}${fmtDateTime(h.created_at)}`} /> },
    { key: "status", header: "Situação", card: "hide", cell: (h) => { const s = txSituation({ status: h.status, payment_method: null, created_at: h.created_at, pix_expires_at: null }); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    { key: "code", header: "Código", soft: true, tabular: true, card: "hide", cell: (h) => h.id.slice(0, 8) },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (h) => <MoneyCell value={money(h.amount)} /> },
  ];

  return (
    <>
      <Toolbar label="Buscar venda">
        <SearchInput label="Buscar transação" placeholder="Código inteiro, e-mail, nome, documento ou código externo" value={query}
          onChange={(v) => { setQuery(v.slice(0, 120)); request.current += 1; setHits(null); setSearching(false); setFailed(false); }} onSubmit={() => void run()} />
        <AdminButton onClick={() => void run()} busy={searching}>Buscar venda</AdminButton>
      </Toolbar>
      {isShortCode(query) && <Notice tone="info">A busca por código pede o código inteiro (36 caracteres). Com os 8 primeiros, use a busca de Transações no período.</Notice>}
      {searching ? <div className="au-table-wrap"><SkeletonRows rows={3} label="Buscando vendas" /></div>
        : failed ? <div className="au-table-wrap"><ErrorState title="Não foi possível buscar agora." text="Tente de novo em instantes." onRetry={() => void run()} /></div>
          : hits === null ? <div className="au-table-wrap"><EmptyState icon={Search} title="Busque uma venda de qualquer data" text="Até 15 resultados, mais recentes primeiro. O documento precisa ser igual ao gravado." /></div>
            : (
              <DataTable<SearchHit>
                caption="Vendas encontradas" columns={columns} rows={hits} rowKey={(h) => h.id} onRowClick={(h) => onOpen(h.id)}
                rowLabel={(h) => `Abrir venda de ${h.customer_name || h.customer_email || `código ${h.id.slice(0, 8)}`}`}
                cardMeta={(h) => { const s = txSituation({ status: h.status, payment_method: null, created_at: h.created_at, pix_expires_at: null }); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; }}
                empty={<EmptyState icon={Inbox} title="Nenhuma venda encontrada" text="Confira o código inteiro, o e-mail ou o documento sem erro de digitação." />}
                footer={<span className="au-pager-text">{plural(hits.length, "venda encontrada", "vendas encontradas")}{hits.length >= 15 ? ", as 15 mais recentes" : ""}</span>}
              />
            )}
    </>
  );
}

/** A ficha da venda (a mesma de Transações), carregada pelo código do resultado. */
function SaleSheet({ id, onClose, onNavigate }: { id: string | null; onClose: () => void; onNavigate: (tab: string) => void }) {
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
    <TransactionSheet tx={record?.tx ?? null} onClose={onClose} onNavigate={onNavigate}
      productOf={() => last?.product ?? "Sem produto"} sellerOf={() => last?.seller ?? { name: "Seller" }} />
  );
}
