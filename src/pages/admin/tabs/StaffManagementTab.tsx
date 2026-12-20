import "@/features/staff/staffAdmin.css";
import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { UserCog, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, ResultCount, RowActions, RowMenu, SearchInput, Segmented, Stat, StatRow, StatusBadge, Toolbar, ViewTabs,
  count, type Column, type ViewTab,
} from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { logAdminAction } from "@/lib/auditLog";
import { functionErrorMessage } from "@/lib/functionError";
import { AssignSellerDialog, PortfolioView, useAssignments } from "@/features/staff/StaffAssignment";
import { StaffCreateDialog } from "@/features/staff/StaffCreateDialog";
import { StaffSheet } from "@/features/staff/StaffSheet";
import { matchesSearch, pctText, permissionCountText, sortMembers, staffServerError, day, type StaffMember, type StaffRole, type StaffSort } from "@/features/staff/staffModel";
import { staffTeamKey, useStaffTeam } from "@/features/staff/useStaffTeam";
import { StaffPasswordDialog, type StaffPasswordTarget } from "./StaffPasswordDialog";

interface Props {
  profiles: Tables<"profiles">[];
  /** Mantido pela casca; a tela não depende mais da lista de perfis dela. */
  onReload?: () => void;
  role: "employee" | "manager";
}

type Situation = "all" | "active" | "frozen";
type View = "staff" | "partners" | "portfolio";

const SORTS: Record<"employee" | "manager", { value: StaffSort; label: string }[]> = {
  employee: [{ value: "name", label: "Ordenar por nome" }, { value: "permissions", label: "Mais permissões" }],
  manager: [{ value: "name", label: "Ordenar por nome" }, { value: "pct", label: "Maior comissão" }, { value: "sellers", label: "Mais sellers" }, { value: "permissions", label: "Mais permissões" }],
};

/**
 * Funcionários e Gerentes: a mesma tela com dois papéis. Funcionários tem a visão Sócios; Gerentes tem a visão
 * Carteiras. A linha abre a ficha da conta (permissões, pisos, comissão, carteira e histórico).
 */
