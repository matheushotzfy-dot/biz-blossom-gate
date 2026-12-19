import "./productEditor.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, ArrowUpRight, Check, CreditCard, Crosshair, Files, Handshake, Layers, Link2, Loader2, MoreHorizontal, Package, Pause, Play, Save, ShoppingCart, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import PixelSettingsDialog from "@/components/PixelSettingsDialog";
import { SellerMenuItem, SellerMenuSeparator, sellerMenuContent } from "@/components/seller-ui/menu";
import { StatusPill } from "@/components/seller-ui/tx";
import { ConfirmDialog, useConfirm } from "@/components/seller-ui/confirm";
import { toggleAction } from "@/components/products/ProductActionsMenu";
import { STAGE_META, getCheckoutLink, isCheckoutLive, productStage, type AllowedMethods, type Product } from "@/components/products/productPresentation";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { useMinWidth } from "@/hooks/useMinWidth";
import { useInvalidateAll } from "@/hooks/useQueryData";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { cn } from "@/lib/utils";
import { QuickCreateDialog } from "@/features/product-create/QuickCreateDialog";
import { ProductThumb, useCoverFile } from "@/features/product-create/CoverPicker";
import { duplicateProduct, ensureCourse, loadAllowedMethods, softDeleteProduct, updateProduct, uploadProductCover } from "@/features/product-create/productApi";
import {
  changedPayload, formFromRow, missingForReview, normalizeUrl, reviewChecklist, saveIssues,
  type ProductForm, type ReviewItem, type StepKey,
} from "@/features/product-create/productRules";
import { CheckoutStep, PaymentStep, ProductStep, StatusPanel, fieldId } from "@/features/product-create/editor/StepsCore";
import { CoProductionStep, LinksStep, OrderBumpStep, UpsellStep } from "@/features/product-create/editor/StepsGrowth";

const LIST = "/vendas/produtos";

/** Etapas na ordem de quem vende: o produto, como se paga e recebe, a página de pagamento, as ofertas, a parceria e os links. */
const STEPS: Array<{ key: StepKey; label: string; icon: ComponentType<{ className?: string }>; group: number }> = [
  { key: "produto", label: "Produto", icon: Package, group: 0 },
  { key: "pagamento", label: "Pagamento e entrega", icon: CreditCard, group: 0 },
  { key: "checkout", label: "Checkout", icon: ShoppingCart, group: 0 },
  { key: "order-bump", label: "Order bump", icon: Layers, group: 1 },
  { key: "upsell", label: "Upsell e downsell", icon: ArrowUpRight, group: 1 },
  { key: "coproducao", label: "Coprodução", icon: Handshake, group: 1 },
  { key: "links", label: "Links", icon: Link2, group: 2 },
];

/** Enquanto a conta não foi lida: Pix e cartão como padrão, boleto só com liberação (o banco confere de qualquer jeito). */
const UNKNOWN_ALLOWED: AllowedMethods = { pix: true, card: true, boleto: false };

/**
 * `/vendas/produtos/novo/editar` abre a criação rápida; com o id de um produto, abre a construção avançada.
 * Os dois são popups por cima da lista de produtos (a rota desenha `<Produtos />` por trás).
 */
export default function ProductEditor() {
  const { productId } = useParams<{ productId: string }>();
  const navigate = useNavigate();
  useSellerSkin();
  if (!productId || productId === "novo") {
    return <QuickCreateDialog open replace onOpenChange={(open) => { if (!open) navigate(LIST); }} />;
  }
  return <AdvancedEditor key={productId} productId={productId} />;
}

type Phase = "loading" | "ready" | "missing" | "error";

