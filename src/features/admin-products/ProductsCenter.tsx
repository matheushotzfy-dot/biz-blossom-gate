import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Package, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs, count,
  type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { friendlyError } from "@/lib/friendlyError";
import { LIST_REFRESH_MS, useClampPage } from "./catalog";
import { ProductSheet } from "./ProductSheet";
import { needsLook, productCardMeta, productColumns, productRowLabel } from "./ProductsList";
import { CLASS_PILLS, PAGE_SIZE, STATUS_PILLS, parseProductsPage, type ClassFilter, type ProductAction, type ProductItem, type StatusFilter } from "./productsModel";

async function fetchProducts(args: { status: StatusFilter; cls: ClassFilter; search: string; page: number; size: number }) {
  const { data, error } = await supabase.rpc("get_admin_products_page" as never, {
    _status: args.status, _class: args.cls === "all" ? null : args.cls, _search: args.search || null, _page: args.page, _page_size: args.size,
  } as never);
  if (error) throw error;
  return parseProductsPage(data);
}

/** Curadoria de produtos: fila de análise, produtos no ar, inativos e apagados. Tudo lido do servidor por página; toda ação passa por RPC com senha e auditoria. */
export default function ProductsCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminPage title="Produtos" refresh={false}>
        <EmptyState icon={Package} title="A curadoria de produtos é do administrador" text="Peça ao administrador para aprovar, desativar ou classificar produtos." />
      </AdminPage>
    );
  }
  return <Center />;
}

function Center() {
  const [status, setStatus] = useState<StatusFilter>("live");
  const [cls, setCls] = useState<ClassFilter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<{ id: string; seed: ProductItem | null } | null>(null);
  const [queue, setQueue] = useState(false);
  const [finding, setFinding] = useState(false);

  const q = useQuery({
    queryKey: ["admin-products", "list", status, cls, debounced, page],
    queryFn: () => fetchProducts({ status, cls, search: debounced, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });
  /* números do topo e selo: a operação inteira, sem busca e sem classe (antes mudavam com a busca) */
  const overview = useQuery({
    queryKey: ["admin-products", "overview"],
    queryFn: () => fetchProducts({ status: "live", cls: "all", search: "", page: 1, size: 1 }),
    refetchInterval: LIST_REFRESH_MS,
  });
  useClampPage(page, setPage, q.data, PAGE_SIZE);

  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  const g = overview.data?.summary;
  const counts = q.data?.classCounts;
  const filtersActive = status !== "live" || cls !== "all" || !!search.trim();
  const clear = () => { setStatus("live"); setCls("all"); setSearch(""); setPage(1); };
  const go = (next: StatusFilter) => { setStatus(next); setPage(1); };
  const dash = overview.isError ? "Indisponível" : "Carregando";

  // erro vale mais que o número antigo: o selo não fica verde depois de uma leitura que falhou
  const badge: BadgeSpec | null = overview.isError ? { tone: "bad", label: "Não foi possível carregar" }
    : !g ? null
      : g.pending_review > 0 ? { tone: "warn", label: `${count(g.pending_review)} esperando análise` }
        : { tone: "good", label: "Nenhum esperando análise" };

  /* Fila: abre o mais antigo em revisão e, depois de cada decisão, o próximo. */
  const openNext = async (skip?: string) => {
    setFinding(true);
    try {
      const next = await fetchProducts({ status: "pending_review", cls: "all", search: "", page: 1, size: 2 });
      const item = next.items.find((i) => i.id !== skip) ?? null;
      if (!item) {
        setOpen(null); setQueue(false);
        toast.success(skip ? "Fila em dia: nenhum outro produto esperando análise." : "Nenhum produto esperando análise.");
        return;
      }
      setOpen({ id: item.id, seed: item });
      setQueue(true);
    } catch (e) {
      toast.error("Não foi possível abrir a fila.", { description: friendlyError(e, "Tente de novo em instantes.") });
    } finally {
      setFinding(false);
    }
  };
  const onDecided = (_a: ProductAction, id: string) => { if (queue) void openNext(id); };

  const tabs: ViewTab<StatusFilter>[] = STATUS_PILLS.map((p) => ({ value: p.value, label: p.label, count: s ? s[p.value] : null }));
  const classOptions = CLASS_PILLS.map((p) => ({ value: p.value, label: counts && p.value !== "all" ? `${p.label} (${count(counts[p.value])})` : p.label }));
  const columns = productColumns((p) => { setQueue(false); setOpen({ id: p.id, seed: p }); });
  const pending = g?.pending_review ?? 0;

  return (
    <AdminPage
      title="Produtos"
      description="Aprove o que entra no ar e tire o que não deveria estar."
      badge={badge}
      actions={<AdminButton variant="primary" busy={finding} disabled={!g || pending === 0} onClick={() => void openNext()}>{g && pending > 0 ? `Analisar fila (${count(pending)})` : "Analisar fila"}</AdminButton>}
    >
      <StatRow cols={4} label="Números da curadoria">
        <Stat label="Esperando análise" value={g ? count(g.pending_review) : "—"} tone={g && g.pending_review > 0 ? "warn" : "neutral"}
          hint={g ? (g.pending_review > 0 ? "Os mais antigos primeiro" : "Fila vazia") : dash} onClick={() => go("pending_review")} actionLabel="Ver os produtos em revisão" />
        <Stat label="No ar" value={g ? count(g.active) : "—"} hint={g ? "Vendendo no checkout" : dash} onClick={() => go("active")} actionLabel="Ver os produtos no ar" />
        <Stat label="Inativos" value={g ? count(g.inactive) : "—"} hint={g ? "Fora do ar" : dash} onClick={() => go("inactive")} actionLabel="Ver os produtos inativos" />
        <Stat label="Apagados" value={g ? count(g.deleted) : "—"} hint={g ? "Dá para restaurar" : dash} onClick={() => go("deleted")} actionLabel="Ver os produtos apagados" />
      </StatRow>

      <ViewTabs<StatusFilter> label="Situação dos produtos" value={status} onChange={go} tabs={tabs} panelId="prod-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(total)} {total === 1 ? "produto" : "produtos"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar produto" placeholder="Produto, seller, e-mail ou código" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <FilterSelect<ClassFilter> label="Filtrar por classe" value={cls} onChange={(v) => { setCls(v); setPage(1); }} options={classOptions} width={200} />
      </Toolbar>

      <div id="prod-lista" role="tabpanel" aria-label="Lista de produtos">
        <DataTable<ProductItem>
          caption="Produtos"
          columns={columns}
          rows={items}
          rowKey={(p) => p.id}
          onRowClick={(p) => { setQueue(false); setOpen({ id: p.id, seed: p }); }}
          rowLabel={productRowLabel}
          rowTone={(p) => (needsLook(p) ? "warn" : undefined)}
          cardMeta={productCardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar os produtos.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={status === "deleted" ? Trash2 : Package}
            title={filtersActive ? "Nenhum produto aqui" : "Nenhum produto cadastrado ainda"}
            text={filtersActive ? "Nenhum produto bate com esses filtros." : "Quando um seller criar um produto, ele aparece aqui."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="produtos" />}
        />
      </div>

      <ProductSheet id={open?.id ?? null} seed={open?.seed ?? null} onClose={() => { setOpen(null); setQueue(false); }} onDecided={onDecided} />
    </AdminPage>
  );
}
