import { useEffect, useState, type ReactNode } from "react";
import { Users } from "lucide-react";
import {
  AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, MoneyCell, Pager, ResultCount, SearchInput, Segmented, Stat, StatRow, StatusBadge, Toolbar,
  AdminButton, count, money, type Column,
} from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { useSellersPage } from "./useSellersPage";
import { accountStatus, initialSellerFilters, occurrencesText, plural, sellerTypeLabel, type SellerFilters, type SellerRow } from "./sellersModel";

export interface SellersDirectoryProps {
  range: { from: Date; to: Date };
  onOpen: (userId: string) => void;
  enabled: boolean;
  /** A ficha do seller e os popups dela, dentro da página. */
  children?: ReactNode;
}

type State = "all" | "kyc" | "approved" | "frozen" | "blocked" | "rejected" | "white" | "black" | "unset";
const STATES: { value: State; label: string }[] = [
  { value: "all", label: "Todas as situações" }, { value: "kyc", label: "Cadastro pendente" }, { value: "approved", label: "Aprovadas" },
  { value: "frozen", label: "Saldo congelado" }, { value: "blocked", label: "Bloqueadas" }, { value: "rejected", label: "Cadastro recusado" },
  { value: "white", label: "Classificadas White" }, { value: "black", label: "Classificadas Black" }, { value: "unset", label: "Sem classificação" },
];
type Risk = "all" | "any" | "med" | "chargeback" | "refund";
const RISKS: { value: Risk; label: string }[] = [
  { value: "all", label: "Todas as ocorrências" }, { value: "any", label: "Com alguma ocorrência" }, { value: "med", label: "Com MED Pix" },
  { value: "chargeback", label: "Com chargeback" }, { value: "refund", label: "Com reembolso" },
];
type Sort = "volume" | "sales" | "med" | "chargeback" | "refund" | "newest";
const SORTS: { value: Sort; label: string }[] = [
  { value: "volume", label: "Maior volume" }, { value: "sales", label: "Mais vendas" }, { value: "med", label: "Mais MED Pix" },
  { value: "chargeback", label: "Mais chargebacks" }, { value: "refund", label: "Mais reembolsos" }, { value: "newest", label: "Cadastros recentes" },
];
const MAX_SEARCH = 120;

const columns: Column<SellerRow>[] = [
  { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={r.full_name || "Sem nome"} secondary={r.email ?? "Sem e-mail"} /> },
  {
    key: "status", header: "Situação", card: "hide", cell: (r) => {
      const s = accountStatus(r.account_status);
      return <span className="ss-badges"><StatusBadge tone={s.tone}>{s.label}</StatusBadge>{r.balance_frozen && <StatusBadge tone="info">Saldo congelado</StatusBadge>}</span>;
    },
  },
  { key: "type", header: "Classificação", soft: true, tabular: true, cell: (r) => sellerTypeLabel(r.seller_type) },
  { key: "sales", header: "Vendas", align: "end", tabular: true, cell: (r) => <MoneyCell value={count(r.sales)} sub={plural(r.attempts, "tentativa", "tentativas")} /> },
  { key: "volume", header: "Volume aprovado", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.volume)} /> },
  {
    key: "risk", header: "Ocorrências", align: "end", cell: (r) => {
      const text = occurrencesText(r);
      const n = r.med + r.chargebacks + r.refunds;
      return text ? <MoneyCell value={plural(n, "ocorrência", "ocorrências")} tone="bad" sub={text} /> : <span className="ss-soft">Nenhuma</span>;
    },
  },
];

