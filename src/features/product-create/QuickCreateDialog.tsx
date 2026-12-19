import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, Copy, Layers, Loader2, Palette, Plus, ShieldAlert } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, FieldHint, FieldLabel, dialogBox } from "@/components/seller-ui/form";
import { StatusPill } from "@/components/seller-ui/tx";
import { copyText } from "@/components/seller-ui/copy";
import { STAGE_META, formatCurrency, getCheckoutLink } from "@/components/products/productPresentation";
import { useAuth } from "@/hooks/useAuth";
import { useKycStatus, type KycState } from "@/hooks/useKycStatus";
import { useInvalidateAll } from "@/hooks/useQueryData";
import { CoverPicker, ProductThumb, useCoverFile } from "./CoverPicker";
import { createProduct } from "./productApi";
import { DESCRIPTION_MAX, DESCRIPTION_MIN, EMPTY_QUICK, NAME_MAX, joinLabels, maskPrice, missingForReviewOf, validateQuick, type Product, type QuickErrors, type QuickForm } from "./productRules";
import "./productCreate.css";

type Ending = "done" | "advanced";

const editorPath = (id: string) => `/vendas/produtos/${id}/editar`;

/** Conta que ainda não pode criar produto: o banco recusaria (`enforce_account_status_on_product`), então a tela explica antes. */
const GATE: Partial<Record<KycState, { title: string; text: string; to: string; action: string }>> = {
  pending: { title: "Falta verificar a sua conta", text: "Para criar produtos, envie os documentos da verificação. Assim que a conta for aprovada, este botão abre o cadastro do produto.", to: "/perfil?tab=identidade", action: "Ir para a verificação" },
  pending_review: { title: "Sua conta está em análise", text: "Os documentos já foram enviados. Você cria o primeiro produto assim que a equipe aprovar a conta.", to: "/perfil?tab=identidade", action: "Ver a verificação" },
  rejected: { title: "A verificação foi recusada", text: "Corrija os documentos em Minha conta e envie de novo. Com a conta aprovada, você cria produtos.", to: "/perfil?tab=identidade", action: "Corrigir os documentos" },
  blocked: { title: "Sua conta está bloqueada", text: "Contas bloqueadas não criam produtos. Fale com o suporte para entender o motivo.", to: "/suporte", action: "Falar com o suporte" },
};

/**
 * No computador o popup abre com o cursor no nome. Em tela de toque o foco fica no popup: o teclado só sobe quando
 * a pessoa toca num campo, em vez de cobrir metade da folha logo na abertura.
 */
function focusFirstField(event: Event) {
  event.preventDefault();
  const touch = typeof window.matchMedia === "function" && window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  const box = event.currentTarget as HTMLElement | null;
  (touch ? box : box?.querySelector<HTMLElement>("#quick-name") ?? box)?.focus?.();
}

function FieldError({ id, children }: { id: string; children?: string }) {
  return children ? <p id={id} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{children}</p> : null;
}

/**
 * Criação rápida de produto: nome, descrição, valor e foto opcional. Termina em "Criar produto" (mostra a situação,
 * o link e os próximos passos) ou em "Criar e abrir a construção avançada" (abre o editor completo no produto novo).
 * `replace` = o popup foi aberto por um endereço próprio (`/vendas/produtos/novo/editar`) e não deve ficar no histórico.
 */
