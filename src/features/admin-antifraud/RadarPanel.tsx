import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Radar, Snowflake, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useReason } from "@/components/seller-ui/confirm";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import {
  AdminButton, DataTable, DetailSheet, EmptyState, FilterSelect, IdentityCell, InfoList, MoneyCell, Pager, ResultCount, RowActions, SearchInput, Segmented,
  SheetSection, StatusBadge, Toolbar, count, money, useLastValue, type Column,
} from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import {
  PAGE_SIZE, RADAR_HIGH, RADAR_MIN_SALES, RADAR_WATCH, RADAR_WINDOWS, RATE_HELP, levelLabel, levelReason, levelTone, parseRadarPage, pct, radarHasDisputes, riskError,
  riskRateOf, useDebouncedValue, usePageClamp, windowLabel, type RadarFilter, type RadarItem, type RadarWindow,
} from "./antifraudModel";
import "./risk.css";

const WINDOWS = RADAR_WINDOWS.map((d) => ({ value: `${d}` as `${RadarWindow}`, label: d === 365 ? "Último ano" : `Últimos ${d} dias` }));
const nameOf = (s: Pick<RadarItem, "full_name" | "email">) => s.full_name || s.email || "este seller";

/** Congelar ou descongelar o saldo: motivo que o seller lê, senha de novo (o servidor exige `assert_recent_auth`) e a RPC. */
function useFreeze() {
  const qc = useQueryClient();
  const sensitive = useSensitiveConfirm();
  const { ask, dialog: reasonDialog } = useReason();
  const [busy, setBusy] = useState<string | null>(null);
  const freeze = useMutation({
    mutationFn: async ({ s, on, reason }: { s: RadarItem; on: boolean; reason: string }) => {
      const { error } = await supabase.rpc("admin_freeze_account", { _user_id: s.user_id, _freeze: on, _reason: reason });
      if (error) throw error;
    },
    onSuccess: (_d, { on }) => {
      // a auditoria (`freeze_balance`) e o aviso ao seller saem da própria RPC
      toast.success(on ? "Saldo congelado. O seller foi avisado." : "Saldo descongelado. O seller foi avisado.");
      void qc.invalidateQueries({ queryKey: ["admin-chargeback-radar"] });
    },
    onError: (e, { on }) => toast.error(on ? "Não foi possível congelar. O saldo não mudou." : "Não foi possível descongelar. O saldo continua congelado.", { description: friendlyError(e, "Tente de novo em instantes.") }),
  });
  const run = async (s: RadarItem, on: boolean) => {
    const reason = await ask(on ? {
      title: `Congelar o saldo de ${nameOf(s)}?`, label: "Motivo", minLength: 5, confirmLabel: "Continuar", tone: "warning",
      placeholder: "Ex.: taxa de chargeback acima do limite",
      description: "Os saques ficam parados até alguém descongelar. O seller recebe este motivo numa notificação, então escreva de forma que ele entenda.",
    } : {
      title: `Descongelar o saldo de ${nameOf(s)}?`, label: "Motivo", minLength: 5, confirmLabel: "Continuar", tone: "default",
      placeholder: "Ex.: chargebacks contestados e ganhos",
      description: "Os saques voltam a ser liberados. O seller recebe este motivo numa notificação.",
    });
    if (!reason) return;
    sensitive.confirm(on ? `Congelar o saldo de ${nameOf(s)}.` : `Descongelar o saldo de ${nameOf(s)}.`, async () => {
      setBusy(s.user_id);
      await freeze.mutateAsync({ s, on, reason }).catch(() => undefined);
      setBusy(null);
    });
  };
  return { run, busy, dialogs: <>{reasonDialog}{sensitive.dialog}</> };
}

/**
 * Chargeback por seller, no banco inteiro. Com a rodada 4 aplicada a faixa usa a taxa de risco (chargebacks + vendas em
 * disputa aberta ÷ vendas pagas) e a tela mostra a coluna "Em disputa"; sem ela, só a taxa de chargeback, como antes.
 */
