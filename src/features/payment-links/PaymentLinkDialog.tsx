import { useEffect, useRef, useState } from "react";
import { Check, Link2, Loader2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { parseBRL } from "@/components/seller-ui/money";
import { LinkSharePanel, linkHeadline, type SharableLink } from "./LinkShare";
import { PaymentLinkFields, type LinkFormUi } from "./PaymentLinkFields";
import { PaymentLinkPreview } from "./PaymentLinkPreview";
import { FIELD_SECTION, LINK_PAYMENTS_LIVE, LinkSaveError, PIX_CHOICES, allowedMethods, coverProblem, expiryInputFor, resolveSlug, validateLinkDraft, type LinkErrors } from "./linkModel";
import { emptyPaymentLinkDraft, paymentLinkToDraft, type PaymentLink, type PaymentLinkDraft, type PaymentLinkPermissions } from "./types";
import "./links.css";

/** O que aconteceu com a capa: arquivo novo para enviar, ou a capa atual foi tirada. */
export interface LinkCoverChange { file: File | null; removed: boolean }

interface PaymentLinkDialogProps {
  open: boolean;
  /** Trava vinda de fora (o popup já se trava sozinho enquanto `onSubmit` não termina). */
  busy: boolean;
  permissions: PaymentLinkPermissions;
  permissionsPending?: boolean;
  editing: PaymentLink | null;
  /** Limite por venda da conta, quando o servidor informa. */
  maxTicket?: number | null;
  onOpenChange: (open: boolean) => void;
  /** Grava o link. Rejeite com `LinkSaveError` (mensagem pronta e, se souber, o campo). Ao criar, devolva o endereço que ficou valendo. */
  onSubmit: (draft: PaymentLinkDraft, cover: LinkCoverChange) => Promise<{ slug?: string } | void>;
}

const startUi = (draft: PaymentLinkDraft): LinkFormUi => ({
  expiry: draft.expires_at ? "custom" : "none",
  limit: !draft.max_uses ? "none" : draft.max_uses === "1" ? "one" : "custom",
  pixCustom: !PIX_CHOICES.some((c) => String(c.minutes) === draft.pix_expiration_minutes),
  open: { limits: false, look: false, after: false },
});

interface CoverState { file: File | null; preview: string | null; removed: boolean; error: string | null }

export function PaymentLinkDialog({ open, busy, permissions, permissionsPending = false, editing, maxTicket, onOpenChange, onSubmit }: PaymentLinkDialogProps) {
  const [draft, setDraft] = useState<PaymentLinkDraft>(() => emptyPaymentLinkDraft(permissions));
  const [ui, setUi] = useState<LinkFormUi>(() => startUi(draft));
  const [errors, setErrors] = useState<LinkErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [cover, setCover] = useState<CoverState>({ file: null, preview: null, removed: false, error: null });
  const [view, setView] = useState<"form" | "preview">("form");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<SharableLink | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const dirty = useRef(false);
  const methodsTouched = useRef(false);
  const originalExpires = useRef<string | null>(null);
  const editingId = editing?.id ?? null;

  // Zera o formulário quando o popup abre ou troca de link. `permissions` fica de fora de propósito: a leitura do
  // perfil pode chegar com o popup aberto, e zerar ali apagava o que a pessoa já tinha digitado.
  useEffect(() => {
    if (!open) return;
    const base = editing ? paymentLinkToDraft(editing, permissions) : emptyPaymentLinkDraft(permissions);
    setDraft(base); setUi(startUi(base)); setErrors({}); setFailure(null); setDone(null); setView("form"); setSending(false);
    setCover({ file: null, preview: editing?.cover_url ?? null, removed: false, error: null });
    lock.current = false; dirty.current = false; methodsTouched.current = false;
    originalExpires.current = editing ? base.expires_at : null;
    if (fileInputRef.current) fileInputRef.current.value = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingId]);

  // As formas liberadas chegaram (ou mudaram) com o popup aberto: acerta só os interruptores.
  useEffect(() => {
    if (!open) return;
    setDraft((current) => {
      const source = methodsTouched.current ? current : editing ?? { accept_pix: permissions.accept_pix, accept_card: false, accept_boleto: false };
      return { ...current, ...allowedMethods(source, permissions) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permissions]);

  useEffect(() => () => { if (cover.preview?.startsWith("blob:")) URL.revokeObjectURL(cover.preview); }, [cover.preview]);

  const publicSlug = resolveSlug(draft) || "seu-link";
  const amount = parseBRL(draft.amount);
  const locked = busy || sending;

  const change = (patch: Partial<PaymentLinkDraft>) => {
    dirty.current = true;
    if ("accept_pix" in patch || "accept_card" in patch || "accept_boleto" in patch) methodsTouched.current = true;
    setDraft((current) => ({ ...current, ...patch }));
    setFailure(null);
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch) as (keyof PaymentLinkDraft)[]) delete next[key];
      if ("accept_pix" in patch || "accept_card" in patch || "accept_boleto" in patch) delete next.accept_pix;
      if ("title" in patch && !draft.slug) delete next.slug;
      return next;
    });
  };

  const changeUi = (patch: Partial<LinkFormUi>) => {
    setUi((current) => ({ ...current, ...patch }));
    if (patch.expiry) change({ expires_at: patch.expiry === "custom" ? draft.expires_at || expiryInputFor("7d") : expiryInputFor(patch.expiry) });
    if (patch.limit) change({ max_uses: patch.limit === "none" ? "" : patch.limit === "one" ? "1" : draft.max_uses === "1" ? "" : draft.max_uses });
    if (patch.pixCustom === false) setErrors((current) => { const next = { ...current }; delete next.pix_expiration_minutes; return next; });
  };

  const pickFile = (file: File | null) => {
    if (!file) return;
    const problem = coverProblem(file);
    if (problem) { setCover((c) => ({ ...c, error: problem })); if (fileInputRef.current) fileInputRef.current.value = ""; return; }
    dirty.current = true;
    setCover({ file, preview: URL.createObjectURL(file), removed: false, error: null });
  };
  const clearCover = () => {
    dirty.current = true;
    setCover({ file: null, preview: null, removed: Boolean(editing?.cover_url), error: null });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  /** Mostra os erros, abre os blocos onde eles estão e leva o foco ao primeiro. */
  const showErrors = (found: LinkErrors) => {
    setErrors(found);
    setView("form");
    setUi((current) => {
      const openNow = { ...current.open };
      for (const key of Object.keys(found) as (keyof PaymentLinkDraft)[]) { const section = FIELD_SECTION[key]; if (section !== "main") openNow[section] = true; }
      // o campo de minutos só existe com "Outro tempo" aceso
      return { ...current, open: openNow, pixCustom: current.pixCustom || Boolean(found.pix_expiration_minutes) };
    });
    window.requestAnimationFrame(() => {
      const first = bodyRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]');
      first?.focus();
      if (typeof first?.scrollIntoView === "function") first.scrollIntoView({ block: "center" });
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current || locked) return;
    // os atalhos de validade contam a partir do envio, não de quando a pessoa clicou neles
    const ready: PaymentLinkDraft = { ...draft, slug: publicSlug, expires_at: ui.expiry === "custom" ? draft.expires_at : expiryInputFor(ui.expiry) };
    const found = validateLinkDraft(ready, { originalExpiresAt: originalExpires.current });
    if (permissionsPending && !found.accept_pix) found.accept_pix = "Ainda estamos conferindo as formas de pagamento da sua conta. Tente de novo em instantes.";
    if (Object.keys(found).length > 0) { showErrors(found); return; }

    lock.current = true; setSending(true); setFailure(null);
    try {
      const result = await onSubmit(ready, { file: cover.file, removed: cover.removed });
      dirty.current = false;
      if (editing) onOpenChange(false);
      else setDone({ title: ready.title.trim(), amount, slug: (result && result.slug) || ready.slug });
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : "Não foi possível salvar o link. Tente de novo.";
      const field = error instanceof LinkSaveError ? error.field : undefined;
      if (field) showErrors({ [field]: message }); else setFailure(message);
    } finally {
      lock.current = false; setSending(false);
    }
  };

  const fields = (
    <PaymentLinkFields
      draft={draft} permissions={permissions} permissionsPending={permissionsPending} errors={errors} ui={ui} publicSlug={publicSlug}
      originalSlug={editing?.slug ?? null} maxTicket={maxTicket} amountValue={amount}
      coverPreview={cover.preview} coverError={cover.error} fileInputRef={fileInputRef}
      onChange={change} onUi={changeUi} onPickFile={pickFile} onClearCover={clearCover}
    />
  );
  const preview = <PaymentLinkPreview draft={draft} slug={publicSlug} coverPreview={cover.preview} usedCount={editing?.current_uses ?? 0} />;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && locked) return; onOpenChange(next); }}>
      <DialogContent
        className={dialogBox(done ? "md" : "wide")}
        onOpenAutoFocus={focusWithoutKeyboard}
        // com algo preenchido, um clique fora não joga o formulário fora (Esc, X e Cancelar continuam fechando)
        onInteractOutside={(event) => { if (dirty.current && !done) event.preventDefault(); }}
      >
        {done ? (
          <>
            <DialogHead icon={<Check className="h-5 w-5" strokeWidth={2.6} />} title="Seu link está pronto" subtitle={linkHeadline(done)} />
            <DialogBody><LinkSharePanel link={done} autoFocus /></DialogBody>
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => {
                const base = emptyPaymentLinkDraft(permissions);
                setDraft(base); setUi(startUi(base)); setErrors({}); setFailure(null); setCover({ file: null, preview: null, removed: false, error: null }); setDone(null);
                dirty.current = false; methodsTouched.current = false;
              }}>Criar outro link</button>
              <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[150px]" onClick={() => onOpenChange(false)}>Concluir</button>
            </DialogFoot>
          </>
        ) : (
          <>
            <DialogHead
              icon={<Link2 className="h-5 w-5" />}
              title={editing ? "Editar link de pagamento" : "Novo link de pagamento"}
              subtitle={editing ? "As mudanças valem para quem abrir o link a partir de agora." : "Diga o que está cobrando e o valor. O resto é opcional."}
            />
            <form onSubmit={(event) => { void submit(event); }} noValidate className="flex min-h-0 flex-1 flex-col">
              <div className="lk-split">
                <DialogBody className="!space-y-0">
                  <div className="lk-only-narrow lk-switch mb-5" role="group" aria-label="Formulário ou prévia">
                    <button type="button" className="vp-pill" aria-pressed={view === "form"} onClick={() => setView("form")}>Preencher</button>
                    <button type="button" className="vp-pill" aria-pressed={view === "preview"} onClick={() => setView("preview")}>Prévia</button>
                  </div>
                  <div ref={bodyRef} className={view === "preview" ? "lk-hide-narrow" : undefined}>{fields}</div>
                  {view === "preview" && <div className="lk-only-narrow lk-stage lk-stage-narrow">{preview}</div>}
                </DialogBody>
                <aside className="lk-pane lk-stage">{preview}</aside>
              </div>
              {failure && <DialogError>{failure}</DialogError>}
              <DialogFoot lead={LINK_PAYMENTS_LIVE ? undefined : <p className="text-[13px] leading-snug text-muted-foreground">Os links ainda não recebem pagamentos. Você já pode criar e deixar pronto.</p>}>
                <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => onOpenChange(false)} disabled={locked}>Cancelar</button>
                <button type="submit" disabled={locked} className="vp-cta !h-12 justify-center sm:min-w-[180px]">
                  {locked ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{editing ? "Salvando…" : "Criando…"}</> : editing ? "Salvar alterações" : "Criar link"}
                </button>
              </DialogFoot>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