export function QuickCreateDialog({ open, onOpenChange, replace = false }: { open: boolean; onOpenChange: (open: boolean) => void; replace?: boolean }) {
  const { user } = useAuth();
  const kyc = useKycStatus();
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const cover = useCoverFile();
  const [form, setForm] = useState<QuickForm>(EMPTY_QUICK);
  const [errors, setErrors] = useState<QuickErrors>({});
  const [busy, setBusy] = useState<Ending | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [created, setCreated] = useState<Product | null>(null);
  const running = useRef(false); // trava síncrona: dois cliques não criam dois produtos
  const { clear: clearCover } = cover;

  // Cada abertura começa do zero (o conteúdo de antes só fica durante a animação de fechar).
  useEffect(() => {
    if (!open) return;
    setForm(EMPTY_QUICK); setErrors({}); setBusy(null); setFailure(null); setCreated(null); clearCover();
  }, [open, clearCover]);

  const set = (patch: Partial<QuickForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setErrors((current) => { const next = { ...current }; for (const key of Object.keys(patch)) delete next[key as keyof QuickForm]; return next; });
    setFailure(null);
  };

  const gate = kyc.resolved && !kyc.approved ? GATE[kyc.state] : undefined;
  const dirty = !created && (form.name !== "" || form.description !== "" || form.price !== "" || !!cover.file);
  const close = () => onOpenChange(false);

  const submit = async (ending: Ending) => {
    if (running.current || !user) return;
    const found = validateQuick(form);
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) {
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>('#quick-product [aria-invalid="true"]')?.focus());
      return;
    }
    running.current = true;
    setBusy(ending);
    try {
      const result = await createProduct({ userId: user.id, form, cover: cover.file });
      if (!result.ok || !result.product) {
        if (result.cover) cover.setProblem(result.message ?? null);
        else setFailure(result.message ?? "Não foi possível criar o produto. Tente de novo.");
        return;
      }
      invalidate(["products"]);
      if (ending === "advanced") { navigate(editorPath(result.product.id), { replace }); return; }
      setCreated(result.product);
    } catch {
      setFailure("Não foi possível criar o produto. Confira a conexão e tente de novo.");
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void submit("done"); };
  const chars = form.description.trim().length;

  let content: ReactNode;
  if (gate) {
    content = (
      <>
        <DialogHead icon={<ShieldAlert className="h-5 w-5" />} title={gate.title} subtitle="Novo produto" />
        <DialogBody><p className="text-[15px] leading-relaxed text-muted-foreground">{gate.text}</p></DialogBody>
        <DialogFoot>
          <button type="button" className="vp-ghost !h-12 justify-center" onClick={close}>Fechar</button>
          <Link to={gate.to} className="vp-cta !h-12 justify-center" onClick={close}>{gate.action}</Link>
        </DialogFoot>
      </>
    );
  } else if (created) {
    content = <ProductCreated product={created} onClose={close} onAnother={() => { setCreated(null); setForm(EMPTY_QUICK); setErrors({}); clearCover(); }} onOpenEditor={() => navigate(editorPath(created.id), { replace })} onOpenCheckout={() => navigate(`/vendas/produtos/${created.id}/checkout-builder`, { state: { product: created } })} />;
  } else {
    content = (
      <>
        <DialogHead icon={<Plus className="h-5 w-5" strokeWidth={2.4} />} title="Novo produto" subtitle="Só o essencial. O resto você ajusta quando quiser." />
        <form id="quick-product" noValidate onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
          <DialogBody>
            <div className="pq-top">
              <div>
                <FieldLabel>Foto <span className="font-normal text-muted-foreground">(opcional)</span></FieldLabel>
                <CoverPicker image={cover.preview} onPick={(file) => { cover.pick(file); setFailure(null); }} onClear={cover.clear} invalid={!!cover.problem} disabled={!!busy} describedBy="quick-cover-hint" />
              </div>
              <div className="min-w-0 space-y-4">
                <div>
                  <FieldLabel htmlFor="quick-name">Nome do produto</FieldLabel>
                  <input id="quick-name" className="vp-field" value={form.name} maxLength={NAME_MAX} autoComplete="off" disabled={!!busy}
                    onChange={(event) => set({ name: event.target.value })} placeholder="Ex.: Formação em marketing digital"
                    aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? "quick-name-err" : undefined} />
                  <FieldError id="quick-name-err">{errors.name}</FieldError>
                </div>
                <div>
                  <FieldLabel htmlFor="quick-price">Valor</FieldLabel>
                  <div className="relative">
                    <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-bold text-muted-foreground">R$</span>
                    <input id="quick-price" className="vp-field pq-price" type="text" inputMode="numeric" autoComplete="off" value={form.price} disabled={!!busy}
                      onChange={(event) => set({ price: maskPrice(event.target.value) })} placeholder="0,00"
                      aria-invalid={errors.price ? true : undefined} aria-describedby={errors.price ? "quick-price-err" : "quick-price-hint"} />
                  </div>
                  {errors.price ? <FieldError id="quick-price-err">{errors.price}</FieldError> : <FieldHint><span id="quick-price-hint">Pagamento único. Mínimo de R$ 1,00.</span></FieldHint>}
                </div>
              </div>
            </div>
            <p id="quick-cover-hint" role={cover.problem ? "alert" : undefined} className={cover.problem ? "!mt-2.5 text-[12.5px] font-medium text-destructive" : "sr-only"}>
              {cover.problem ?? "JPG, PNG, WebP ou GIF, até 5 MB."}
            </p>

            <div>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <label htmlFor="quick-description" className="text-[13.5px] font-semibold text-foreground">Descrição</label>
                <span aria-hidden className="text-[12.5px] tabular-nums text-muted-foreground">{form.description.length}/{DESCRIPTION_MAX}</span>
              </div>
              <textarea id="quick-description" className="vp-field pq-area resize-none leading-relaxed" rows={4} value={form.description} maxLength={DESCRIPTION_MAX} disabled={!!busy}
                onChange={(event) => set({ description: event.target.value })} placeholder="O que o comprador recebe e o resultado que pode esperar."
                aria-invalid={errors.description ? true : undefined} aria-describedby={errors.description ? "quick-description-err" : "quick-description-hint"} />
              {errors.description
                ? <FieldError id="quick-description-err">{errors.description}</FieldError>
                : <FieldHint><span id="quick-description-hint">{chars > 0 && chars < DESCRIPTION_MIN ? `Aparece no checkout. Faltam ${DESCRIPTION_MIN - chars} para o mínimo de ${DESCRIPTION_MIN}.` : `Aparece no checkout. Mínimo de ${DESCRIPTION_MIN} caracteres.`}</span></FieldHint>}
            </div>

            <p className="pq-note">
              Formas de pagamento, entrega, checkout e ofertas ficam na construção avançada. Você abre agora ou depois, pela lista de produtos.
            </p>
          </DialogBody>
          {failure && <DialogError>{failure}</DialogError>}
          <DialogFoot className="pq-foot-stack">
            <button type="button" className="vp-ghost !h-12 justify-center" disabled={!!busy} onClick={() => { void submit("advanced"); }}>
              {busy === "advanced" ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Criando…</> : "Criar e abrir a construção avançada"}
            </button>
            <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[160px]" disabled={!!busy}>
              {busy === "done" ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Criando…</> : "Criar produto"}
            </button>
          </DialogFoot>
        </form>
      </>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && busy) return; onOpenChange(next); }}>
      <DialogContent className={dialogBox("lg")} onOpenAutoFocus={focusFirstField} onInteractOutside={(event) => { if (busy || dirty) event.preventDefault(); }} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
        {content}
      </DialogContent>
    </Dialog>
  );
}