export function RadarPanel({ days, onDays }: { days: RadarWindow; onDays: (d: RadarWindow) => void }) {
  const [level, setLevel] = useState<RadarFilter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [sellerId, setSellerId] = useState<string | null>(null);
  const act = useFreeze();

  const q = useQuery({
    queryKey: ["admin-chargeback-radar", days, level, debounced, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_chargeback_radar" as never, { _days: days, _level: level, _search: debounced || null, _page: page, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseRadarPage(data);
    },
    placeholderData: keepPreviousData,
  });
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  const disputes = radarHasDisputes(q.data);
  usePageClamp(page, q.data?.total, q.data?.items.length, setPage);
  // a ficha acompanha a linha relida (congelou, descongelou); se a linha saiu da página, fica a última versão
  const open = openId ? items.find((i) => i.user_id === openId) ?? null : null;
  const [kept, setKept] = useState<RadarItem | null>(null);
  const sheetRow = openId ? open ?? (kept?.user_id === openId ? kept : null) : null;

  const filtersActive = level !== "all" || !!search.trim();
  const clear = () => { setLevel("all"); setSearch(""); setPage(1); };

  const columns: Column<RadarItem>[] = [
    { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={r.full_name || "Sem nome"} secondary={r.email || `Conta ${r.user_id.slice(0, 8)}`} /> },
    { key: "sales", header: "Vendas pagas", align: "end", tabular: true, cell: (r) => count(r.sales) },
    { key: "cb", header: "Chargebacks", align: "end", cell: (r) => <MoneyCell value={count(r.chargebacks)} sub={r.chargeback_amount > 0 ? money(r.chargeback_amount) : undefined} /> },
    ...(disputes ? [{
      key: "open", header: "Em disputa", align: "end" as const,
      cell: (r: RadarItem) => <MoneyCell value={count(r.open_disputes ?? 0)} sub={(r.open_dispute_amount ?? 0) > 0 ? money(r.open_dispute_amount ?? 0) : undefined} />,
    }] : []),
    {
      key: "rate", header: disputes ? "Taxa de risco" : "Taxa de chargeback", align: "end", card: "aside",
      cell: (r) => (
        <span>
          <span className="rk-num" data-tone={r.level === "high" ? "bad" : r.level === "watch" ? "warn" : undefined}>{pct(riskRateOf(r))}</span>
          {disputes && <span className="rk-sub">chargeback {pct(r.cb_rate)}</span>}
        </span>
      ),
    },
    { key: "refunds", header: "Reembolsos", align: "end", cell: (r) => <MoneyCell value={count(r.refunds)} sub={pct(r.refund_rate)} /> },
    {
      key: "level", header: "Situação", card: "hide",
      cell: (r) => <span className="rk-stack"><StatusBadge tone={levelTone(r.level)}>{levelLabel(r.level)}</StatusBadge>{r.frozen && <StatusBadge tone="info">Saldo congelado</StatusBadge>}</span>,
    },
    {
      key: "act", header: "", align: "end",
      cell: (r) => (r.level === "high" && !r.frozen ? (
        <RowActions>
          <AdminButton size="sm" icon={Snowflake} busy={act.busy === r.user_id} disabled={act.busy !== null} onClick={() => void act.run(r, true)} aria-label={`Congelar o saldo de ${nameOf(r)}`}>Congelar saldo</AdminButton>
        </RowActions>
      ) : null),
    },
  ];

  return (
    <>
      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(total)} {total === 1 ? "seller" : "sellers"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar seller" placeholder="Nome ou e-mail do seller" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <FilterSelect<`${RadarWindow}`> label="Janela do radar" value={`${days}`} onChange={(v) => { onDays(Number(v) as RadarWindow); setPage(1); }} options={WINDOWS} />
        <Segmented<RadarFilter> label="Faixa" value={level} onChange={(v) => { setLevel(v); setPage(1); }} options={[
          { value: "all", label: "Todos", count: s ? count(s.sellers) : null },
          { value: "high", label: "Em risco", count: s ? count(s.high) : null },
          { value: "watch", label: "Atenção", count: s ? count(s.watch) : null },
          { value: "ok", label: "Em dia", count: s ? count(s.ok) : null },
          { value: "few", label: "Poucas vendas", count: s ? count(s.few) : null },
        ]} />
      </Toolbar>

      <p className="rk-help">{disputes ? RATE_HELP : "Taxa de chargeback: chargebacks sobre as vendas pagas; é ela que define a faixa."}</p>

      <DataTable<RadarItem>
        caption="Chargeback por seller"
        columns={columns}
        rows={items}
        rowKey={(r) => r.user_id}
        onRowClick={(r) => { setKept(r); setOpenId(r.user_id); }}
        rowLabel={(r) => `Abrir o radar de ${nameOf(r)}`}
        rowTone={(r) => (r.level === "high" ? "bad" : r.level === "watch" ? "warn" : undefined)}
        cardMeta={(r) => <span className="rk-stack"><StatusBadge tone={levelTone(r.level)}>{levelLabel(r.level)}</StatusBadge>{r.frozen && <StatusBadge tone="info">Saldo congelado</StatusBadge>}</span>}
        loading={q.isPending}
        stale={q.isPlaceholderData}
        error={q.isError && !q.isFetching ? { title: "Não foi possível carregar o radar.", text: riskError(q.error), onRetry: () => void q.refetch() } : null}
        empty={filtersActive
          ? <EmptyState icon={Radar} title="Nenhum seller aqui" text="Nenhum seller bate com esses filtros." action={{ label: "Limpar filtros", onClick: clear }} />
          : <EmptyState icon={Radar} title="Ainda não há vendas pagas" text={`Nenhum seller teve venda paga nos últimos ${windowLabel(days)}. O radar começa a preencher com a primeira venda.`} />}
        footer={<>
          {s && s.sales > 0 && <span className="au-pager-text">No período: {count(s.sales)} vendas pagas, {count(s.chargebacks)} chargebacks ({money(s.chargeback_amount)}){s.open_disputes !== null ? `, ${count(s.open_disputes)} em disputa (${money(s.open_dispute_amount ?? 0)})` : ""}</span>}
          <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} />
        </>}
      />

      <RadarSheet row={sheetRow} days={days} onClose={() => setOpenId(null)} busy={act.busy !== null}
        onFreeze={(r, on) => void act.run(r, on)} onSeller={(id) => setSellerId(id)} />
      <SellerSheet userId={sellerId} onClose={() => setSellerId(null)} />
      {act.dialogs}
    </>
  );
}