/** Sellers: todas as contas com vendas, ocorrências e situação no período do cabeçalho. A linha abre a ficha. */
export function SellersDirectory({ range, onOpen, enabled, children }: SellersDirectoryProps) {
  const [filters, setFilters] = useState<SellerFilters>(initialSellerFilters);
  const [search, setSearch] = useState("");
  const query = useSellersPage(range, filters, enabled);
  const change = (next: Partial<SellerFilters>) => setFilters((previous) => ({ ...previous, ...next, page: 0 }));

  // a busca aplica sozinha, 300 ms depois da última tecla
  useEffect(() => {
    const t = window.setTimeout(() => {
      const term = search.trim().slice(0, MAX_SEARCH);
      setFilters((previous) => (previous.search === term ? previous : { ...previous, search: term, page: 0 }));
    }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const data = query.data;
  const s = data?.summary;
  const total = data?.total ?? 0;
  const dash = query.isError ? "Indisponível" : "Carregando";
  const occurrences = s ? s.med + s.chargebacks : 0;
  const filtered = filters.state !== "all" || filters.risk !== "all" || filters.sellingOnly || !!filters.search;
  const clear = () => { setSearch(""); setFilters({ ...initialSellerFilters, sort: filters.sort }); };

  return (
    <AdminPage title="Sellers" description="Todas as contas, com vendas e ocorrências no período escolhido.">
      <StatRow cols={4} label="Números do período">
        <Stat label="Contas cadastradas" value={s ? count(s.registered) : "—"} hint={s ? "Sem as contas da equipe" : dash}
          onClick={s ? () => change({ state: "all", risk: "all", sellingOnly: false }) : undefined} actionLabel="Mostrar todas as contas" />
        <Stat label="Vendendo no período" value={s ? count(s.selling) : "—"} hint={s ? `Volume aprovado de ${money(s.volume)}` : dash}
          onClick={s ? () => change({ sellingOnly: true }) : undefined} actionLabel="Mostrar só quem vendeu" />
        <Stat label="Cadastros pendentes" value={s ? count(s.kyc) : "—"} hint={s ? "Sem documentos ou em análise" : dash} tone={s && s.kyc > 0 ? "warn" : "neutral"}
          onClick={s ? () => change({ state: "kyc" }) : undefined} actionLabel="Mostrar cadastros pendentes" />
        <Stat label="MED Pix e chargebacks" value={s ? count(occurrences) : "—"} tone={occurrences > 0 ? "bad" : "neutral"}
          hint={s ? (occurrences ? `${plural(s.med, "MED Pix", "MED Pix")}, ${plural(s.chargebacks, "chargeback", "chargebacks")}` : "Nenhum no período") : dash}
          onClick={s ? () => change({ risk: "any" }) : undefined} actionLabel="Mostrar contas com ocorrência" />
      </StatRow>

      <Toolbar end={<>
        {filtered && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {data && <ResultCount>{plural(total, "seller", "sellers")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar seller" placeholder="Nome, e-mail ou ID" value={search} onChange={(v) => setSearch(v.slice(0, MAX_SEARCH))} />
        <FilterSelect<State> label="Filtrar por situação" value={filters.state as State} onChange={(state) => change({ state })} options={STATES} />
        <FilterSelect<Risk> label="Filtrar por ocorrência" value={filters.risk as Risk} onChange={(risk) => change({ risk })} options={RISKS} />
        <FilterSelect<Sort> label="Ordenar sellers" value={filters.sort as Sort} onChange={(sort) => change({ sort })} options={SORTS} />
        <Segmented<"all" | "selling"> label="Vendas no período" value={filters.sellingOnly ? "selling" : "all"} onChange={(v) => change({ sellingOnly: v === "selling" })}
          options={[{ value: "all", label: "Todas" }, { value: "selling", label: "Só quem vendeu" }]} />
      </Toolbar>

      <DataTable<SellerRow>
        caption="Sellers"
        columns={columns}
        rows={data?.rows ?? []}
        rowKey={(r) => r.user_id}
        onRowClick={(r) => onOpen(r.user_id)}
        rowLabel={(r) => `Abrir ficha de ${r.full_name || r.email || "seller sem nome"}`}
        rowTone={(r) => (r.chargebacks + r.med > 0 ? "bad" : undefined)}
        cardMeta={(r) => {
          const st = accountStatus(r.account_status);
          return <span className="ss-badges"><StatusBadge tone={st.tone}>{st.label}</StatusBadge>{r.balance_frozen && <StatusBadge tone="info">Saldo congelado</StatusBadge>}</span>;
        }}
        loading={query.isPending}
        stale={query.isPlaceholderData}
        error={query.isError && !query.isFetching ? { title: "Não foi possível carregar os sellers.", text: friendlyError(query.error, "Tente de novo em instantes."), onRetry: () => void query.refetch() } : null}
        empty={<EmptyState icon={Users} title="Nenhum seller aqui"
          text={filtered ? "Nenhuma conta bate com esses filtros neste período." : "Ainda não há contas de seller."}
          action={filtered ? { label: "Limpar filtros", onClick: clear } : undefined} />}
        footer={<Pager page={filters.page + 1} pageSize={data?.page_size ?? 25} total={total} onPage={(p) => setFilters((previous) => ({ ...previous, page: p - 1 }))} busy={query.isFetching} noun="sellers" />}
      />
      {children}
    </AdminPage>
  );
}
