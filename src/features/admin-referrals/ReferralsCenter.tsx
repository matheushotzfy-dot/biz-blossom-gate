import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Share2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, money, type BadgeSpec, type Column,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { LIST_REFRESH_MS, clampSearch, niceError, plural, useClampPage } from "@/features/admin-crescimento/shared";
import { CreateDialog } from "./CreateDialog";
import { ReferralActionDialog, ReferralSheet, type ReferralAction } from "./ReferralSheet";
import { referralCardMeta, referralColumns, referralRowLabel, referralRowTone } from "./referralsColumns";
import { PAGE_SIZE, PILLS, parseRefPage, type Filter, type RefItem } from "./referralsModel";

/** Indicações dos sellers: quem indicou quem, o que falta qualificar e pagar. Só administrador. */
export default function ReferralsCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminPage title="Indicações" refresh={false}>
        <EmptyState icon={Share2} title="As indicações são do administrador" text="Peça ao administrador para revisar uma indicação." />
      </AdminPage>
    );
  }
  return <Center />;
}

function Center() {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [openItem, setOpenItem] = useState<RefItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<ReferralAction | null>(null);

  // A mesma resposta traz a página, a contagem por situação (que respeita a busca) e o programa inteiro (números do topo).
  const q = useQuery({
    queryKey: ["admin-referrals", filter, debounced, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_referrals_page" as never, { _filter: filter, _search: debounced || null, _page: page, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseRefPage(data);
    },
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });
  useClampPage(page, setPage, q.data, PAGE_SIZE, !q.isPlaceholderData);

  const s = q.data?.summary;
  const prog = q.data?.program ?? null;
  const dash = q.isError ? "Indisponível" : "Carregando";
  const badge: BadgeSpec | null = !prog && q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null;
  const searching = !!search.trim();
  const filtersActive = filter !== "all" || searching;
  const clear = () => { setFilter("all"); setSearch(""); setPage(1); };
  const pick = (f: Filter) => { setFilter(f); setPage(1); };

  const payColumn: Column<RefItem> = {
    key: "act", header: "", align: "end", cell: (r) => r.status === "qualified"
      ? <AdminButton size="sm" onClick={() => setAction({ id: r.id, outcome: "paid", referred_email: r.referred_email, referrer_name: r.referrer_name, reward: r.reward_amount })}>Registrar pagamento</AdminButton>
      : null,
  };
  const hasOwed = (q.data?.items ?? []).some((r) => r.status === "qualified");
  const columns = referralColumns(hasOwed ? payColumn : undefined);

  return (
    <AdminPage title="Indicações" badge={badge}
      description="A equipe registra, qualifica e marca o pagamento feito por fora. Nada entra no saldo do seller."
      actions={<AdminButton variant="primary" icon={Plus} onClick={() => setCreating(true)}>Registrar indicação</AdminButton>}>
      <StatRow cols={4} label="Programa de indicação">
        <Stat label="Pendentes" value={prog ? count(prog.pending) : "—"} hint={prog ? (prog.pending > 0 ? `${money(prog.expected)} previstos` : "Nenhuma pendente") : dash}
          onClick={prog && prog.pending > 0 ? () => pick("pending") : undefined} actionLabel="Filtrar as indicações pendentes" />
        <Stat label="A pagar" value={prog ? money(prog.owed) : "—"} tone={prog && prog.owed > 0 ? "warn" : "neutral"}
          hint={prog ? (prog.qualified > 0 ? plural(prog.qualified, "indicação qualificada", "indicações qualificadas") : "Nada a pagar") : dash}
          onClick={prog && prog.qualified > 0 ? () => pick("qualified") : undefined} actionLabel="Filtrar as indicações a pagar" />
        <Stat label="Já pagas" value={prog ? money(prog.paid_amount) : "—"} hint={prog ? plural(prog.paid, "indicação", "indicações") : dash} />
        <Stat label="Indicações" value={prog ? count(prog.total) : "—"} hint={prog ? (prog.total === 0 ? "Nenhuma ainda" : `de ${plural(prog.referrers, "seller", "sellers")}`) : dash} />
      </StatRow>

      <ViewTabs<Filter> label="Situação das indicações" value={filter} onChange={pick} panelId="ref-lista"
        tabs={PILLS.map((p) => ({ value: p.value, label: p.value === "all" ? "Todas" : p.label, count: s ? s[p.value] : null }))} />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{plural(q.data.total, "indicação", "indicações")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar indicação" placeholder="E-mail do indicado ou de quem indicou" value={search} onChange={(v) => { setSearch(clampSearch(v)); setPage(1); }} />
      </Toolbar>

      <div id="ref-lista" role="tabpanel" aria-label="Lista de indicações">
        <DataTable<RefItem>
          caption="Indicações"
          columns={columns}
          rows={q.data?.items ?? []}
          rowKey={(r) => r.id}
          onRowClick={setOpenItem}
          rowLabel={referralRowLabel}
          cardMeta={referralCardMeta}
          rowTone={referralRowTone}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar as indicações.", text: niceError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={Share2} title={filtersActive ? "Nenhuma indicação com esses filtros" : "Nenhuma indicação ainda"}
            text={filtersActive ? "Mude a situação ou a busca." : "Quando um seller avisar que indicou alguém, registre a indicação aqui."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={q.data?.total ?? 0} onPage={setPage} busy={q.isFetching} noun="indicações" />}
        />
      </div>

      <ReferralSheet item={openItem} onClose={() => setOpenItem(null)} />
      <ReferralActionDialog target={action} onClose={() => setAction(null)} />
      <CreateDialog open={creating} onClose={() => setCreating(false)} />
    </AdminPage>
  );
}