function AdvancedEditor({ productId }: { productId: string }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const invalidate = useInvalidateAll();
  const wide = useMinWidth(1024);
  const roomy = useMinWidth(640); // abaixo disso o Salvar sai do cabeçalho e vira uma barra no pé, só quando há o que salvar
  const cover = useCoverFile();
  const { ask, dialog: confirmDialog } = useConfirm();

  const [phase, setPhase] = useState<Phase>("loading");
  const [product, setProduct] = useState<Product | null>(null);
  const [saved, setSaved] = useState<ProductForm | null>(null); // o que está no banco
  const [form, setForm] = useState<ProductForm | null>(null);   // o que está na tela
  const [allowed, setAllowed] = useState<AllowedMethods>(UNKNOWN_ALLOWED);
  const [step, setStep] = useState<StepKey>("produto");
  const [saving, setSaving] = useState<"save" | "review" | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pixelsOpen, setPixelsOpen] = useState(false);
  const lock = useRef(false);            // uma gravação por vez (salvar, enviar, pausar, duplicar, excluir)
  const courseChecked = useRef(false);   // a Área de membros deste produto já foi conferida nesta sessão
  const contentRef = useRef<HTMLElement>(null);
  const userId = user?.id;

  const load = useCallback(async () => {
    if (!userId) return; // espera a sessão: sem ela não dá para saber de quem é o produto
    setPhase("loading");
    const [row, methods] = await Promise.all([
      supabase.from("products").select("*").eq("id", productId).eq("user_id", userId).is("deleted_at", null).maybeSingle(),
      loadAllowedMethods(userId),
    ]);
    // "22P02" = o endereço não traz um id válido: é produto que não existe, não queda de conexão.
    if (row.error) { setPhase(row.error.code === "22P02" ? "missing" : "error"); return; }
    if (!row.data) { setPhase("missing"); return; }
    const next = formFromRow(row.data);
    setProduct(row.data); setSaved(next); setForm(next);
    if (methods) setAllowed(methods);
    setPhase("ready");
  }, [productId, userId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { contentRef.current?.scrollTo?.({ top: 0 }); }, [step]);

  // Leva o foco até o campo pedido (depois que a etapa dele foi desenhada).
  useEffect(() => {
    if (!focusTarget) return;
    const el = document.getElementById(focusTarget);
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView?.({ block: "center" }); }
    setFocusTarget(null);
  }, [focusTarget, step]);

  const dirty = !!form && !!saved && (Object.keys(changedPayload(saved, form)).length > 0 || !!cover.file);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const issues = useMemo(() => (form ? saveIssues(form) : []), [form]);
  const hasCover = !!(cover.file || form?.imageUrl);
  const checklist = useMemo(() => (form ? reviewChecklist(form, hasCover, allowed) : []), [form, hasCover, allowed]);

  const set = useCallback((patch: Partial<ProductForm>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setFailure(null);
  }, []);

  /** Sai da tela (fechar, construtor do checkout, atalhos) perguntando antes se há alteração não salva. */
  const leave = async (go: () => void) => {
    if (saving) return;
    if (dirty && !(await ask({ title: "Sair sem salvar?", description: "As alterações que você fez neste produto ainda não foram salvas e serão perdidas.", confirmLabel: "Sair sem salvar", cancelLabel: "Continuar editando" }))) return;
    go();
  };
  const close = () => { void leave(() => navigate(LIST)); };

  /* ── Estados antes do formulário ── */
  if (phase !== "ready" || !product || !form || !saved || !userId) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) navigate(LIST); }}>
        <DialogContent className="pe-dialog pe-dialog-narrow pe-dialog-state" aria-describedby={undefined} onOpenAutoFocus={(event) => event.preventDefault()}>
          <div className="vp-seller-shell grid h-full place-items-center px-6">
            {phase === "missing" ? (
              <div className="flex max-w-[380px] flex-col items-center gap-4 text-center">
                <span className="grid h-16 w-16 place-items-center rounded-full bg-muted text-muted-foreground"><Package className="h-6 w-6" /></span>
                <div>
                  <DialogTitle className="text-[19px] font-extrabold tracking-[-0.02em] text-foreground">Produto não encontrado</DialogTitle>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted-foreground">Ele pode ter sido excluído, ou o endereço está incompleto.</p>
                </div>
                <button type="button" className="vp-cta" onClick={() => navigate(LIST)}>Voltar para os produtos</button>
              </div>
            ) : phase === "error" ? (
              <div role="alert" className="flex max-w-[380px] flex-col items-center gap-4 text-center">
                <span className="grid h-16 w-16 place-items-center rounded-full bg-warning/15 text-warning"><AlertTriangle className="h-6 w-6" /></span>
                <div>
                  <DialogTitle className="text-[19px] font-extrabold tracking-[-0.02em] text-foreground">Não foi possível abrir o produto</DialogTitle>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted-foreground">Confira a conexão e tente de novo. Nada foi alterado.</p>
                </div>
                <div className="flex flex-wrap justify-center gap-2.5">
                  <button type="button" className="vp-ghost" onClick={() => navigate(LIST)}>Voltar</button>
                  <button type="button" className="vp-cta" onClick={() => { void load(); }}>Tentar de novo</button>
                </div>
              </div>
            ) : (
              <div role="status" className="flex flex-col items-center gap-4 text-center">
                <span className="grid h-16 w-16 place-items-center rounded-full bg-accent text-accent-foreground"><Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none" /></span>
                <DialogTitle className="text-[17px] font-extrabold tracking-[-0.02em] text-foreground">Carregando o produto</DialogTitle>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const stage = productStage(product);
  const stageMeta = STAGE_META[stage];
  const live = isCheckoutLive(product);
  const coverImage = cover.preview ?? form.imageUrl;
  const toggle = toggleAction(product);
  const index = STEPS.findIndex((item) => item.key === step);
  const prev = index > 0 ? STEPS[index - 1] : null;
  const next = index < STEPS.length - 1 ? STEPS[index + 1] : null;

  /** Erro do campo: aparece quando o campo foi preenchido errado ou depois de uma tentativa de salvar. */
  const error = (field: keyof ProductForm): string | undefined => {
    const issue = issues.find((item) => item.field === field);
    if (!issue) return undefined;
    const value = form[field];
    return attempted || (typeof value === "string" && value.trim() !== "") ? issue.message : undefined;
  };

  const jump = (target: StepKey, field: string) => { setStep(target); setFocusTarget(fieldId(field)); };

  const save = async (mode: "save" | "review") => {
    if (lock.current) return;
    setAttempted(true);
    if (issues.length > 0) {
      setFailure(issues.length === 1 ? "Corrija o campo destacado para salvar." : `Corrija os ${issues.length} campos destacados para salvar.`);
      jump(issues[0].step, issues[0].field);
      return;
    }
    if (mode === "review") {
      const missing = missingForReview(checklist);
      if (missing.length > 0) { setReviewOpen(true); jump(missing[0].step, missing[0].field); return; }
    }
    lock.current = true;
    setSaving(mode);
    setFailure(null);
    try {
      let sending = form;
      if (cover.file) {
        // Se a foto não subir, nada é gravado: o produto nunca fica com endereço local nem sem a foto escolhida.
        const sent = await uploadProductCover(userId, cover.file);
        if (!sent.ok || !sent.url) { cover.setProblem(sent.message ?? "Não foi possível enviar a foto."); setStep("produto"); setFailure("A foto não foi enviada, então nada foi salvo."); return; }
        sending = { ...form, imageUrl: sent.url };
        cover.clear();
        setForm((current) => (current ? { ...current, imageUrl: sent.url! } : current));
      }
      const patch: TablesUpdate<"products"> = changedPayload(saved, sending, allowed);
      if (mode === "review") patch.status = "pending_review";
      if (Object.keys(patch).length > 0) {
        const result = await updateProduct(userId, product.id, patch);
        if (!result.ok) { setFailure(result.message ?? "Não foi possível salvar. Tente de novo."); return; }
      }
      const stored: ProductForm = { ...sending, pageUrl: sending.pageUrl.trim() ? normalizeUrl(sending.pageUrl) : "" };
      setSaved(stored);
      setForm((current) => (current && current.pageUrl === sending.pageUrl ? { ...current, pageUrl: stored.pageUrl } : current));
      setProduct((current) => (current ? { ...current, ...patch } : current));
      setAttempted(false);
      invalidate(["products"]);

      let courseProblem: string | null = null;
      if (stored.deliveryType === "digital" && !courseChecked.current) {
        const course = await ensureCourse(userId, product.id, stored.name.trim(), stored.description.trim() || null);
        if (!course.ok) courseProblem = course.message ?? null;
        else { courseChecked.current = true; if (course.created) { invalidate(["courses"]); toast.success("Área de membros criada em rascunho para este produto."); } }
      }
      if (courseProblem) setFailure(`O produto foi salvo, mas ${courseProblem.charAt(0).toLowerCase()}${courseProblem.slice(1)} Salve de novo para tentar.`);
      toast.success(mode === "review" ? "Produto enviado para a análise da equipe." : "Alterações salvas.");
    } catch {
      setFailure("Não foi possível salvar. Confira a conexão e tente de novo.");
    } finally {
      lock.current = false;
      setSaving(null);
    }
  };

  const setStatus = async (status: "active" | "inactive") => {
    if (lock.current) return;
    lock.current = true;
    const result = await updateProduct(userId, product.id, { status }, "Não foi possível mudar a situação do produto. Tente de novo.");
    lock.current = false;
    if (!result.ok) { setFailure(result.message ?? null); return; }
    setProduct((current) => (current ? { ...current, status } : current));
    invalidate(["products"]);
    toast.success(status === "active" ? "Vendas reativadas." : "Vendas pausadas. O link do checkout fica fora do ar.");
  };

  const duplicate = async () => {
    if (lock.current) return;
    lock.current = true;
    const result = await duplicateProduct(userId, product);
    lock.current = false;
    if (!result.ok) { setFailure(result.message ?? null); return; }
    invalidate(["products"]);
    toast.success(result.status === "pending_review" ? "Cópia criada e enviada para a análise. Ela está na lista de produtos." : "Cópia criada como rascunho. Ela está na lista de produtos.");
  };

  const confirmDelete = async () => {
    if (lock.current) return;
    lock.current = true;
    setDeleting(true);
    const result = await softDeleteProduct(userId, product.id);
    setDeleting(false);
    lock.current = false;
    if (!result.ok) { toast.error(result.message); return; }
    setDeleteOpen(false);
    toast.success("Produto excluído.");
    invalidate(["products"]);
    navigate(LIST);
  };

  const missingByStep = (key: StepKey) => (stage === "draft" || stage === "held" ? checklist.filter((item: ReviewItem) => !item.done && item.step === key).length : 0);

  return (
    <>
      {/* Clique fora não fecha (para não perder o que foi digitado). X e Esc fecham, perguntando se há alteração não salva. */}
      <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
        <DialogContent className="pe-dialog" aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()} onOpenAutoFocus={(event) => event.preventDefault()}>
          <div className="vp-seller-shell flex h-full min-h-0 flex-col">
            <header className="pe-head">
              <div className="flex h-[76px] items-center gap-3 pl-5 pr-[68px] sm:pl-7">
                <ProductThumb image={coverImage} className="hidden h-11 w-11 sm:grid" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <DialogTitle className="truncate font-heading text-[19px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">{form.name.trim() || "Produto sem nome"}</DialogTitle>
                    <StatusPill label={stageMeta.label} tone={stageMeta.tone} className="hidden shrink-0 sm:inline-flex" />
                  </div>
                  <p role="status" className={cn("truncate text-[13px]", dirty && !saving ? "font-semibold text-warning" : "text-muted-foreground")}>
                    {saving ? "Salvando…" : dirty ? "Alterações não salvas" : "Tudo salvo"}
                  </p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" aria-label="Mais ações do produto" className="vp-orb"><MoreHorizontal className="h-[18px] w-[18px]" /></button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" collisionPadding={16} sideOffset={6} className={sellerMenuContent}>
                    <SellerMenuItem icon={Files} label="Duplicar produto" onSelect={() => { void duplicate(); }} />
                    {toggle && <SellerMenuItem icon={toggle === "pause" ? Pause : Play} label={toggle === "pause" ? "Pausar vendas" : "Reativar vendas"} onSelect={() => { void setStatus(toggle === "pause" ? "inactive" : "active"); }} />}
                    <SellerMenuItem icon={Crosshair} label="Pixels e rastreamento" onSelect={() => setPixelsOpen(true)} />
                    <SellerMenuSeparator />
                    <SellerMenuItem icon={Trash2} label="Excluir produto" destructive onSelect={() => setDeleteOpen(true)} />
                  </DropdownMenuContent>
                </DropdownMenu>
                {roomy && (
                  <button type="button" onClick={() => { void save("save"); }} disabled={!dirty || !!saving} className="vp-cta shrink-0 px-6">
                    {saving === "save" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : dirty ? <Save className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                    {saving === "save" ? "Salvando…" : "Salvar"}
                  </button>
                )}
              </div>
            </header>

            {failure && <p role="alert" className="pe-alert">{failure}</p>}

            <div className="pe-body pe-body-split">
              <aside className="pe-side">
                <StatusPanel
                  stage={stage} reason={product.rejection_reason?.trim() || null} items={checklist} dirty={dirty} busy={!!saving}
                  collapsible={!wide} open={wide || reviewOpen} onToggle={() => setReviewOpen((open) => !open)}
                  link={live && product.checkout_url ? getCheckoutLink(product.checkout_url) : undefined}
                  onJump={(item) => jump(item.step, item.field)} onSubmit={() => { void save("review"); }} onResume={() => { void setStatus("active"); }}
                />
                <nav aria-label="Etapas do produto" className="pe-nav scrollbar-none">
                  {STEPS.map((item, i) => {
                    const pending = missingByStep(item.key);
                    const broken = attempted && issues.some((issue) => issue.step === item.key);
                    return (
                      <button key={item.key} type="button" aria-current={step === item.key ? "step" : undefined} onClick={() => setStep(item.key)}
                        className={cn("vp-pill", i > 0 && STEPS[i - 1].group !== item.group && "pe-nav-gap")}>
                        <item.icon className="h-4 w-4" />
                        <span>{item.label}</span>
                        {broken ? <span className="pe-nav-flag" data-tone="error">Corrigir</span> : pending > 0 ? <span className="pe-nav-flag" aria-label={pending === 1 ? "falta 1 item para a análise" : `faltam ${pending} itens para a análise`}>{pending}</span> : null}
                      </button>
                    );
                  })}
                </nav>
              </aside>

              <main ref={contentRef} className="pe-main">
                <div key={step} className="vp-fade">
                  {step === "produto" && <ProductStep form={form} set={set} error={error} cover={cover} coverImage={coverImage} onClearCover={() => { cover.clear(); set({ imageUrl: null }); }} />}
                  {step === "pagamento" && <PaymentStep form={form} set={set} error={error} allowed={allowed} />}
                  {step === "checkout" && <CheckoutStep product={product} form={form} allowed={allowed} live={live} onCustomize={() => { void leave(() => navigate(`/vendas/produtos/${product.id}/checkout-builder`, { state: { product } })); }} />}
                  {step === "order-bump" && <OrderBumpStep userId={userId} productId={product.id} />}
                  {step === "upsell" && <UpsellStep form={form} set={set} error={error} userId={userId} productId={product.id} />}
                  {step === "coproducao" && <CoProductionStep userId={userId} ownEmail={user?.email ?? ""} product={product} />}
                  {step === "links" && <LinksStep product={product} pageUrl={saved.pageUrl} live={live} onGo={(path) => { void leave(() => navigate(path)); }} onPixels={() => setPixelsOpen(true)} />}
                </div>

                <div className="pe-step-foot">
                  {prev ? <button type="button" onClick={() => setStep(prev.key)} className="vp-ghost"><span>Anterior<span className="hidden sm:inline">: {prev.label}</span></span></button> : <span />}
                  {next && <button type="button" onClick={() => setStep(next.key)} className="vp-ghost"><span>Próxima<span className="hidden sm:inline">: {next.label}</span></span></button>}
                </div>
              </main>
            </div>

            {!roomy && (dirty || saving === "save") && (
              <div className="pe-savebar">
                <button type="button" onClick={() => { void save("save"); }} disabled={!!saving} className="vp-cta w-full">
                  {saving === "save" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Save className="h-4 w-4" />}
                  {saving === "save" ? "Salvando…" : "Salvar"}
                </button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen} onOpenChange={setDeleteOpen} busy={deleting}
        title="Excluir este produto?" confirmLabel="Excluir produto" cancelLabel="Manter produto"
        description={<><span className="font-semibold text-foreground">{product.name || "Este produto"}</span> sai da sua lista e o checkout deixa de abrir. As vendas já feitas continuam no seu histórico.</>}
        onConfirm={confirmDelete}
      />
      {pixelsOpen && <PixelSettingsDialog product={product} open onOpenChange={(open) => { if (!open) setPixelsOpen(false); }} />}
      {confirmDialog}
    </>
  );
}
