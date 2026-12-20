import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Trophy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, DataTable, EmptyState, Notice, Pager, ResultCount, SearchInput, Segmented, Stat, StatRow, Toolbar, ViewTabs, count,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { agoLabel } from "@/features/admin-errors/errorsModel";
import { AdminFrame } from "@/features/admin-support/AdminFrame";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { claimCardMeta, claimColumns, claimRowLabel } from "./ClaimList";
import { ClaimSheet } from "./ClaimSheet";
import { TierDialog } from "./TierDialog";
import { TiersPanel } from "./TiersPanel";
import { LIST_KEY, callRpc, useRefreshRewards, useTiers } from "./rewardsApi";
import { FILTER_PILLS, PAGE_SIZE, daysLabel, emptyCopy, parseClaimsPage, pillCounts, type ClaimFilter, type ClaimRow, type TierItem } from "./rewardsModel";
import "@/features/admin-support/adminSupport.css";
import "./adminRewards.css";

type View = "pedidos" | "pecas";

/** Premiações: os pedidos de peça dos sellers que bateram uma meta e as peças da página de Premiações deles. Só administrador. */
export default function RewardsCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminFrame title="Premiações">
        <EmptyState icon={Trophy} title="A gestão de premiações é do administrador" text="Peça ao administrador para acompanhar os pedidos." />
      </AdminFrame>
    );
  }
  return <Center />;
}

