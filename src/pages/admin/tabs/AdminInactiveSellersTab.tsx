import { useEffect, useState } from "react";
import { Download, Moon } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, InfoList, MoneyCell, Pager, ResultCount, SearchInput, SheetSection, Stat, StatRow, StatusBadge, Toolbar,
  ViewTabs, count, money, type Column,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { accountStatus, plural } from "@/features/admin-finance/sellersModel";
import { useInactive } from "@/features/admin-inactive/useInactive";
import { DAY_PRESETS, STATUS_TABS, activityDate, daysLabel, emailLink, inactiveCSV, type InactiveFilters, type InactiveSeller, type InactiveStatus } from "@/features/admin-inactive/model";
import { friendlyError } from "@/lib/friendlyError";

export interface AdminInactiveSellersTabProps { fmtCurrency?: (value: number) => string }

type Sort = InactiveFilters["sort"];
const SORTS: { value: Sort; label: string }[] = [
  { value: "days", label: "Mais dias parado" }, { value: "volume", label: "Maior volume histórico" }, { value: "fees", label: "Mais taxas históricas" }, { value: "sales", label: "Mais vendas aprovadas" },
];
const DAYS = DAY_PRESETS.map((d) => ({ value: String(d), label: `Parado há ${daysLabel(d)} ou mais` }));

const columns: Column<InactiveSeller>[] = [
  { key: "seller", header: "Seller", cell: (s) => <IdentityCell primary={s.full_name || "Sem nome"} secondary={s.email ?? "Sem e-mail"} /> },
  { key: "status", header: "Situação da conta", card: "hide", cell: (s) => { const st = accountStatus(s.account_status); return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>; } },
  { key: "days", header: "Parado há", align: "end", tabular: true, cell: (s) => <MoneyCell value={daysLabel(s.days_since)} tone={s.days_since >= 30 ? undefined : "soft"} /> },
  { key: "last", header: "Última atividade", soft: true, tabular: true, cell: (s) => activityDate(s.last_activity) },
  { key: "sales", header: "Vendas aprovadas", align: "end", tabular: true, cell: (s) => <MoneyCell value={count(s.sales)} sub={plural(s.attempts, "tentativa", "tentativas")} /> },
  { key: "volume", header: "Volume histórico", align: "end", card: "aside", cell: (s) => <MoneyCell value={money(s.volume)} /> },
];

