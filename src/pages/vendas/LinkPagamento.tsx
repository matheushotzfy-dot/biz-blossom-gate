import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, Plus, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Seo } from "@/components/Seo";
import { PageHead } from "@/components/seller-ui/PageHead";
import { StatBand } from "@/components/seller-ui/StatBand";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { SearchField } from "@/components/seller-ui/SearchField";
import { Pager } from "@/components/seller-ui/Pager";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { Notice } from "@/components/seller-ui/studio";
import { useConfirm } from "@/components/seller-ui/confirm";
import { Money } from "@/components/home/Money";
import { LinkShareDialog } from "@/features/payment-links/LinkShare";
import { PaymentLinkDialog, type LinkCoverChange } from "@/features/payment-links/PaymentLinkDialog";
import { PaymentLinkList } from "@/features/payment-links/PaymentLinkList";
import { LINK_PAYMENTS_LIVE, LinkSaveError, coverExtension, coverPathFromUrl, linkErrorMessage, linkPayload, publicLinkUrl } from "@/features/payment-links/linkModel";
import type { PaymentLink, PaymentLinkDraft, PaymentLinkPage, PaymentLinkPermissions, PaymentLinkStatus } from "@/features/payment-links/types";

const PAGE_SIZE = 20;
const COVERS = "payment-link-covers";
const NO_METHODS: PaymentLinkPermissions = { accept_pix: false, accept_card: false, accept_boleto: false };
const EMPTY_PAGE: PaymentLinkPage = { items: [], filtered_total: 0, total: 0, revenue: 0, clicks: 0, uses: 0, active: 0 };

