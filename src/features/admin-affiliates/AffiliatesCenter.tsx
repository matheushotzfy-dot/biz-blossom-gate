import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Handshake, Package } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Segmented, Stat, StatRow, Toolbar, ViewTabs,
  count, money, type BadgeSpec,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { ProductSheet } from "@/features/admin-products/ProductSheet";
import { LIST_REFRESH_MS, clampSearch, niceError, plural, useClampPage } from "@/features/admin-crescimento/shared";
import { AffiliateSheet } from "./AffiliateSheet";
import { affiliateCardMeta, affiliateColumns, affiliateRowLabel, productCardMeta, productColumns, productRowLabel } from "./affiliatesColumns";
import { FILTER_PILLS, PAGE_SIZE, parseAffiliatesPage, parseProductsPage, refundAttention, type AffiliateItem, type FilterValue, type ProductItem, type View } from "./affiliatesModel";

/** Programa de afiliados de todos os sellers: quem divulga, quanto vendeu e a ação de pausar quem abusa. Só administrador. */
export default function AffiliatesCenter({ isAdmin = true }: { isAdmin?: boolean }) {
  if (!isAdmin) {
    return (
      <AdminPage title="Afiliados" refresh={false}>
        <EmptyState icon={Handshake} title="A curadoria de afiliados é do administrador" text="Peça ao administrador para revisar ou pausar um afiliado." />
      </AdminPage>
    );
  }
  return <Center />;
}