/** Sellers inativos: sem login nem tentativa de venda há N dias ou mais. Não usa o período do cabeçalho. */
export default function AdminInactiveSellersTab(_: AdminInactiveSellersTabProps) {
  const [filters, setFilters] = useState<InactiveFilters>({ days: 7, page: 0, search: "", sort: "days", status: "all" });
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<InactiveSeller | null>(null);
  const query = useInactive(filters);
  const data = query.data;
  const change = (next: Partial<InactiveFilters>) => setFilters((f) => ({ ...f, ...next, page: 0 }));

  useEffect(() => {
    const t = window.setTimeout(() => { const term = search.trim().slice(0, 120); setFilters((f) => (f.search === term ? f : { ...f, search: term, page: 0 })); }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const exportPage = () => {
    if (!data?.sellers.length) { toast.error("Não há sellers nesta página para exportar."); return; }
    try {
      const url = URL.createObjectURL(new Blob([inactiveCSV(data, filters.days)], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = `sellers-inativos-${filters.days}d-pagina-${data.page + 1}.csv`; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`${plural(data.sellers.length, "seller exportado", "sellers exportados")}.`);
    } catch { toast.error("Não foi possível exportar esta página. Nada foi baixado."); }
  };

  const t = data?.totals;
  const dash = query.isError ? "Indisponível" : "Carregando";
  const filtered = !!filters.search;
  const counts = query.isPlaceholderData ? undefined : t?.status_counts;
  const statusLabel = STATUS_TABS.find((x) => x.value === filters.status)?.label.toLowerCase() ?? "";

  return (
    <AdminPage title="Sellers inativos" description={`Sem login nem tentativa de venda há ${daysLabel(filters.days)} ou mais. Inatividade não é bloqueio.`} period={false}
      actions={<AdminButton variant="primary" icon={Download} disabled={!data?.sellers.length || query.isError} onClick={exportPage}>Exportar CSV desta página</AdminButton>}>
      <StatRow cols={4} label="Números com os filtros aplicados">
        <Stat label="Sellers inativos" value={t ? count(t.count) : "—"} hint={t ? `${filters.status === "all" ? "" : `Situação: ${statusLabel}. `}Parados há ${daysLabel(filters.days)} ou mais` : dash} />
        <Stat label="Parados há 30 dias ou mais" value={t ? count(t.over30) : "—"} tone={t && t.over30 > 0 ? "warn" : "neutral"} hint={t ? "Dentro destes filtros" : dash}
          onClick={t && filters.days < 30 ? () => change({ days: 30 }) : undefined} actionLabel="Mostrar só quem está parado há 30 dias ou mais" />
        <Stat label="Volume histórico" value={t ? money(t.volume) : "—"} hint={t ? "Vendas aprovadas, sem as simuladas" : dash} />
        <Stat label="Taxas históricas" value={t ? money(t.fees) : "—"} hint={data ? `Atualizado em ${activityDate(data.as_of)}` : dash} />
      </StatRow>

      <ViewTabs<InactiveStatus> label="Situação da conta" value={filters.status} onChange={(status) => change({ status })} panelId="inactive-list"
        tabs={STATUS_TABS.map((x) => ({ value: x.value, label: x.label, count: counts ? counts[x.value] : null }))} />

      <Toolbar end={<>
        {filtered && <AdminButton variant="quiet" size="sm" onClick={() => setSearch("")}>Limpar busca</AdminButton>}
        {t && <ResultCount>{plural(t.count, "seller", "sellers")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar seller inativo" placeholder="Nome, e-mail ou ID" value={search} onChange={(v) => setSearch(v.slice(0, 120))} />
        <FilterSelect<string> label="Mínimo de dias sem atividade" value={String(filters.days)} onChange={(v) => change({ days: Number(v) })} options={DAYS} />
        <FilterSelect<Sort> label="Ordenar inativos" value={filters.sort} onChange={(sort) => change({ sort })} options={SORTS} />
      </Toolbar>

      <div id="inactive-list" role="tabpanel" aria-label={`Sellers inativos: ${statusLabel}`}>
      <DataTable<InactiveSeller>
        caption="Sellers inativos"
        columns={columns}
        rows={data?.sellers ?? []}
        rowKey={(s) => s.user_id}
        onRowClick={setOpen}
        rowLabel={(s) => `Abrir ficha de ${s.full_name || s.email || "seller sem nome"}`}
        cardMeta={(s) => { const st = accountStatus(s.account_status); return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>; }}
        loading={query.isPending}
        stale={query.isPlaceholderData}
        error={query.isError && !query.isFetching ? { title: "Não foi possível carregar os sellers inativos.", text: friendlyError(query.error, "Dado que falta não é zero. Tente de novo."), onRetry: () => void query.refetch() } : null}
        empty={<EmptyState icon={Moon} title="Nenhum seller parado" text={filtered ? "Nenhuma conta inativa bate com essa busca."
          : filters.status !== "all" ? `Nenhuma conta com a situação "${statusLabel}" está parada há ${daysLabel(filters.days)} ou mais.`
            : `Todas as contas tiveram atividade nos últimos ${daysLabel(filters.days)}.`}
          action={filters.status !== "all" ? { label: "Ver todas as situações", onClick: () => change({ status: "all" }) } : undefined} />}
        footer={<Pager page={filters.page + 1} pageSize={data?.page_size ?? 25} total={t?.count ?? 0} onPage={(p) => setFilters((f) => ({ ...f, page: p - 1 }))} busy={query.isFetching} noun="sellers" />}
      />
      </div>

      <SellerSheet userId={open?.user_id ?? null} onClose={() => setOpen(null)} context={() => (open ? <InactivityBlock seller={open} /> : null)} />
    </AdminPage>
  );
}

/** Bloco que a ficha mostra quando aberta pelos Inativos: datas da atividade, histórico e o contato. */
function InactivityBlock({ seller: s }: { seller: InactiveSeller }) {
  const mail = emailLink(s.email);
  return (
    <SheetSection title={`Inatividade: ${daysLabel(s.days_since)} sem atividade`} description="Datas no horário de Brasília. Venda conta pela criação, não pelo pagamento.">
      <InfoList items={[
        { label: "Último login", value: activityDate(s.last_login_at) },
        { label: "Última tentativa de venda", value: activityDate(s.last_attempt_at) },
        { label: "Última venda aprovada", value: activityDate(s.last_paid_created_at) },
        { label: "Vendas aprovadas", value: `${count(s.sales)} de ${plural(s.attempts, "tentativa", "tentativas")}` },
        { label: "Volume histórico", value: money(s.volume) },
        { label: "Taxas históricas", value: money(s.fees) },
        { label: "Ticket médio", value: money(s.sales ? s.volume / s.sales : 0) },
      ]} />
      <div className="ss-actions">
        <AdminButton size="sm" disabled={!s.email} onClick={() => { void copyText(s.email ?? "", "E-mail copiado"); }}>Copiar e-mail</AdminButton>
        {mail ? <a className="au-btn" data-size="sm" data-variant="secondary" href={mail}>Escrever e-mail</a> : null}
      </div>
    </SheetSection>
  );
}
