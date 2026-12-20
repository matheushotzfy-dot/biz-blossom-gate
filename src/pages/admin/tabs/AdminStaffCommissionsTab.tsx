import "@/features/staff/staffAdmin.css";
import { useMemo, useState } from "react";
import { Coins, Download } from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, MoneyCell, ResultCount, RowActions, SearchInput, Stat, StatRow, StatusBadge, Toolbar, ViewTabs,
  count, money, useAdminShell, type Column,
} from "@/features/admin-ui";
import { logAdminAction } from "@/lib/auditLog";
import { CommissionSheet } from "@/features/staff/CommissionSheet";
import { commissionsCsv, matchesSearch, pctText, sortCommissions, staffServerError, type CommissionRow, type CommissionSort } from "@/features/staff/staffModel";
import { useCommissions } from "@/features/staff/useCommissions";

interface Props { profiles: Tables<"profiles">[] }

type View = "all" | "balance" | "pending";
type RoleFilter = "all" | "manager" | "employee";

const SORTS: { value: CommissionSort; label: string }[] = [
  { value: "balance", label: "Maior saldo" }, { value: "pending", label: "Maior pedido" }, { value: "accrued", label: "Mais gerado" },
  { value: "clawbacks", label: "Mais estornos" }, { value: "paid", label: "Mais pago" }, { value: "pct", label: "Maior porcentagem" },
];