function Center() {
  const [view, setView] = useState<View>("affiliates");
  const [filter, setFilter] = useState<FilterValue>("all");
  // Uma busca por visão: o servidor procura coisas diferentes em cada uma.
  const [searchA, setSearchA] = useState("");
  const [searchP, setSearchP] = useState("");
  const [pageA, setPageA] = useState(1);
  const [pageP, setPageP] = useState(1);
  const [openAffiliate, setOpenAffiliate] = useState<AffiliateItem | null>(null);
  const [openProduct, setOpenProduct] = useState<ProductItem | null>(null);
  const debA = useDebouncedValue(searchA.trim());
  const debP = useDebouncedValue(searchP.trim());
  const byAffiliate = view === "affiliates";

  const aq = useQuery({
    queryKey: ["admin-affiliates", filter, debA, pageA],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_affiliates_page" as never, { _filter: filter, _search: debA || null, _page: pageA, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseAffiliatesPage(data);
    },
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });

  const pq = useQuery({
    queryKey: ["admin-affiliate-products", debP, pageP],
    enabled: !byAffiliate,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_affiliate_products_page" as never, { _search: debP || null, _page: pageP, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseProductsPage(data);
    },
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });

  useClampPage(pageA, setPageA, aq.data, PAGE_SIZE, !aq.isPlaceholderData);
  useClampPage(pageP, setPageP, pq.data, PAGE_SIZE, !pq.isPlaceholderData);

  // Os números do topo são do programa inteiro e vêm da lista de afiliados (consultada nas duas visões).
  const prog = aq.data?.program ?? null;
  const s = aq.data?.summary;
  const dash = aq.isError ? "Indisponível" : "Carregando";
  const badge: BadgeSpec | null = !prog && aq.isError ? { tone: "bad", label: "Não foi possível carregar" } : null;

  const filtersA = filter !== "all" || !!searchA.trim();
  const clearA = () => { setFilter("all"); setSearchA(""); setPageA(1); };
  const clearP = () => { setSearchP(""); setPageP(1); };
  const showHeld = () => { setView("affiliates"); setFilter("held"); setPageA(1); };

  return (
    <AdminPage title="Afiliados" description="Quem divulga os produtos dos sellers e quanto cada um vendeu. Números de sempre." badge={badge}>
      <StatRow cols={4} label="Programa de afiliados">
        <Stat label="Afiliados" value={prog ? count(prog.affiliates) : "—"} hint={prog ? `${count(prog.links_active)} de ${plural(prog.links, "link no ar", "links no ar")}` : dash} />
        <Stat label="Vendas pagas" value={prog ? count(prog.sales) : "—"} hint={prog ? `${money(prog.revenue)} vendidos, ${plural(prog.clicks, "clique", "cliques")}` : dash} />
        <Stat label="Comissão líquida" value={prog ? money(prog.commission) : "—"} hint={prog ? (prog.reversed > 0 ? `${money(prog.reversed)} estornados` : "Nenhum estorno") : dash} />
        <Stat label="Links pausados pela equipe" value={prog ? count(prog.links_held) : "—"} hint={prog ? (prog.links_held > 0 ? "Ver os afiliados pausados" : "Nenhum link pausado") : dash}
          onClick={prog && prog.links_held > 0 ? showHeld : undefined} actionLabel="Filtrar os afiliados pausados" />
      </StatRow>

      <ViewTabs<View> label="Visão" value={view} onChange={setView} panelId="aff-lista" tabs={[
        { value: "affiliates", label: "Afiliados", count: prog?.affiliates },
        { value: "products", label: "Por produto", count: pq.data?.total },
      ]} />

      {byAffiliate ? (
        <Toolbar end={<>
          {filtersA && <AdminButton variant="quiet" size="sm" onClick={clearA}>Limpar filtros</AdminButton>}
          {aq.data && <ResultCount>{plural(aq.data.total, "afiliado", "afiliados")}</ResultCount>}
        </>}>
          <SearchInput label="Buscar afiliado" placeholder="Nome, e-mail ou código do link" value={searchA} onChange={(v) => { setSearchA(clampSearch(v)); setPageA(1); }} />
          <Segmented<FilterValue> label="Situação dos afiliados" value={filter} onChange={(v) => { setFilter(v); setPageA(1); }}
            options={FILTER_PILLS.map((p) => ({ ...p, count: s ? count(s[p.value]) : null }))} />
        </Toolbar>
      ) : (
        <Toolbar end={<>
          {searchP.trim() && <AdminButton variant="quiet" size="sm" onClick={clearP}>Limpar busca</AdminButton>}
          {pq.data && <ResultCount>{plural(pq.data.total, "produto", "produtos")}</ResultCount>}
        </>}>
          <SearchInput label="Buscar produto" placeholder="Produto, seller ou e-mail do seller" value={searchP} onChange={(v) => { setSearchP(clampSearch(v)); setPageP(1); }} />
        </Toolbar>
      )}

      <div id="aff-lista" role="tabpanel" aria-label={byAffiliate ? "Afiliados" : "Por produto"}>
        {byAffiliate ? (
          <DataTable<AffiliateItem>
            caption="Afiliados"
            columns={affiliateColumns}
            rows={aq.data?.items ?? []}
            rowKey={(a) => a.user_id}
            onRowClick={setOpenAffiliate}
            rowLabel={affiliateRowLabel}
            cardMeta={affiliateCardMeta}
            rowTone={(a) => (refundAttention(a) ? "warn" : undefined)}
            loading={aq.isPending}
            stale={aq.isPlaceholderData}
            error={aq.isError && !aq.isFetching ? { title: "Não foi possível carregar os afiliados.", text: niceError(aq.error, "Tente de novo em instantes."), onRetry: () => void aq.refetch() } : null}
            empty={<EmptyState icon={Handshake} title={filtersA ? "Nenhum afiliado com esses filtros" : "Nenhum afiliado ainda"}
              text={filtersA ? "Mude a situação ou a busca." : "Quando alguém criar um link de afiliado, ele aparece aqui."}
              action={filtersA ? { label: "Limpar filtros", onClick: clearA } : undefined} />}
            footer={<Pager page={pageA} pageSize={PAGE_SIZE} total={aq.data?.total ?? 0} onPage={setPageA} busy={aq.isFetching} noun="afiliados" />}
          />
        ) : (
          <DataTable<ProductItem>
            caption="Produtos abertos a afiliados"
            columns={productColumns}
            rows={pq.data?.items ?? []}
            rowKey={(p) => p.product_id}
            onRowClick={setOpenProduct}
            rowLabel={productRowLabel}
            cardMeta={productCardMeta}
            loading={pq.isPending}
            stale={pq.isPlaceholderData}
            error={pq.isError && !pq.isFetching ? { title: "Não foi possível carregar os produtos.", text: niceError(pq.error, "Tente de novo em instantes."), onRetry: () => void pq.refetch() } : null}
            empty={<EmptyState icon={Package} title={searchP.trim() ? "Nenhum produto com essa busca" : "Nenhum produto com afiliados"}
              text={searchP.trim() ? "Procure pelo nome do produto ou do seller." : "Quando um seller abrir um produto para afiliados, ele aparece aqui."}
              action={searchP.trim() ? { label: "Limpar busca", onClick: clearP } : undefined} />}
            footer={<Pager page={pageP} pageSize={PAGE_SIZE} total={pq.data?.total ?? 0} onPage={setPageP} busy={pq.isFetching} noun="produtos" />}
          />
        )}
      </div>

      <AffiliateSheet affiliate={openAffiliate} onClose={() => setOpenAffiliate(null)} />
      <ProductSheet id={openProduct?.product_id ?? null} onClose={() => setOpenProduct(null)}
        seed={openProduct ? { name: openProduct.name, seller_name: openProduct.seller_name, status: openProduct.status ?? "", deleted_at: openProduct.deleted ? "1970-01-01T00:00:00Z" : null, created_at: "" } : null} />
    </AdminPage>
  );
}