export default function LinkPagamento() {
  const { user } = useAuth();
  // As leituras dependem só do id: o objeto `user` troca de identidade a cada renovação de sessão.
  const userId = user?.id ?? null;
  const [pageData, setPageData] = useState<PaymentLinkPage>(EMPTY_PAGE);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  /** `null` = ainda lendo o perfil; `"error"` = a leitura falhou. */
  const [permissions, setPermissions] = useState<PaymentLinkPermissions | "error" | null>(null);
  const [maxTicket, setMaxTicket] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentLink | null>(null);
  const [sharing, setSharing] = useState<PaymentLink | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState<PaymentLinkStatus>("all");
  const [page, setPage] = useState(1);
  const requestRef = useRef(0);
  const pendingRef = useRef<string | null>(null);
  const { ask, dialog: confirmDialog } = useConfirm();

  const load = useCallback(async () => {
    if (!userId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    const { data, error } = await supabase.rpc("get_my_payment_links_page", { _search: debouncedSearch || null, _status: status, _page: page, _page_size: PAGE_SIZE });
    if (requestId !== requestRef.current) return;
    if (error || !data) setLoadFailed(true);
    else { setLoadFailed(false); setLoaded(true); setPageData(data as unknown as PaymentLinkPage); }
    setLoading(false);
  }, [debouncedSearch, page, status, userId]);

  const loadPermissions = useCallback(async () => {
    if (!userId) return;
    setPermissions(null);
    const { data, error } = await supabase.from("profiles").select("pix_enabled, credit_card_enabled, boleto_enabled").eq("user_id", userId).maybeSingle();
    if (error || !data) { setPermissions("error"); return; }
    setPermissions({ accept_pix: Boolean(data.pix_enabled), accept_card: Boolean(data.credit_card_enabled), accept_boleto: Boolean(data.boleto_enabled) });
  }, [userId]);

  useEffect(() => { const timer = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 300); return () => window.clearTimeout(timer); }, [search]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadPermissions(); }, [loadPermissions]);
  // Limite por venda da conta: só para avisar no campo de valor. Se o servidor não responder, a tela segue sem o aviso.
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void supabase.rpc("get_user_max_ticket", { _user_id: userId }).then(({ data, error }) => {
      const limit = Number(data);
      if (alive && !error && Number.isFinite(limit) && limit > 0) setMaxTicket(limit);
    }, () => undefined);
    return () => { alive = false; };
  }, [userId]);

  const methods = permissions && permissions !== "error" ? permissions : NO_METHODS;

  const uploadCover = async (file: File) => {
    if (!user) throw new LinkSaveError("Sua sessão expirou. Entre de novo para continuar.");
    const path = `${user.id}/${crypto.randomUUID()}.${coverExtension(file)}`;
    const { error } = await supabase.storage.from(COVERS).upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw new LinkSaveError("Não foi possível enviar a capa. Tente de novo ou salve sem a capa.");
    return { path, publicUrl: supabase.storage.from(COVERS).getPublicUrl(path).data.publicUrl };
  };

  const save = async (draft: PaymentLinkDraft, cover: LinkCoverChange): Promise<{ slug: string }> => {
    if (!user) throw new LinkSaveError("Sua sessão expirou. Entre de novo para continuar.");
    const target = editing;
    let uploadedPath: string | null = null;
    try {
      let coverUrl = cover.removed ? null : target?.cover_url ?? null;
      if (cover.file) { const sent = await uploadCover(cover.file); uploadedPath = sent.path; coverUrl = sent.publicUrl; }
      const payload = linkPayload(draft, methods, coverUrl);
      const { data, error } = target
        ? await supabase.from("payment_links").update(payload).eq("id", target.id).eq("user_id", user.id).select("id, slug").maybeSingle()
        : await supabase.from("payment_links").insert({ ...payload, user_id: user.id } as never).select("id, slug").maybeSingle();
      if (error) throw error;
      // update que não acha a linha não é erro para o banco: o link foi removido em outra aba
      if (target && !data) throw new LinkSaveError("Este link não existe mais. Feche e confira a lista.");
      // a capa antiga só sai do bucket depois que o banco confirmou a troca
      const oldCover = coverPathFromUrl(target?.cover_url);
      if (oldCover && oldCover.startsWith(`${user.id}/`) && (cover.file || cover.removed)) void supabase.storage.from(COVERS).remove([oldCover]);
      if (target) toast.success("Link atualizado");
      void load();
      return { slug: (data as { slug?: string } | null)?.slug ?? payload.slug };
    } catch (error) {
      if (uploadedPath) await supabase.storage.from(COVERS).remove([uploadedPath]);
      const { message, field } = linkErrorMessage(error);
      throw new LinkSaveError(message, field);
    }
  };

  /** Troca um campo do link com trava: enquanto uma troca não volta, outra no mesmo link não sai. */
  const mutateLink = async (link: PaymentLink, patch: Partial<PaymentLink>, success: string): Promise<boolean> => {
    if (!user || pendingRef.current) return false;
    pendingRef.current = link.id; setPendingId(link.id);
    try {
      const { data, error } = await supabase.from("payment_links").update(patch).eq("id", link.id).eq("user_id", user.id).select("id").maybeSingle();
      if (error) { toast.error(linkErrorMessage(error, "A alteração não foi aplicada. Tente de novo.").message); return false; }
      if (!data) { toast.error("Este link não existe mais. A lista foi atualizada."); await load(); return false; }
      toast.success(success);
      await load();
      return true;
    } finally { pendingRef.current = null; setPendingId(null); }
  };

  const archiveLink = (link: PaymentLink, success = "Link arquivado") => mutateLink(link, { archived_at: new Date().toISOString(), is_active: false }, success);

  const remove = async (link: PaymentLink) => {
    if (!user) return;
    const archive = link.current_uses > 0;
    const ok = await ask(archive
      ? { title: "Arquivar este link?", description: `"${link.title}" já recebeu pagamentos. Ele deixa de abrir para quem tem o endereço e vai para Arquivados. O histórico continua guardado e dá para restaurar depois.`, confirmLabel: "Arquivar link", tone: "warning", icon: <Archive className="h-5 w-5" /> }
      : { title: "Remover este link?", description: `"${link.title}" deixa de abrir para quem tem o endereço. Se já existir alguma cobrança registrada nele, o link fica guardado em Arquivados.`, confirmLabel: "Remover link" });
    if (!ok) return;
    if (archive) { await archiveLink(link); return; }
    if (pendingRef.current) return;
    pendingRef.current = link.id; setPendingId(link.id);
    let removed = false;
    try {
      const { data, error } = await supabase.from("payment_links").delete().eq("id", link.id).eq("user_id", user.id).select("id").maybeSingle();
      removed = !error && Boolean(data);
      // falha que não é "tem histórico" (conexão, sessão): avisa e para aqui, sem arquivar por conta própria
      if (error && !(error.code === "23503" || /foreign key/i.test(error.message ?? ""))) {
        toast.error(linkErrorMessage(error, "Não foi possível remover o link. Tente de novo.").message);
        return;
      }
    } finally { pendingRef.current = null; setPendingId(null); }
    if (removed) {
      const cover = coverPathFromUrl(link.cover_url);
      if (cover && cover.startsWith(`${user.id}/`)) void supabase.storage.from(COVERS).remove([cover]);
      toast.success("Link removido");
      await load();
      return;
    }
    // O banco só apaga link sem nenhum registro (cobrança ou histórico). Quando recusa, o link é arquivado:
    // para quem tem o endereço dá no mesmo, ele deixa de abrir.
    await archiveLink(link, "O link tinha histórico, então foi arquivado em vez de apagado.");
  };

  const restore = (link: PaymentLink) => mutateLink(link, { archived_at: null }, "Link restaurado. Ele voltou pausado: ligue quando quiser.");

  const copy = async (link: PaymentLink) => {
    try { await navigator.clipboard.writeText(publicLinkUrl(link.slug)); setCopiedId(link.id); toast.success("Link copiado"); window.setTimeout(() => setCopiedId((id) => id === link.id ? null : id), 1800); }
    catch { toast.error("Não foi possível copiar. Abra Compartilhar no menu do link e copie o endereço de lá."); }
  };

  const conversion = pageData.clicks > 0 ? Math.min(100, (pageData.uses / pageData.clicks) * 100) : 0;
  const filters = useMemo(() => [{ value: "all", label: "Todos" }, { value: "active", label: "Ativos" }, { value: "paused", label: "Pausados" }, { value: "expired", label: "Expirados" }, { value: "blocked", label: "Bloqueados" }, { value: "archived", label: "Arquivados" }] as { value: PaymentLinkStatus; label: string }[], []);
  const openCreate = () => { setEditing(null); setDialogOpen(true); };
  const clearFilters = () => { setStatus("all"); setSearch(""); setPage(1); };
  const firstLoad = loading && !loaded;
  const brokenFirstLoad = loadFailed && !loaded;

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Links de Pagamento | Vemprapay" description="Crie e gerencie links de pagamento avulsos." path="/vendas/link-pagamento" noindex />
      {confirmDialog}
      <PaymentLinkDialog
        open={dialogOpen} busy={false} permissions={methods} permissionsPending={permissions === null} editing={editing} maxTicket={maxTicket}
        onOpenChange={(open) => { setDialogOpen(open); if (!open) setEditing(null); }} onSubmit={save}
      />
      <LinkShareDialog link={sharing} onClose={() => setSharing(null)} />

      <SectionTabs section="sales" />
      <PageHead
        title="Links de pagamento"
        subtitle="Cobre por Pix ou cartão com um endereço só seu e acompanhe cada acesso."
        actions={<button type="button" className="vp-cta" onClick={openCreate}><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Criar link</button>}
      />

      {!LINK_PAYMENTS_LIVE && (
        <Notice tone="warn" icon={<TriangleAlert className="h-[18px] w-[18px]" />} title="Os links ainda não recebem pagamentos">
          Você já pode criar e organizar os seus links. Quem abrir vê a cobrança com o aviso de pagamento indisponível, e nada é cobrado.
        </Notice>
      )}
      {permissions === "error" && (
        <Notice tone="warn" title="Não conseguimos conferir as formas de pagamento da sua conta">
          <span>Sem isso não dá para criar nem editar um link. </span>
          <button type="button" className="font-semibold text-foreground underline underline-offset-2" onClick={() => { void loadPermissions(); }}>Tentar de novo</button>
        </Notice>
      )}

      <StatBand
        label="Resumo dos links"
        cells={[
          { label: "Receita gerada", featured: true, loading: firstLoad, value: <Money value={Number(pageData.revenue)} centsClassName="opacity-70" />, sub: "Aprovada nos seus links" },
          { label: "Cliques", loading: firstLoad, value: Number(pageData.clicks).toLocaleString("pt-BR"), sub: "Visitas aos links" },
          { label: "Pagamentos", loading: firstLoad, value: Number(pageData.uses).toLocaleString("pt-BR"), meter: conversion, sub: `${conversion.toFixed(1).replace(".", ",")}% dos cliques pagaram` },
          { label: "Links ativos", loading: firstLoad, value: `${pageData.active} de ${Math.max(Number(pageData.total) - Number(pageData.archived ?? 0), 0)}`, sub: "Ligados e dentro da validade" },
        ]}
      />

      <section className="vp-sheet overflow-hidden" aria-label="Meus links">
        <div className="flex flex-col gap-3 px-5 pb-4 pt-5 sm:px-7 sm:pt-6 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-4">
          <FilterPills className="lg:shrink-0" label="Filtrar links por situação" value={status} options={filters} onChange={(v) => { setStatus(v); setPage(1); }} />
          <SearchField label="Buscar links" value={search} onChange={setSearch} placeholder="Título ou endereço do link" className="lg:ml-auto lg:min-w-[260px] lg:max-w-[340px] lg:flex-1" />
        </div>
        {brokenFirstLoad ? (
          <div className="border-t border-border" role="alert">
            <EmptyPanel icon={<TriangleAlert className="h-7 w-7" />} title="Não foi possível carregar os seus links" text="Pode ser a conexão. Os links continuam guardados." action={<button type="button" className="vp-ghost" onClick={() => { void load(); }}>Tentar de novo</button>} />
          </div>
        ) : (
          <>
            {loadFailed && (
              <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-warning/10 px-5 py-3 text-[13.5px] font-medium text-foreground sm:px-7">
                Não conseguimos atualizar a lista agora. O que aparece pode estar desatualizado.
                <button type="button" className="font-semibold underline underline-offset-2" onClick={() => { void load(); }}>Tentar de novo</button>
              </p>
            )}
            <PaymentLinkList
              links={pageData.items}
              loading={loading}
              hasAny={pageData.total > 0}
              copiedId={copiedId}
              pendingId={pendingId}
              onCopy={(link) => { void copy(link); }}
              onShare={setSharing}
              onRestore={(link) => { void restore(link); }}
              onEdit={(link) => { setEditing(link); setDialogOpen(true); }}
              onToggle={(link) => { void mutateLink(link, { is_active: !link.is_active }, link.is_active ? "Link pausado" : "Link ativado"); }}
              onRemove={(link) => { void remove(link); }}
              onCreate={openCreate}
              onClearFilters={clearFilters}
            />
            {pageData.filtered_total > PAGE_SIZE && <Pager page={page} pageSize={PAGE_SIZE} total={pageData.filtered_total} onPage={setPage} loading={loading} />}
          </>
        )}
      </section>
    </div>
  );
}