/** Comissões: quanto cada gerente tem a receber, os pedidos de pagamento e o registro do que foi pago. */
export default function AdminStaffCommissionsTab({ profiles }: Props) {
  const q = useCommissions();
  const shell = useAdminShell();
  const [view, setView] = useState<View>("all");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [sort, setSort] = useState<CommissionSort>("balance");
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const s = q.data?.summary;
  const filtered = useMemo(() => sortCommissions(rows.filter((r) =>
    (view === "all" || (view === "balance" ? r.balance > 0 : r.pendingCount > 0)) && (role === "all" || r.role === role) && matchesSearch(search, r.name, r.email),
  ), view === "pending" && sort === "balance" ? "pending" : sort), [rows, view, role, search, sort]);
  const open = rows.find((r) => r.user_id === openId) ?? null;
  const dash = q.isError ? "Indisponível" : "Carregando";
  const filtersOn = !!search.trim() || role !== "all";

  const exportCsv = () => {
    if (filtered.length === 0) { toast.error("Não há contas para exportar com esses filtros."); return; }
    const url = URL.createObjectURL(new Blob([commissionsCsv(filtered)], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url; a.download = `comissoes-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
    void logAdminAction("data_export", "staff_commissions", "csv", { rows: filtered.length, view });
    toast.success(`${count(filtered.length)} ${filtered.length === 1 ? "conta exportada" : "contas exportadas"}.`);
  };

  const columns: Column<CommissionRow>[] = [
    { key: "who", header: "Conta", cell: (r) => <IdentityCell primary={r.name} secondary={r.role === "employee" ? `Funcionário${r.email ? `, ${r.email}` : ""}` : r.email || undefined} /> },
    { key: "pct", header: "Comissão", align: "end", tabular: true, card: "hide", cell: (r) => (r.role === "manager" ? pctText(r.pct) : "Sem comissão") },
    { key: "accrued", header: "Gerado", align: "end", cell: (r) => <MoneyCell value={money(r.accrued)} /> },
    { key: "clawbacks", header: "Estornos", align: "end", cell: (r) => <MoneyCell value={r.clawbacks > 0 ? `-${money(r.clawbacks)}` : money(0)} tone={r.clawbacks > 0 ? "bad" : "soft"} /> },
    { key: "paid", header: "Pago", align: "end", cell: (r) => <MoneyCell value={money(r.paid)} /> },
    { key: "balance", header: "A pagar", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.balance)} tone={r.balance > 0 ? undefined : "soft"} /> },
    { key: "pending", header: "Pedido", card: "hide", cell: (r) => (r.pendingCount > 0 ? <StatusBadge tone="warn">Pediu {money(r.pendingAmount)}</StatusBadge> : <span className="ae-hint">Nenhum</span>) },
    { key: "act", header: "", align: "end", cell: (r) => (r.pendingCount > 0 ? <RowActions><AdminButton size="sm" onClick={() => setOpenId(r.user_id)}>Pagar pedido</AdminButton></RowActions> : null) },
  ];

  return (
    <AdminPage
      title="Comissões"
      description="Quanto cada gerente tem a receber (uma parte da taxa das vendas da carteira) e o que já foi pago."
      badge={s && s.pendingCount > 0 ? { tone: "warn", label: s.pendingCount === 1 ? "1 pedido de pagamento" : `${s.pendingCount} pedidos de pagamento` } : null}
      actions={<AdminButton icon={Download} disabled={!q.data} onClick={exportCsv}>Exportar CSV</AdminButton>}
    >
      <StatRow cols={4} label="Números das comissões, desde o início">
        <Stat label="A pagar" value={s ? money(s.balance) : "—"} hint={s ? `${count(s.withBalance)} ${s.withBalance === 1 ? "conta com saldo" : "contas com saldo"}` : dash} onClick={s ? () => setView("balance") : undefined} actionLabel="Mostrar quem tem saldo" />
        <Stat label="Pedidos de pagamento" value={s ? money(s.pendingAmount) : "—"} hint={s ? (s.pendingCount ? `${count(s.pendingCount)} esperando você` : "Nenhum esperando") : dash} tone={s && s.pendingCount > 0 ? "warn" : "neutral"}
          onClick={s && s.pendingCount > 0 ? () => setView("pending") : undefined} actionLabel="Mostrar os pedidos" />
        <Stat label="Gerado" value={s ? money(s.accrued) : "—"} hint={s ? `Estornos de ${money(s.clawbacks)} por reembolso total e chargeback` : dash} />
        <Stat label="Pago" value={s ? money(s.paid) : "—"} hint={s ? `${count(s.managers)} ${s.managers === 1 ? "gerente" : "gerentes"}` : dash} />
      </StatRow>

      <ViewTabs<View> label="Contas" value={view} onChange={setView} panelId="comm-lista" tabs={[
        { value: "all", label: "Todas", count: q.data ? rows.length : null },
        { value: "balance", label: "Com saldo", count: s?.withBalance },
        { value: "pending", label: "Pediram pagamento", count: q.data ? rows.filter((r) => r.pendingCount > 0).length : null },
      ]} />

      <Toolbar end={<>
        {filtersOn && <AdminButton variant="quiet" size="sm" onClick={() => { setSearch(""); setRole("all"); }}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(filtered.length)} {filtered.length === 1 ? "conta" : "contas"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar conta" placeholder="Nome ou e-mail" value={search} onChange={setSearch} />
        <FilterSelect<CommissionSort> label="Ordenar" value={sort} onChange={setSort} options={SORTS} />
        {s && s.employees > 0 && <FilterSelect<RoleFilter> label="Filtrar por função" value={role} onChange={setRole} options={[{ value: "all", label: "Todas as funções" }, { value: "manager", label: "Gerentes" }, { value: "employee", label: "Funcionários com histórico" }]} />}
      </Toolbar>

      <div id="comm-lista" role="tabpanel" aria-label="Contas com comissão">
        <DataTable<CommissionRow>
          caption="Comissões por conta"
          columns={columns}
          rows={filtered}
          rowKey={(r) => r.user_id}
          onRowClick={(r) => setOpenId(r.user_id)}
          rowLabel={(r) => `Abrir a comissão de ${r.name}`}
          rowTone={(r) => (r.pendingCount > 0 ? "warn" : undefined)}
          cardMeta={(r) => <>{r.pendingCount > 0 && <StatusBadge tone="warn">Pediu {money(r.pendingAmount)}</StatusBadge>}<span>{r.role === "manager" ? `${pctText(r.pct)} da taxa` : "Funcionário"}</span></>}
          loading={q.isPending}
          error={q.isError ? { title: "Não foi possível carregar as comissões.", text: `Os valores não foram confirmados; não os trate como zero. ${staffServerError(q.error, "")}`.trim(), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={<EmptyState icon={Coins}
            title={rows.length ? "Nenhuma conta aqui" : "Nenhum gerente cadastrado"}
            text={rows.length ? (filtersOn ? "Limpe a busca ou troque o filtro." : view === "pending" ? "Nenhum gerente pediu pagamento." : "Ninguém tem saldo a receber.") : "Crie um gerente na tela Gerentes."}
            action={!rows.length && shell.navigate ? { label: "Abrir Gerentes", onClick: () => shell.navigate?.("managers") } : undefined} />}
        />
      </div>

      <CommissionSheet row={open} profiles={profiles} onClose={() => setOpenId(null)} />
    </AdminPage>
  );
}
