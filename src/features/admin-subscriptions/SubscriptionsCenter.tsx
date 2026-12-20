import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Layers, Repeat } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Segmented, Stat, StatRow, Toolbar, ViewTabs,
  count, money, type BadgeSpec,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { LIST_REFRESH_MS, clampSearch, niceError, plural, useClampPage } from "@/features/admin-crescimento/shared";
import { planCardMeta, planColumns, planRowLabel, subCardMeta, subColumns, subRowLabel } from "./subscriptionsColumns";
import { PlanSheet, SubscriptionSheet } from "./SubscriptionSheet";
import { PAGE_SIZE, PLAN_PILLS, SUB_PILLS, parsePlansPage, parseSubsPage, type PlanFilter, type PlanItem, type SubFilter, type SubItem, type View } from "./subscriptionsModel";

type Open = { kind: "sub"; id: string; seed: SubItem | null } | { kind: "plan"; id: string; seed: PlanItem | null } | null;

/** Assinaturas e planos recorrentes de todos os sellers: quem assina, o que está atrasado e a ação de pausar plano ou cancelar assinatura. Só administrador. */
export default function SubscriptionsCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminPage title="Assinaturas" refresh={false}>
        <EmptyState icon={Repeat} title="As assinaturas são do administrador" text="Peça ao administrador para revisar um plano ou uma assinatura." />
      </AdminPage>
    );
  }
  return <Center />;
}