function Center() {
  const refresh = useRefreshRewards();
  const [view, setView] = useState<View>("pedidos");
  const [filter, setFilter] = useState<ClaimFilter>("open");
  const [search, setSearch] = useState("");
  // o servidor aceita o código com ou sem "#" (e o mesmo termo também busca nome, cidade, rastreio)
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tierOpen, setTierOpen] = useState(false);
  const [tierTarget, setTierTarget] = useState<TierItem | null>(null);
  const openTier = (t: TierItem | null) => { setTierTarget(t); setTierOpen(true); };

  const q = useQuery({
    queryKey: [...LIST_KEY, filter, debounced, page],
    queryFn: async () => ({ ...parseClaimsPage(await callRpc("get_admin_reward_claims_page", { _status: filter, _search: debounced || null, _page: page, _page_size: PAGE_SIZE })), term: debounced }),
    placeholderData: keepPreviousData,
  });
  const tiers = useTiers(view === "pecas");

  // pedido novo, mudança de etapa feita por outra pessoa da equipe, peça editada: atualiza, mas espera a rajada passar
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(timer); timer = setTimeout(refresh, 800); };
    const ch = supabase.channel(uniqueChannelName("admin-rewards-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "reward_claims" }, bump)
      .on("postgres_changes", { event: "*", schema: "public", table: "award_tiers" }, bump)
      .subscribe();
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data = q.data;
  const prog = data?.program ?? null;
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;

  useEffect(() => { if (data && rows.length === 0 && page > 1) setPage(1); }, [data, rows.length, page]);

  const searching = !!debounced;
  const choose = (f: ClaimFilter) => { setFilter(f); setPage(1); };
  const dash = q.isError && !prog ? "Indisponível" : "Carregando";
  const empty = emptyCopy(filter, searching, (prog?.total ?? 0) > 0);
  // buscando, a contagem só aparece quando o servidor contou dentro da busca, e para este termo
  const pills = pillCounts(data, searching, data?.term === debounced);
  const options = useMemo(() => FILTER_PILLS.map((p) => ({ value: p.value, label: p.label, count: pills ? count(pills[p.value]) : null })), [pills]);
  const columns = useMemo(() => claimColumns(), []);

  const items = tiers.data ?? [];
  const live = items.filter((t) => t.is_active);
  const waitingToClaim = live.reduce((n, t) => n + t.waiting_to_claim, 0);
  const openClaims = items.reduce((n, t) => n + t.claims.open, 0);
  const tiersDash = tiers.isError && !tiers.data ? "Indisponível" : "Carregando";

  return (
    <AdminFrame
      title="Premiações"
      description={view === "pedidos" ? "Pedidos de peça dos sellers que bateram uma meta." : "As peças que o seller vê em Premiações, da menor meta para a maior."}
      actions={view === "pecas" ? <AdminButton variant="primary" icon={Plus} onClick={() => openTier(null)}>Nova peça</AdminButton> : undefined}
    >
      {view === "pedidos" ? (
        <StatRow cols={4} label="Números dos pedidos">
          <Stat label="Aguardando análise" value={prog ? count(prog.pending) : "—"} tone={prog && prog.pending > 0 ? "warn" : "neutral"}
            hint={prog ? (prog.pending_since ? `Mais antigo ${agoLabel(prog.pending_since)}` : "Nenhum esperando") : dash}
            onClick={() => choose("pending")} actionLabel="Mostrar os pedidos que aguardam análise" />
          <Stat label="Em preparo ou a caminho" value={prog ? count(prog.in_progress) : "—"} hint={prog ? "Aceitos e ainda não entregues" : dash} />
          <Stat label="Entregues em 30 dias" value={prog ? count(prog.delivered_30d) : "—"} hint={prog ? "Pedidos concluídos" : dash}
            onClick={() => choose("delivered")} actionLabel="Mostrar os pedidos entregues" />
          <Stat label="Pedido até a entrega" value={prog?.median_days_to_deliver != null ? daysLabel(prog.median_days_to_deliver) : "—"}
            hint={prog ? (prog.delivered_sample > 0 ? "Mediana, últimos 90 dias" : "Sem entregas em 90 dias") : dash} />
        </StatRow>
      ) : (
        <StatRow cols={3} label="Números das peças">
          <Stat label="Peças no ar" value={tiers.data ? count(live.length) : "—"} hint={tiers.data ? `De ${count(items.length)} ${items.length === 1 ? "cadastrada" : "cadastradas"}` : tiersDash} tone={tiers.data && items.length > 0 && live.length === 0 ? "warn" : "neutral"} />
          <Stat label="Bateram a meta e não pediram" value={tiers.data ? count(waitingToClaim) : "—"} hint={tiers.data ? "Somando as peças no ar" : tiersDash} />
          <Stat label="Pedidos em andamento" value={tiers.data ? count(openClaims) : "—"} hint={tiers.data ? "Aguardando, em preparo ou a caminho" : tiersDash} />
        </StatRow>
      )}

      {view === "pedidos" && q.isError && data && (
        <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível atualizar os pedidos. A lista é da última leitura.</Notice>
      )}

      <ViewTabs<View> label="Visão de Premiações" value={view} onChange={setView} panelId="apr-painel"
        tabs={[{ value: "pedidos", label: "Pedidos", count: prog?.in_progress != null ? prog.pending + prog.in_progress : null }, { value: "pecas", label: "Peças", count: tiers.data ? items.length : null }]} />

      <div id="apr-painel" role="tabpanel" aria-label={view === "pedidos" ? "Pedidos de premiação" : "Peças de premiação"} className="apr-panel">
        {view === "pedidos" ? (
          <>
            <Toolbar end={data ? <ResultCount>{count(total)} {total === 1 ? "pedido" : "pedidos"}</ResultCount> : undefined}>
              <SearchInput label="Buscar pedidos" placeholder="Seller, destinatário, cidade, rastreio ou código" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
              <Segmented<ClaimFilter> label="Situação do pedido" value={filter} onChange={choose} options={options} />
            </Toolbar>
            <DataTable<ClaimRow>
              caption="Pedidos de premiação"
              columns={columns}
              rows={rows}
              rowKey={(c) => c.id}
              onRowClick={(c) => setSelectedId(c.id)}
              rowLabel={claimRowLabel}
              cardMeta={(c) => claimCardMeta(c)}
              loading={q.isPending}
              stale={q.isPlaceholderData}
              error={q.isError && !data ? { title: "Não foi possível carregar os pedidos.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
              empty={<EmptyState icon={Trophy} title={empty.title} text={empty.subtitle}
                action={(searching || filter !== "open") && (prog?.total ?? 0) > 0 ? { label: "Limpar filtros", onClick: () => { setSearch(""); choose("open"); } } : undefined} />}
              footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun={total === 1 ? "pedido" : "pedidos"} />}
            />
          </>
        ) : (
          <TiersPanel q={tiers} onEdit={openTier} />
        )}
      </div>

      <ClaimSheet id={selectedId} onClose={() => setSelectedId(null)} onOpen={setSelectedId} />
      <TierDialog tier={tierTarget} open={tierOpen} onClose={() => setTierOpen(false)} onDone={refresh} />
    </AdminFrame>
  );
}
