import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Notice, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs, count, money, useLastValue,
} from "@/features/admin-ui";
import { LIST_REFRESH_MS, SEARCH_MAX, forgetItem, matchesSearch, niceError, useClock } from "@/features/admin-corridas/shared";
import { uniqueChannelName } from "@/lib/realtime";
import { RaceDialog } from "./RaceDialog";
import { RaceSheet } from "./RaceSheet";
import { DETAIL_KEY, LIST_KEY, callRpc, useRefreshRace } from "./raceApi";
import { raceCardMeta, raceColumns, raceRowLabel, raceRowTone } from "./raceColumns";
import { heroStatus, matchesView, parseRaces, plural, timeLeft, type RaceItem, type RaceView } from "./raceModel";

/** Corridas de faturamento: criar, colocar no ar, ranking, prêmios e quem leva cada um. Só administrador. */
export default function RaceCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminPage title="Corridas" refresh={false}>
        <EmptyState icon={Flag} title="A gestão das corridas é do administrador" text="Peça ao administrador para acompanhar as corridas." />
      </AdminPage>
    );
  }
  return <Center />;
}

const VIEWS: Array<{ value: RaceView; label: string }> = [
  { value: "all", label: "Todas" }, { value: "running", label: "Em andamento" }, { value: "upcoming", label: "Agendadas" }, { value: "ended", label: "Encerradas" },
];

function Center() {
  const qc = useQueryClient();
  const refresh = useRefreshRace();
  const now = useClock();
  const [view, setView] = useState<RaceView>("all");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const shownId = useLastValue(openId);

  // A lista também relê a cada minuto: as vendas mudam participantes e faturamento sem passar pelo realtime (bug B3).
  const q = useQuery({
    queryKey: [...LIST_KEY],
    queryFn: async () => parseRaces(await callRpc("get_admin_races")),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });

  // outra pessoa da equipe mexeu na corrida, num prêmio ou num valor fixo: atualiza, mas espera a rajada passar
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(timer); timer = setTimeout(refresh, 800); };
    const ch = supabase.channel(uniqueChannelName("admin-race-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "revenue_races" }, bump)
      .on("postgres_changes", { event: "*", schema: "public", table: "revenue_race_prizes" }, bump)
      .on("postgres_changes", { event: "*", schema: "public", table: "revenue_race_overrides" }, bump)
      .subscribe();
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const live = items.find((r) => r.is_live) ?? null;
  const rows = items.filter((r) => matchesView(r, view, now) && matchesSearch(r.title, search));
  const counts = q.data ? Object.fromEntries(VIEWS.map((v) => [v.value, items.filter((r) => matchesView(r, v.value, now)).length])) : null;
  const filtered = view !== "all" || !!search.trim();
  const clear = () => { setView("all"); setSearch(""); };
  const dash = q.isError ? "Indisponível" : "Carregando";
  const left = live ? timeLeft(live, now) : null;
  const seed: RaceItem | null = items.find((r) => r.id === shownId) ?? null;

  const onDeleted = (id: string) => {
    setOpenId(null);
    forgetItem(qc, LIST_KEY, DETAIL_KEY, id);
    void qc.invalidateQueries({ queryKey: LIST_KEY });
  };

  return (
    <AdminPage title="Corridas" badge={heroStatus(q.data, q.isError, now)}
      description="A disputa de faturamento que os sellers veem em Premiações: período, prêmios e ranking."
      actions={<AdminButton variant="primary" icon={Plus} onClick={() => setCreateOpen(true)}>Nova corrida</AdminButton>}>
      {q.data && !live && items.length > 0 ? (
        <Notice tone="info">Nenhuma corrida no ar: os sellers não veem corrida em Premiações.</Notice>
      ) : (q.data?.items.length ?? 1) > 0 && (
        <StatRow cols={4} label="Corrida no ar">
          <Stat label="Tempo restante" value={left ? left.value : "—"} tone={left?.tone ?? "neutral"} hint={live ? live.title : dash}
            onClick={live ? () => setOpenId(live.id) : undefined} actionLabel="Abrir a corrida no ar" />
          <Stat label="Participantes" value={live ? count(live.participants) : "—"} hint={live ? "Com venda paga no período" : dash} />
          <Stat label="Faturamento no período" value={live ? money(live.revenue_cents / 100) : "—"} hint={live ? plural(live.sales, "venda paga", "vendas pagas") : dash} />
          <Stat label="Sem conta no ranking" value={live ? count(live.fictional) : "—"} tone={live && live.fictional > 0 ? "warn" : "neutral"}
            hint={live ? (live.fictional > 0 ? "Os sellers veem como pessoas reais" : "Ninguém") : dash} />
        </StatRow>
      )}

      <ViewTabs<RaceView> label="Fase das corridas" value={view} onChange={setView} panelId="race-lista"
        tabs={VIEWS.map((v) => ({ value: v.value, label: v.label, count: counts ? counts[v.value] : null }))} />

      <Toolbar end={<>
        {filtered && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{plural(rows.length, "corrida", "corridas")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar corrida" placeholder="Nome da corrida" value={search} onChange={(v) => setSearch(v.slice(0, SEARCH_MAX))} />
      </Toolbar>

      <div id="race-lista" role="tabpanel" aria-label="Lista de corridas">
        <DataTable<RaceItem>
          caption="Corridas"
          columns={raceColumns(now)}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          rowLabel={raceRowLabel}
          cardMeta={(r) => raceCardMeta(r, now)}
          rowTone={(r) => raceRowTone(r, now)}
          loading={q.isPending}
          error={q.isError && !q.data ? { title: "Não foi possível carregar as corridas.", text: niceError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={filtered
            ? <EmptyState icon={Flag} title="Nenhuma corrida com esses filtros" text="Mude a fase ou a busca." action={{ label: "Limpar filtros", onClick: clear }} />
            : <EmptyState icon={Flag} title="Nenhuma corrida criada" text="A corrida nasce oculta; você coloca no ar quando o ranking e os prêmios estiverem prontos." action={{ label: "Criar a primeira corrida", onClick: () => setCreateOpen(true) }} />}
          footer={items.length >= 100 ? <span className="co-lede">Mostrando as 100 corridas mais recentes.</span> : undefined}
        />
      </div>

      {shownId && <RaceSheet key={shownId} id={shownId} open={openId === shownId} seed={seed} now={now} onClose={() => setOpenId(null)} onDeleted={onDeleted} />}
      <RaceDialog race={null} open={createOpen} onClose={() => setCreateOpen(false)} onDone={(id) => { refresh(); if (id) setOpenId(id); }} />
    </AdminPage>
  );
}
