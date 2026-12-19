import { useCallback, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Package, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Seo } from "@/components/Seo";
import PixelSettingsDialog from "@/components/PixelSettingsDialog";
import { ProductGridView } from "@/components/products/ProductGridView";
import type { Product } from "@/components/products/productPresentation";
import { getCheckoutLink, getEffectiveStatus, isCheckoutLive } from "@/components/products/productPresentation";
import { PageHead } from "@/components/seller-ui/PageHead";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { SearchField } from "@/components/seller-ui/SearchField";
import { CardZoomControl, useCardZoom } from "@/components/seller-ui/CardZoom";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { useAuth } from "@/hooks/useAuth";
import { useProducts } from "@/hooks/useQueryData";
import { supabase } from "@/integrations/supabase/client";
import { ConfirmDialog } from "@/components/seller-ui/confirm";
import { QuickCreateDialog } from "@/features/product-create/QuickCreateDialog";
import { duplicateProduct, findCourseId, softDeleteProduct } from "@/features/product-create/productApi";

type FilterTab = "all" | "active" | "draft" | "pending_review" | "inactive";

export default function Produtos() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: products = [], refetch: loadProducts, isLoading: productsLoading } = useProducts();

  const [pixelProduct, setPixelProduct] = useState<Product | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // A busca global (Ctrl-K) chega aqui com `?q=`; só lê a URL na entrada (mudar a query remonta a página).
  const [params] = useSearchParams();
  const zoom = useCardZoom("products");
  const [search, setSearch] = useState(() => (params.get("q") ?? "").trim().slice(0, 120));
  const [tab, setTab] = useState<FilterTab>("all");
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [clearDraftsOpen, setClearDraftsOpen] = useState(false);
  const [clearingDrafts, setClearingDrafts] = useState(false);
  const [creating, setCreating] = useState(false);
  const duplicating = useRef(false); // trava síncrona: dois toques em "Duplicar" não criam duas cópias

  // A situação é sempre a do banco (produto ativo com dado faltando continua ativo: o link dele está no ar).
  const productsWithStatus = useMemo(
    () => products.map((p) => ({ product: p, eff: getEffectiveStatus(p) })),
    [products]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productsWithStatus
      .filter(({ product, eff }) => {
        if (tab !== "all" && eff !== tab) return false;
        return !q || product.name.toLowerCase().includes(q) || product.description?.toLowerCase().includes(q);
      })
      .map(({ product }) => product);
  }, [productsWithStatus, search, tab]);

  const counts = useMemo(() => {
    const c: Record<"active" | "draft" | "pending_review" | "inactive", number> = { active: 0, draft: 0, pending_review: 0, inactive: 0 };
    for (const { eff } of productsWithStatus) {
      if (eff in c) c[eff as keyof typeof c]++;
    }
    return c;
  }, [productsWithStatus]);

  // Rascunho nunca foi publicado, então pode ser apagado de vez. O resto pode ter vendas e só sai por exclusão lógica.
  const draftIds = useMemo(
    () => products.filter((p) => p.status === "draft").map((p) => p.id),
    [products]
  );

  const tabs = [
    { label: "Todos", value: "all" as const, count: products.length },
    { label: "Ativos", value: "active" as const, count: counts.active },
    { label: "Rascunhos", value: "draft" as const, count: counts.draft },
    { label: "Em revisão", value: "pending_review" as const, count: counts.pending_review },
    { label: "Pausados", value: "inactive" as const, count: counts.inactive },
  ];

  const handleEditProduct = useCallback((product: Product) => navigate(`/vendas/produtos/${product.id}/editar`), [navigate]);
  // O construtor abre pelo id da ÁREA, não do produto: procura a área ligada a este produto (sem área, vai para a lista).
  const handleOpenMembers = useCallback(async (product: Product) => {
    if (!user) return;
    const found = await findCourseId(user.id, product.id);
    if (!found.ok) { toast.error(found.message); return; }
    if (found.courseId) { navigate(`/vendas/conteudo/${found.courseId}/builder`); return; }
    toast.info("Este produto ainda não tem Área de membros. Crie uma e ligue a ele.");
    navigate("/vendas/conteudo");
  }, [navigate, user]);
  const handleOpenCheckout = useCallback((product: Product) => {
    if (!isCheckoutLive(product)) {
      toast.info("O checkout ficará público quando o produto estiver ativo.");
      return;
    }
    const url = getCheckoutLink(product.checkout_url);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  }, []);
  const handleCopyLink = useCallback(async (product: Product) => {
    if (!isCheckoutLive(product)) {
      toast.info("O link ficará disponível quando o produto estiver ativo.");
      return;
    }
    try {
      await navigator.clipboard.writeText(getCheckoutLink(product.checkout_url));
      setCopiedId(product.id);
      toast.success("Link copiado!");
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error("Não foi possível copiar o link.");
    }
  }, []);
  const confirmDelete = async () => {
    if (!user || !deleteTarget) return;
    setDeleting(true);
    // Exclusão lógica: o registro fica para a auditoria (vendas, clientes, histórico).
    const result = await softDeleteProduct(user.id, deleteTarget);
    setDeleting(false);
    // Se falhar, a confirmação continua aberta para a pessoa tentar de novo.
    if (!result.ok) { toast.error(result.message); return; }
    setDeleteTarget(null);
    toast.success("Produto excluído.");
    await loadProducts();
  };

  const confirmClearDrafts = async () => {
    if (!user || draftIds.length === 0) return;
    setClearingDrafts(true);
    // Drafts can be hard-deleted (no sales history)
    const { error } = await supabase.from("products").delete().in("id", draftIds).eq("user_id", user.id).eq("status", "draft");
    setClearingDrafts(false);
    setClearDraftsOpen(false);
    if (error) { toast.error("Erro ao limpar rascunhos"); return; }
    toast.success(draftIds.length === 1 ? "Rascunho excluído" : `${draftIds.length} rascunhos excluídos`);
    await loadProducts();
  };

  const handleDuplicate = useCallback(async (product: Product) => {
    if (!user || duplicating.current) return;
    duplicating.current = true;
    try {
      const result = await duplicateProduct(user.id, product);
      if (!result.ok) { toast.error(result.message); return; }
      toast.success(result.status === "pending_review" ? "Cópia criada e enviada para a análise da equipe." : "Cópia criada como rascunho. Complete o cadastro para enviar para a análise.");
      await loadProducts();
    } finally { duplicating.current = false; }
  }, [user, loadProducts]);

  const handleToggleStatus = useCallback(async (product: Product) => {
    if (!user) return;
    const next = product.status === "active" ? "inactive" : "active";
    const { error } = await supabase
      .from("products")
      .update({ status: next })
      .eq("id", product.id)
      .eq("user_id", user.id);
    if (error) { toast.error(/^A equipe /.test(error.message ?? "") ? error.message : "Não foi possível mudar a situação do produto. Tente de novo."); return; }
    toast.success(next === "active" ? "Vendas reativadas" : "Vendas pausadas. O link de venda fica fora do ar.");
    await loadProducts();
  }, [user, loadProducts]);

  const handleDeleteProduct = useCallback((product: Product) => setDeleteTarget(product.id), []);
  const handleOpenPixels = useCallback((product: Product) => setPixelProduct(product), []);

  const menuHandlers = useMemo(() => ({
    onCopyLink: handleCopyLink,
    onDeleteProduct: handleDeleteProduct,
    onEditProduct: handleEditProduct,
    onOpenCheckout: handleOpenCheckout,
    onOpenMembers: handleOpenMembers,
    onOpenPixels: handleOpenPixels,
    onDuplicateProduct: handleDuplicate,
    onToggleStatus: handleToggleStatus,
  }), [handleCopyLink, handleDeleteProduct, handleEditProduct, handleOpenCheckout, handleOpenMembers, handleOpenPixels, handleDuplicate, handleToggleStatus]);

  const showClearDraftsBtn = tab === "draft" && draftIds.length > 0;
  const hasFilter = search.trim() !== "" || tab !== "all";
  const goNew = () => setCreating(true);

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Produtos | Vemprapay" description="Gerencie seu catálogo, checkouts e área de membros." path="/vendas/produtos" noindex />

      <SectionTabs section="products" />
      <PageHead
        title="Produtos"
        subtitle="Tudo o que você vende, com checkout, pixels e área de membros de cada produto."
        actions={
          <>
            {showClearDraftsBtn && (
              <button type="button" onClick={() => setClearDraftsOpen(true)} className="vp-ghost">
                <Trash2 className="h-[18px] w-[18px]" strokeWidth={2} />
                Limpar rascunhos
                <span className="rounded-full bg-foreground/[0.07] px-1.5 text-[12px] font-bold tabular-nums">{draftIds.length}</span>
              </button>
            )}
            <button type="button" onClick={goNew} className="vp-cta">
              <Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />
              Novo produto
            </button>
          </>
        }
      />

      {/* Filtros e busca (só aparecem quando já existe catálogo) */}
      {(products.length > 0 || productsLoading) && (
        <div className="vp-sheet flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-4">
          <FilterPills<FilterTab>
            className="lg:shrink-0"
            label="Filtrar produtos por situação"
            value={tab}
            options={tabs.map((t) => ({ value: t.value, label: t.label, count: t.count > 0 ? t.count : undefined }))}
            onChange={setTab}
          />
          <div className="flex items-center gap-3 lg:ml-auto lg:min-w-[320px] lg:max-w-[420px] lg:flex-1">
            <SearchField label="Buscar produtos" value={search} onChange={setSearch} placeholder="Nome ou descrição" className="min-w-0 flex-1" />
            <CardZoomControl zoom={zoom} what="produtos" />
          </div>
        </div>
      )}

      {/* Catálogo */}
      {productsLoading ? (
        <div {...zoom.grid} aria-busy="true" aria-label="Carregando produtos">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="vp-sheet overflow-hidden">
              <div className="vp-skel aspect-[16/10] w-full" />
              <div className="space-y-3 p-5">
                <div className="vp-skel h-5 w-3/4 rounded-full" />
                <div className="vp-skel h-4 w-1/3 rounded-full" />
                <div className="vp-skel h-8 w-1/2 rounded-full" />
                <div className="vp-skel h-10 w-full rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="vp-sheet">
          {hasFilter ? (
            <EmptyPanel
              icon={<Package className="h-7 w-7" />}
              title="Nenhum produto encontrado"
              text="Nada bate com esse filtro ou busca. Limpe os filtros para ver o catálogo inteiro."
              action={<button type="button" className="vp-ghost" onClick={() => { setSearch(""); setTab("all"); }}>Limpar filtros</button>}
            />
          ) : (
            <EmptyPanel
              icon={<Package className="h-7 w-7" />}
              title="Seu catálogo está vazio"
              text="Crie o primeiro produto com nome, descrição e valor. O checkout abre depois que a equipe aprovar."
              action={<button type="button" className="vp-cta" onClick={goNew}><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Criar primeiro produto</button>}
            />
          )}
        </div>
      ) : (
        <ProductGridView copiedId={copiedId} products={filtered} grid={zoom.grid} {...menuHandlers} />
      )}

      {/* Pixels e rastreamento */}
      {pixelProduct && (
        <PixelSettingsDialog product={pixelProduct} open={!!pixelProduct} onOpenChange={(open) => { if (!open) setPixelProduct(null); }} />
      )}

      {/* Criação rápida: nome, descrição, valor e foto opcional */}
      <QuickCreateDialog open={creating} onOpenChange={setCreating} />

      {/* Excluir um produto */}
      <ConfirmDialog
        open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }} busy={deleting}
        title="Excluir este produto?" confirmLabel="Excluir produto" cancelLabel="Manter produto"
        description={<><span className="block break-words font-semibold text-foreground">{products.find((p) => p.id === deleteTarget)?.name}</span>O produto sai do catálogo e o checkout deixa de abrir. O histórico das vendas já feitas continua guardado.</>}
        onConfirm={confirmDelete}
      />

      {/* Limpar rascunhos */}
      <ConfirmDialog
        open={clearDraftsOpen} onOpenChange={setClearDraftsOpen} busy={clearingDrafts}
        title={`Excluir ${draftIds.length} ${draftIds.length === 1 ? "rascunho" : "rascunhos"}?`}
        confirmLabel={draftIds.length === 1 ? "Excluir rascunho" : `Excluir ${draftIds.length} rascunhos`} cancelLabel="Manter rascunhos"
        description="São produtos que nunca foram para a análise. Eles somem de vez e não dá para desfazer."
        onConfirm={confirmClearDrafts}
      />
    </div>
  );
}