function Center() {
  const [view, setView] = useState<View>("subscriptions");
  const [subFilter, setSubFilter] = useState<SubFilter>("all");
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  // Uma busca e uma página por visão: o servidor procura coisas diferentes em cada uma.
  const [searchS, setSearchS] = useState("");
  const [searchP, setSearchP] = useState("");
  const [pageS, setPageS] = useState(1);
  const [pageP, setPageP] = useState(1);
  const [open, setOpen] = useState<Open>(null);
  const debS = useDebouncedValue(searchS.trim());
  const debP = useDebouncedValue(searchP.trim());
  const bySub = view === "subscriptions";

  // Números do topo: independentes da visão, da busca e da página.
  const oq = useQuery({
    queryKey: ["admin-subscriptions", "overview"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_subscriptions_page" as never, { _filter: "all", _search: null, _page: 1, _page_size: 1 } as never);
      if (error) throw error;
      return parseSubsPage(data).program;
    },
    refetchInterval: LIST_REFRESH_MS,
  });

  const sq = useQuery({
    queryKey: ["admin-subscriptions", subFilter, debS, pageS],
    enabled: bySub,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_subscriptions_page" as never, { _filter: subFilter, _search: debS || null, _page: pageS, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseSubsPage(data);
    },
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });

  const pq = useQuery({
    queryKey: ["admin-subscription-plans", planFilter, debP, pageP],
    enabled: !bySub,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_subscription_plans_page" as never, { _filter: planFilter, _search: debP || null, _page: pageP, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parsePlansPage(data);
    },
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });

  useClampPage(pageS, setPageS, sq.data, PAGE_SIZE, !sq.isPlaceholderData);
  useClampPage(pageP, setPageP, pq.data, PAGE_SIZE, !pq.isPlaceholderData);

  const prog = oq.data ?? null;
  const ss = sq.data?.summary;
  const ps = pq.data?.summary;
  const dash = oq.isError ? "Indisponível" : "Carregando";
  const badge: BadgeSpec | null = !prog && oq.isError ? { tone: "bad", label: "Não foi possível carregar" } : null;

  const filtersS = subFilter !== "all" || !!searchS.trim();
  const filtersP = planFilter !== "all" || !!searchP.trim();
  const clearS = () => { setSubFilter("all"); setSearchS(""); setPageS(1); };
  const clearP = () => { setPlanFilter("all"); setSearchP(""); setPageP(1); };
  const showLate = () => { setView("subscriptions"); setSubFilter("late"); setPageS(1); };
  const showPlans = () => { setView("plans"); };

  return (
    <AdminPage title="Assinaturas" description="Planos e assinaturas cadastrados pelos sellers. A cobrança automática de cada ciclo ainda não existe." badge={badge}>
      <StatRow cols={4} label="Assinaturas">
        <Stat label="Ativas" value={prog ? count(prog.active) : "—"} hint={prog ? (prog.trial > 0 ? `Mais ${count(prog.trial)} em teste` : `${count(prog.subs)} no total`) : dash} />
        <Stat label="Atrasadas" value={prog ? count(prog.late) : "—"} tone={prog && prog.late > 0 ? "warn" : "neutral"}
          hint={prog ? (prog.late > 0 ? "Ver as atrasadas" : "Nenhuma atrasada") : dash} onClick={prog && prog.late > 0 ? showLate : undefined} actionLabel="Filtrar as assinaturas atrasadas" />
        <Stat label="Receita mensal estimada" value={prog ? money(prog.monthly) : "—"} hint={prog ? "Pelo preço do plano, só ativas" : dash} />
        <Stat label="Planos no ar" value={prog ? count(prog.plans_live) : "—"}
          hint={prog ? (prog.plans === 0 ? "Nenhum plano criado" : `de ${count(prog.plans)}${prog.plans_held > 0 ? `, ${count(prog.plans_held)} pausados pela equipe` : ""}`) : dash}
          onClick={prog && prog.plans > 0 ? showPlans : undefined} actionLabel="Ver os planos" />
      </StatRow>

      <ViewTabs<View> label="Visão" value={view} onChange={setView} panelId="sub-lista" tabs={[
        { value: "subscriptions", label: "Assinaturas", count: prog?.subs },
        { value: "plans", label: "Planos", count: prog?.plans },
      ]} />

      {bySub ? (
        <Toolbar end={<>
          {filtersS && <AdminButton variant="quiet" size="sm" onClick={clearS}>Limpar filtros</AdminButton>}
          {sq.data && <ResultCount>{plural(sq.data.total, "assinatura", "assinaturas")}</ResultCount>}
        </>}>
          <SearchInput label="Buscar assinatura" placeholder="Assinante, plano ou seller" value={searchS} onChange={(v) => { setSearchS(clampSearch(v)); setPageS(1); }} />
          <Segmented<SubFilter> label="Situação das assinaturas" value={subFilter} onChange={(v) => { setSubFilter(v); setPageS(1); }}
            options={SUB_PILLS.map((p) => ({ ...p, count: ss ? count(ss[p.value]) : null }))} />
        </Toolbar>
      ) : (
        <Toolbar end={<>
          {filtersP && <AdminButton variant="quiet" size="sm" onClick={clearP}>Limpar filtros</AdminButton>}
          {pq.data && <ResultCount>{plural(pq.data.total, "plano", "planos")}</ResultCount>}
        </>}>
          <SearchInput label="Buscar plano" placeholder="Plano, produto ou seller" value={searchP} onChange={(v) => { setSearchP(clampSearch(v)); setPageP(1); }} />
          <Segmented<PlanFilter> label="Situação dos planos" value={planFilter} onChange={(v) => { setPlanFilter(v); setPageP(1); }}
            options={PLAN_PILLS.map((p) => ({ ...p, count: ps ? count(ps[p.value]) : null }))} />
        </Toolbar>
      )}

      <div id="sub-lista" role="tabpanel" aria-label={bySub ? "Assinaturas" : "Planos"}>
        {bySub ? (
          <DataTable<SubItem>
            caption="Assinaturas"
            columns={subColumns}
            rows={sq.data?.items ?? []}
            rowKey={(s) => s.id}
            onRowClick={(s) => setOpen({ kind: "sub", id: s.id, seed: s })}
            rowLabel={subRowLabel}
            cardMeta={subCardMeta}
            rowTone={(s) => (s.status === "past_due" ? "warn" : undefined)}
            loading={sq.isPending}
            stale={sq.isPlaceholderData}
            error={sq.isError && !sq.isFetching ? { title: "Não foi possível carregar as assinaturas.", text: niceError(sq.error, "Tente de novo em instantes."), onRetry: () => void sq.refetch() } : null}
            empty={<EmptyState icon={Repeat} title={filtersS ? "Nenhuma assinatura com esses filtros" : "Nenhuma assinatura"}
              text={filtersS ? "Mude a situação ou a busca." : "Nenhum seller tem assinante. A venda de planos ainda não está ligada no checkout."}
              action={filtersS ? { label: "Limpar filtros", onClick: clearS } : undefined} />}
            footer={<Pager page={pageS} pageSize={PAGE_SIZE} total={sq.data?.total ?? 0} onPage={setPageS} busy={sq.isFetching} noun="assinaturas" />}
          />
        ) : (
          <DataTable<PlanItem>
            caption="Planos de assinatura"
            columns={planColumns}
            rows={pq.data?.items ?? []}
            rowKey={(p) => p.id}
            onRowClick={(p) => setOpen({ kind: "plan", id: p.id, seed: p })}
            rowLabel={planRowLabel}
            cardMeta={planCardMeta}
            loading={pq.isPending}
            stale={pq.isPlaceholderData}
            error={pq.isError && !pq.isFetching ? { title: "Não foi possível carregar os planos.", text: niceError(pq.error, "Tente de novo em instantes."), onRetry: () => void pq.refetch() } : null}
            empty={<EmptyState icon={Layers} title={filtersP ? "Nenhum plano com esses filtros" : "Nenhum plano cadastrado"}
              text={filtersP ? "Mude a situação ou a busca." : "A tela de planos do seller está desligada, então nenhum plano novo aparece por enquanto."}
              action={filtersP ? { label: "Limpar filtros", onClick: clearP } : undefined} />}
            footer={<Pager page={pageP} pageSize={PAGE_SIZE} total={pq.data?.total ?? 0} onPage={setPageP} busy={pq.isFetching} noun="planos" />}
          />
        )}
      </div>

      <SubscriptionSheet id={open?.kind === "sub" ? open.id : null} seed={open?.kind === "sub" ? open.seed : null} onClose={() => setOpen(null)}
        onOpenPlan={(id) => setOpen({ kind: "plan", id, seed: null })} />
      <PlanSheet id={open?.kind === "plan" ? open.id : null} seed={open?.kind === "plan" ? open.seed : null} onClose={() => setOpen(null)}
        onOpenSub={(id) => setOpen({ kind: "sub", id, seed: null })} />
    </AdminPage>
  );
}