/** Depois de "Criar produto": em que situação ficou, o que falta, o link e os atalhos. */
export function ProductCreated({ product, onClose, onAnother, onOpenEditor, onOpenCheckout }: { product: Product; onClose: () => void; onAnother: () => void; onOpenEditor: () => void; onOpenCheckout: () => void }) {
  const missing = missingForReviewOf(product);
  const link = product.checkout_url ? getCheckoutLink(product.checkout_url) : "";
  const [copied, setCopied] = useState(false);
  const stage = STAGE_META.draft;

  const copy = async () => {
    if (await copyText(link, "Link copiado.")) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
  };

  return (
    <>
      <DialogHead icon={<Check className="h-5 w-5" strokeWidth={2.6} />} title="Produto criado" subtitle="Está salvo como rascunho. Veja o que vem agora." />
      <DialogBody>
        <div role="status" className="flex items-center gap-3.5">
          <ProductThumb image={product.image_url} className="h-14 w-14" />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 break-words text-[16px] font-extrabold leading-snug tracking-[-0.02em] text-foreground">{product.name}</p>
            <p className="mt-0.5 text-[14px] font-bold tabular-nums vp-green-ink">{formatCurrency(Number(product.price))}</p>
          </div>
          <StatusPill label={stage.label} tone={stage.tone} className="shrink-0" />
        </div>

        <ol className="pq-path" aria-label="O que vem agora">
          <li data-now="true">
            <span className="pq-path-dot" aria-hidden>1</span>
            <p className="pq-path-title">Completar o cadastro</p>
            <p className="pq-path-text">{missing.length > 0 ? `Falta: ${joinLabels(missing.map((item) => item.label))}.` : "Tudo o que a equipe confere já está preenchido."}</p>
          </li>
          <li>
            <span className="pq-path-dot" aria-hidden>2</span>
            <p className="pq-path-title">Enviar para análise</p>
            <p className="pq-path-text">A equipe confere o produto antes de o checkout abrir. O envio fica na construção avançada.</p>
          </li>
          <li>
            <span className="pq-path-dot" aria-hidden>3</span>
            <p className="pq-path-title">Vender</p>
            <p className="pq-path-text">Com o produto aprovado, o link abaixo passa a abrir o checkout.</p>
          </li>
        </ol>

        {link && (
          <div>
            <FieldLabel htmlFor="quick-link">Link do checkout</FieldLabel>
            <div className="flex items-center gap-2">
              <input id="quick-link" readOnly value={link} className="vp-field pq-link" onFocus={(event) => event.target.select()} aria-describedby="quick-link-hint" />
              <button type="button" onClick={() => { void copy(); }} className="vp-ghost !h-12 shrink-0">
                {copied ? <Check className="h-4 w-4 text-primary" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}{copied ? "Copiado" : "Copiar"}
              </button>
            </div>
            <FieldHint><span id="quick-link-hint">Já pode ir para a sua página de vendas. Ele só abre para compradores depois da aprovação.</span></FieldHint>
          </div>
        )}

        <div className="pq-shortcuts">
          <button type="button" onClick={onOpenEditor} className="pq-shortcut">
            <span className="pq-shortcut-icon"><Layers className="h-[18px] w-[18px]" aria-hidden /></span>
            <span className="min-w-0">
              <span className="block text-[14.5px] font-bold leading-tight text-foreground">Abrir a construção avançada</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">Completar o cadastro, formas de pagamento, entrega, ofertas e envio para análise.</span>
            </span>
          </button>
          <button type="button" onClick={onOpenCheckout} className="pq-shortcut">
            <span className="pq-shortcut-icon"><Palette className="h-[18px] w-[18px]" aria-hidden /></span>
            <span className="min-w-0">
              <span className="block text-[14.5px] font-bold leading-tight text-foreground">Personalizar o checkout</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">Cores, banners e a prévia de como o comprador vai ver.</span>
            </span>
          </button>
        </div>
      </DialogBody>
      <DialogFoot className="pq-foot-stack">
        <button type="button" className="vp-ghost !h-12 justify-center" onClick={onAnother}>Criar outro produto</button>
        <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[150px]" onClick={onClose} autoFocus>Concluir</button>
      </DialogFoot>
    </>
  );
}