export default function StaffManagementTab({ profiles, role }: Props) {
  const isManager = role === "manager";
  const qc = useQueryClient();
  const team = useStaffTeam(role);
  const partners = useStaffTeam("partner");
  const assignments = useAssignments(isManager);
  const sensitive = useSensitiveConfirm("Confirme sua senha");

  const [view, setView] = useState<View>("staff");
  const [search, setSearch] = useState("");
  const [situation, setSituation] = useState<Situation>("all");
  const [sort, setSort] = useState<StaffSort>("name");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [password, setPassword] = useState<StaffPasswordTarget | null>(null);
  const [accessBusy, setAccessBusy] = useState(false);
  const running = useRef(false);

  const showingPartners = !isManager && view === "partners";
  const source = showingPartners ? partners : team;
  const rows = useMemo(() => source.data ?? [], [source.data]);
  const managers = isManager ? (team.data ?? []) : [];
  const filtered = useMemo(() => sortMembers(
    rows.filter((r) => (situation === "all" || (situation === "frozen" ? r.frozen : !r.frozen)) && matchesSearch(search, r.name, r.email)),
    sort,
  ), [rows, situation, search, sort]);
  const all = [...(team.data ?? []), ...(partners.data ?? [])];
  const open = all.find((r) => r.user_id === openId) ?? null;

  const staff = team.data ?? [];
  const activeStaff = staff.filter((r) => !r.frozen);
  const frozen = staff.filter((r) => r.frozen).length;
  const known = !!team.data;
  const dash = team.isError ? "Indisponível" : "Carregando";

  const toggleFreeze = (m: StaffMember) => {
    if (running.current) return;
    const freeze = !m.frozen;
    sensitive.confirm(freeze
      ? `Congelar o acesso de ${m.name}. A pessoa sai do painel na hora e não entra até você descongelar. Carteira, permissões e comissão já ganha continuam como estão.`
      : `Devolver o acesso de ${m.name}. A pessoa volta a entrar com as permissões que já tinha.`, async () => {
      running.current = true; setAccessBusy(true);
      try {
        const { data, error } = await supabase.functions.invoke("admin-manage-staff", { body: { action: freeze ? "freeze" : "unfreeze", target_user_id: m.user_id } });
        if (error || (data as { error?: string } | null)?.error) {
          toast.error(staffServerError(await functionErrorMessage(error, data, "Não foi possível alterar o acesso.")));
          return;
        }
        toast.success(freeze ? `Acesso de ${m.name} congelado.` : `Acesso de ${m.name} devolvido.`);
        await logAdminAction(freeze ? "freeze_staff" : "unfreeze_staff", "staff", m.user_id);
        await qc.invalidateQueries({ queryKey: staffTeamKey(m.role) });
        void qc.invalidateQueries({ queryKey: ["staff-audit", m.user_id] });
      } finally { running.current = false; setAccessBusy(false); }
    });
  };

  const menuFor = (m: StaffMember) => (
    <RowMenu label={`Mais ações de ${m.name}`} items={[
      { label: "Trocar senha", onSelect: () => setPassword({ user_id: m.user_id, name: m.name }), disabled: accessBusy },
      { label: m.frozen ? "Descongelar acesso" : "Congelar acesso", onSelect: () => toggleFreeze(m), danger: !m.frozen, disabled: accessBusy, separatorBefore: true },
    ]} />
  );
  const situationBadge = (m: StaffMember) => (m.frozen ? <StatusBadge tone="info">Congelada</StatusBadge> : <StatusBadge tone="good">Ativa</StatusBadge>);

  const columns: Column<StaffMember>[] = [
    { key: "who", header: "Conta", cell: (m) => <IdentityCell primary={m.name} secondary={m.email ?? (m.missingProfile ? "Perfil não encontrado" : undefined)} /> },
    { key: "status", header: "Situação", card: "hide", cell: situationBadge },
    ...(showingPartners ? [
      { key: "created", header: "Conta criada em", tabular: true, soft: true, cell: (m: StaffMember) => day(m.created_at) || "Sem data" },
    ] : [
      { key: "perms", header: "Permissões", tabular: true, card: "hide" as const, cell: (m: StaffMember) => (m.permissions.length === 0 ? <StatusBadge tone="warn">Nenhuma</StatusBadge> : permissionCountText(m.permissions.length)) },
      ...(isManager ? [
        { key: "pct", header: "Comissão", align: "end" as const, tabular: true, cell: (m: StaffMember) => pctText(m.pct) },
        { key: "sellers", header: "Sellers", align: "end" as const, tabular: true, cell: (m: StaffMember) => count(m.sellers) },
      ] : []),
    ]),
    { key: "act", header: "", align: "end", width: 56, cell: (m) => <RowActions>{menuFor(m)}</RowActions> },
  ];

  const tabs: ViewTab<View>[] = isManager
    ? [{ value: "staff", label: "Gerentes", count: team.data?.length }, { value: "portfolio", label: "Carteiras", count: assignments.data?.rows.length }]
    : [{ value: "staff", label: "Funcionários", count: team.data?.length }, { value: "partners", label: "Sócios", count: partners.data?.length }];

  const avgPct = activeStaff.length ? activeStaff.reduce((s, r) => s + r.pct, 0) / activeStaff.length : 0;
  const totalSellers = staff.reduce((s, r) => s + r.sellers, 0);
  const noPerms = activeStaff.filter((r) => r.permissions.length === 0).length;
  const filtersOn = situation !== "all" || !!search.trim();
  const staffNoun = isManager ? ["gerente", "gerentes"] : ["funcionário", "funcionários"];
  const nounOf = showingPartners ? ["sócio", "sócios"] : isManager ? ["gerente", "gerentes"] : ["funcionário", "funcionários"];

  return (
    <AdminPage
      title={isManager ? "Gerentes" : "Funcionários"}
      description={isManager
        ? "Cada gerente cuida da própria carteira e ganha uma parte da taxa das vendas dela."
        : "Funcionários atendem todos os sellers; sócios veem os números e mandam pedidos."}
      actions={isManager && view === "portfolio"
        ? <AdminButton variant="primary" icon={UserPlus} disabled={!team.data?.some((m) => !m.frozen)} onClick={() => setAssignFor("")}>Pôr seller na carteira</AdminButton>
        : <AdminButton variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Criar conta</AdminButton>}
    >
      <StatRow cols={4} label={isManager ? "Números dos gerentes" : "Números da equipe"}>
        <Stat label="Ativas" value={known ? count(activeStaff.length) : "—"} hint={known ? `de ${count(staff.length)} ${staff.length === 1 ? staffNoun[0] : staffNoun[1]}` : dash} />
        <Stat label="Congeladas" value={known ? count(frozen) : "—"} hint={known ? "sem acesso ao painel" : dash} onClick={known && frozen > 0 ? () => { setView("staff"); setSituation("frozen"); } : undefined} actionLabel="Mostrar as congeladas" />
        {isManager ? <>
          <Stat label="Comissão média" value={known ? pctText(Math.round(avgPct * 100) / 100) : "—"} hint={known ? "da taxa, entre os ativos" : dash} />
          <Stat label="Sellers em carteira" value={known ? count(totalSellers) : "—"} hint={assignments.data?.defaultManager ? `Sellers novos vão para ${managers.find((m) => m.user_id === assignments.data?.defaultManager)?.name ?? "um gerente"}` : known ? "Ninguém recebe os sellers novos" : dash}
            onClick={() => setView("portfolio")} actionLabel="Abrir Carteiras" />
        </> : <>
          <Stat label="Sem permissão" value={known ? count(noPerms) : "—"} hint={known ? (noPerms ? "ativas que não conseguem fazer nada" : "todas as ativas têm alguma") : dash} tone={noPerms > 0 ? "warn" : "neutral"} />
          <Stat label="Sócios" value={partners.data ? count(partners.data.length) : "—"} hint={partners.data ? "entram por /socio" : partners.isError ? "Indisponível" : "Carregando"} onClick={() => setView("partners")} actionLabel="Abrir Sócios" />
        </>}
      </StatRow>

      <ViewTabs<View> label={isManager ? "Visão dos gerentes" : "Visão da equipe"} value={view} onChange={(v) => { setView(v); setSearch(""); setSituation("all"); }} tabs={tabs} panelId="staff-lista" />

      <div id="staff-lista" role="tabpanel" className="au-page-body">
        {view === "portfolio" ? (
          <PortfolioView managers={managers} profiles={profiles} />
        ) : (
          <>
            <Toolbar end={<>
              {filtersOn && <AdminButton variant="quiet" size="sm" onClick={() => { setSearch(""); setSituation("all"); }}>Limpar filtros</AdminButton>}
              {source.data && <ResultCount>{count(filtered.length)} {filtered.length === 1 ? nounOf[0] : nounOf[1]}</ResultCount>}
            </>}>
              <SearchInput label="Buscar conta" placeholder="Nome ou e-mail" value={search} onChange={setSearch} />
              <Segmented<Situation> label="Situação" value={situation} onChange={setSituation} options={[
                { value: "all", label: "Todas" },
                { value: "active", label: "Ativas", count: source.data ? rows.filter((r) => !r.frozen).length : null },
                { value: "frozen", label: "Congeladas", count: source.data ? rows.filter((r) => r.frozen).length : null },
              ]} />
              {!showingPartners && <FilterSelect<StaffSort> label="Ordenar" value={sort} onChange={setSort} options={SORTS[role]} />}
            </Toolbar>
            <DataTable<StaffMember>
              caption={showingPartners ? "Sócios" : isManager ? "Gerentes" : "Funcionários"}
              columns={columns}
              rows={filtered}
              rowKey={(m) => m.user_id}
              onRowClick={(m) => setOpenId(m.user_id)}
              rowLabel={(m) => `Abrir a conta de ${m.name}`}
              cardMeta={(m) => <>{situationBadge(m)}{!showingPartners && (m.permissions.length === 0 ? <StatusBadge tone="warn">Nenhuma permissão</StatusBadge> : <span>{permissionCountText(m.permissions.length)} permissões</span>)}</>}
              loading={source.isPending}
              error={source.isError ? { title: "Não foi possível carregar a equipe.", text: "Isso não quer dizer que não existam contas. " + staffServerError(source.error, "Tente de novo em instantes."), onRetry: () => void source.refetch(), retrying: source.isFetching } : null}
              empty={<EmptyState icon={isManager ? Users : UserCog}
                title={rows.length ? "Nenhuma conta com esses filtros" : showingPartners ? "Nenhum sócio ainda" : "Nenhuma conta ainda"}
                text={rows.length ? "Limpe a busca ou troque a situação." : "Use \"Criar conta\" para adicionar."}
                action={rows.length ? { label: "Limpar filtros", onClick: () => { setSearch(""); setSituation("all"); } } : { label: "Criar conta", onClick: () => setCreating(true) }} />}
            />
          </>
        )}
      </div>

      <StaffSheet member={open} managers={managers} profiles={profiles} onClose={() => setOpenId(null)}
        onPassword={(m) => setPassword({ user_id: m.user_id, name: m.name })} onToggleFreeze={toggleFreeze} accessBusy={accessBusy}
        onAddSeller={(id) => setAssignFor(id)} />
      <StaffCreateDialog open={creating} onClose={() => setCreating(false)} roles={isManager ? ["manager"] : view === "partners" ? ["partner", "employee"] : ["employee", "partner"]} />
      {isManager && <AssignSellerDialog open={assignFor !== null} onClose={() => setAssignFor(null)} managers={managers} assignments={assignments.data?.rows ?? []} initialManager={assignFor || undefined} />}
      <StaffPasswordDialog target={password} onClose={() => setPassword(null)} />
      {sensitive.dialog}
    </AdminPage>
  );
}
