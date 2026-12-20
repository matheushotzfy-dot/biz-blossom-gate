import { useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Target } from "lucide-react";
import {
  AdminButton, AdminPage, DataTable, EmptyState, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs, count, useLastValue,
} from "@/features/admin-ui";
import { LIST_REFRESH_MS, SEARCH_MAX, forgetItem, matchesSearch, niceError, useClock } from "@/features/admin-corridas/shared";
import { GoalDialog } from "./GoalDialog";
import { GoalSheet } from "./GoalSheet";
import { DETAIL_KEY, LIST_KEY, callRpc, useRefreshGoals } from "./goalsApi";
import { goalCardMeta, goalColumns, goalRowLabel, goalRowTone } from "./goalsColumns";
import { heroStatus, matchesFilter, parseGoals, plural, statsOf, type GoalFilter, type GoalItem } from "./goalsModel";

/** Metas de faturamento com prêmio: criar, acompanhar quem bateu e registrar a entrega do prêmio. Só administrador. */
export default function GoalsCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminPage title="Metas" refresh={false}>
        <EmptyState icon={Target} title="A gestão das metas é do administrador" text="Peça ao administrador para acompanhar as metas." />
      </AdminPage>
    );
  }
  return <Center />;
}

const VIEWS: Array<{ value: GoalFilter; label: string }> = [
  { value: "all", label: "Todas" }, { value: "running", label: "Em andamento" }, { value: "upcoming", label: "Agendadas" },
  { value: "ended", label: "Encerradas" }, { value: "inactive", label: "Inativas" },
];

function Center() {
  const qc = useQueryClient();
  const refresh = useRefreshGoals();
  const now = useClock();
  const [view, setView] = useState<GoalFilter>("all");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const shownId = useLastValue(openId);

  // Sem realtime: as tabelas das metas não estão na publicação do banco, então a assinatura antiga nunca recebia nada (bug B4).
  const q = useQuery({
    queryKey: [...LIST_KEY],
    queryFn: async () => parseGoals(await callRpc("get_admin_goals")),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });

  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const rows = items.filter((g) => matchesFilter(g, view, now) && matchesSearch(g.title, search));
  const counts = q.data ? Object.fromEntries(VIEWS.map((v) => [v.value, items.filter((g) => matchesFilter(g, v.value, now)).length])) : null;
  const s = q.data ? statsOf(items, now) : null;
  const filtered = view !== "all" || !!search.trim();
  const clear = () => { setView("all"); setSearch(""); };
  const dash = q.isError ? "Indisponível" : "Carregando";
  const seed: GoalItem | null = items.find((g) => g.id === shownId) ?? null;

  const onDeleted = (id: string) => {
    setOpenId(null);
    forgetItem(qc, LIST_KEY, DETAIL_KEY, id);
    void qc.invalidateQueries({ queryKey: LIST_KEY });
  };

  return (
    <AdminPage title="Metas" badge={heroStatus(q.data, q.isError, now)}
      description="Metas de faturamento com prêmio. Os sellers ainda não têm tela para ver as metas."
      actions={<AdminButton variant="primary" icon={Plus} onClick={() => setCreateOpen(true)}>Nova meta</AdminButton>}>
      {(q.data?.items.length ?? 1) > 0 && (
        <StatRow cols={4} label="Metas">
          <Stat label="Em andamento" value={s ? count(s.live) : "—"} hint={q.data ? `De ${plural(q.data.total, "meta criada", "metas criadas")}` : dash}
            onClick={s && s.live > 0 ? () => setView("running") : undefined} actionLabel="Mostrar as metas em andamento" />
          <Stat label="Bateram a meta" value={s ? count(s.reachedLive) : "—"} hint={s ? "Nas metas em andamento" : dash} />
          <Stat label="Prêmios a entregar" value={s ? count(s.toDeliver) : "—"} tone={s && s.toDeliver > 0 ? "warn" : "neutral"} hint={s ? (s.toDeliver > 0 ? "Bateram e falta entregar" : "Nada pendente") : dash} />
          <Stat label="Prêmios entregues" value={s ? count(s.delivered) : "—"} hint={s ? "Registrados nesta tela" : dash} />
        </StatRow>
      )}

      <ViewTabs<GoalFilter> label="Situação das metas" value={view} onChange={setView} panelId="goal-lista"
        tabs={VIEWS.map((v) => ({ value: v.value, label: v.label, count: counts ? counts[v.value] : null }))} />

      <Toolbar end={<>
        {filtered && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{plural(rows.length, "meta", "metas")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar meta" placeholder="Nome da meta" value={search} onChange={(v) => setSearch(v.slice(0, SEARCH_MAX))} />
      </Toolbar>

      <div id="goal-lista" role="tabpanel" aria-label="Lista de metas">
        <DataTable<GoalItem>
          caption="Metas"
          columns={goalColumns(now)}
          rows={rows}
          rowKey={(g) => g.id}
          onRowClick={(g) => setOpenId(g.id)}
          rowLabel={goalRowLabel}
          cardMeta={(g) => goalCardMeta(g, now)}
          rowTone={goalRowTone}
          loading={q.isPending}
          error={q.isError && !q.data ? { title: "Não foi possível carregar as metas.", text: niceError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={filtered
            ? <EmptyState icon={Target} title="Nenhuma meta com esses filtros" text="Mude a situação ou a busca." action={{ label: "Limpar filtros", onClick: clear }} />
            : <EmptyState icon={Target} title="Nenhuma meta criada" text="A meta nasce inativa; você ativa quando o valor, o período e o prêmio estiverem prontos." action={{ label: "Criar a primeira meta", onClick: () => setCreateOpen(true) }} />}
          footer={q.data && q.data.total > items.length ? <span className="co-lede">Mostrando as {count(items.length)} mais recentes de {count(q.data.total)}.</span> : undefined}
        />
      </div>

      {shownId && <GoalSheet key={shownId} id={shownId} open={openId === shownId} seed={seed} now={now} onClose={() => setOpenId(null)} onDeleted={onDeleted} />}
      <GoalDialog goal={null} locked={false} open={createOpen} onClose={() => setCreateOpen(false)} onDone={(id) => { refresh(); if (id) { setView("all"); setOpenId(id); } }} />
    </AdminPage>
  );
}