function RadarSheet({ row, days, onClose, busy, onFreeze, onSeller }: {
  row: RadarItem | null; days: RadarWindow; onClose: () => void; busy: boolean; onFreeze: (r: RadarItem, on: boolean) => void; onSeller: (id: string) => void;
}) {
  const r = useLastValue(row);
  if (!r) return null;
  const withDisputes = r.risk_rate !== null;
  return (
    <DetailSheet open={!!row} onClose={onClose} title={r.full_name || "Sem nome"} subtitle={r.email || `Conta ${r.user_id.slice(0, 8)}`}
      badge={{ tone: levelTone(r.level), label: levelLabel(r.level) }}
      footer={<>
        <AdminButton icon={UserRound} onClick={() => onSeller(r.user_id)}>Abrir ficha do seller</AdminButton>
        {r.frozen
          ? <AdminButton busy={busy} onClick={() => onFreeze(r, false)}>Descongelar saldo</AdminButton>
          : <AdminButton variant={r.level === "high" ? "danger-solid" : "danger"} icon={Snowflake} busy={busy} onClick={() => onFreeze(r, true)}>Congelar saldo</AdminButton>}
      </>}>
      <div className="au-sheet-hero">
        <div><p>{withDisputes ? "Taxa de risco" : "Taxa de chargeback"} em {windowLabel(days)}</p><b>{pct(riskRateOf(r))}</b></div>
        {r.frozen && <StatusBadge tone="info">Saldo congelado</StatusBadge>}
      </div>
      <SheetSection title="Por que está nesta faixa">
        <p className="rk-text">{levelReason(r)}</p>
        <p className="rk-meta">Acima de {pct(RADAR_HIGH)} é risco; acima de {pct(RADAR_WATCH)}, atenção. Com menos de {RADAR_MIN_SALES} vendas fica em poucas vendas. {withDisputes ? "Venda em disputa aberta já conta, sem esperar o resultado; reembolso não entra." : "Reembolso não entra na taxa."}</p>
      </SheetSection>
      <SheetSection title="Números da janela">
        <InfoList items={[
          { label: "Vendas pagas", value: count(r.sales) },
          { label: "Chargebacks", value: `${count(r.chargebacks)} (${money(r.chargeback_amount)})`, tone: r.chargebacks > 0 ? "bad" : undefined },
          { label: "Em disputa agora", value: `${count(r.open_disputes ?? 0)} (${money(r.open_dispute_amount ?? 0)})`, tone: (r.open_disputes ?? 0) > 0 ? "warn" : undefined, hidden: !withDisputes },
          { label: "Taxa de chargeback", value: pct(r.cb_rate), hidden: !withDisputes },
          { label: "Reembolsos", value: `${count(r.refunds)} (${pct(r.refund_rate)})` },
          { label: "Saldo", value: r.frozen ? "Congelado, saques parados" : "Livre" },
        ]} />
      </SheetSection>
    </DetailSheet>
  );
}
