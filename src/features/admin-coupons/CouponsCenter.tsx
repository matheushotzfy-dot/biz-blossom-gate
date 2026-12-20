import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Tag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs, count, money,
  type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { LIST_REFRESH_MS, useClampPage } from "@/features/admin-products/catalog";
import { friendlyError } from "@/lib/friendlyError";
import { CouponSheet } from "./CouponSheet";
import { CouponStateCell, couponColumns, couponRowLabel } from "./CouponsList";
import { PAGE_SIZE, STATUS_PILLS, parseCouponsPage, zeroPriceCount, zeroesPrice, type CouponItem, type StatusFilter } from "./couponsModel";

async function fetchCoupons(status: StatusFilter, search: string, page: number, size: number) {
  const { data, error } = await supabase.rpc("get_admin_coupons_page" as never, { _status: status, _search: search || null, _page: page, _page_size: size } as never);
  if (error) throw error;
  return parseCouponsPage(data);
}

/** Cupons de todos os sellers: o que está no ar, quanto desconto saiu e a pausa da equipe. Só administrador (a casca só monta para admin). */
export default function CouponsCenter(_props: { isAdmin?: boolean }) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<CouponItem | null>(null);

  const q = useQuery({
    queryKey: ["admin-coupons", "list", status, debounced, page],
    queryFn: () => fetchCoupons(status, debounced, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });
  /* números do topo e selo: todos os cupons, sem a busca */
  const overview = useQuery({ queryKey: ["admin-coupons", "overview"], queryFn: () => fetchCoupons("all", "", 1, 1), refetchInterval: LIST_REFRESH_MS });
  useClampPage(page, setPage, q.data, PAGE_SIZE);

  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  const g = overview.data?.summary;
  const filtersActive = status !== "all" || !!search.trim();
  const clear = () => { setStatus("all"); setSearch(""); setPage(1); };
  const go = (v: StatusFilter) => { setStatus(v); setPage(1); };
  const dash = overview.isError ? "Indisponível" : "Carregando";

  const badge: BadgeSpec | null = overview.isError ? { tone: "bad", label: "Não foi possível carregar" }
    : !g ? null
      : zeroPriceCount(g) > 0 ? { tone: "warn", label: `${count(zeroPriceCount(g))} ${zeroPriceCount(g) === 1 ? "cupom no ar zera o preço" : "cupons no ar zeram o preço"}` }
        : null;

  const tabs: ViewTab<StatusFilter>[] = STATUS_PILLS.map((p) => ({ value: p.value, label: p.label, count: s ? s[p.value] : null }));

  return (
    <AdminPage title="Cupons" description="O que os sellers criaram e quanto desconto saiu." badge={badge}>
      <StatRow cols={4} label="Números dos cupons">
        <Stat label="No ar" value={g ? count(g.active) : "—"} hint={g ? `de ${count(g.all)} cupons` : dash} onClick={() => go("active")} actionLabel="Ver os cupons ativos" />
        <Stat label="Vendas com cupom" value={g ? count(g.sales) : "—"} hint={g ? `${count(g.buyers)} ${g.buyers === 1 ? "comprador" : "compradores"}` : dash} />
        <Stat label="Desconto dado" value={g ? money(g.discount) : "—"} hint={g ? "Só vendas pagas" : dash} />
        <Stat label="Pausados pela equipe" value={g ? count(g.held) : "—"} tone={g && g.held > 0 ? "bad" : "neutral"} hint={g ? "O seller não reativa" : dash} onClick={() => go("paused")} actionLabel="Ver os cupons pausados" />
      </StatRow>

      <ViewTabs<StatusFilter> label="Situação dos cupons" value={status} onChange={go} tabs={tabs} panelId="coupon-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(total)} {total === 1 ? "cupom" : "cupons"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar cupom" placeholder="Código, produto, seller ou e-mail" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      </Toolbar>

      <div id="coupon-lista" role="tabpanel" aria-label="Lista de cupons">
        <DataTable<CouponItem>
          caption="Cupons"
          columns={couponColumns}
          rows={items}
          rowKey={(c) => c.id}
          onRowClick={setOpen}
          rowLabel={couponRowLabel}
          rowTone={(c) => (c.state === "held" ? "bad" : c.state === "active" && zeroesPrice(c) ? "warn" : undefined)}
          cardMeta={(c) => <CouponStateCell c={c} />}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar os cupons.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={Tag} title={filtersActive ? "Nenhum cupom aqui" : "Nenhum cupom criado ainda"}
            text={filtersActive ? "Nenhum cupom bate com esses filtros." : "Quando um seller criar um cupom, ele aparece aqui."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="cupons" />}
        />
      </div>

      <CouponSheet id={open?.id ?? null} seed={open} onClose={() => setOpen(null)} />
    </AdminPage>
  );
}
