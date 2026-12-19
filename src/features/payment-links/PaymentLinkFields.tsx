import { Barcode, ChevronDown, CreditCard, ImagePlus, QrCode } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { Switch } from "@/components/ui/switch";
import { ChoiceChip, FieldHint, FormField, GroupBox, ToggleRow, chipTone, fieldAria } from "@/components/seller-ui/form";
import { maskBRL } from "@/components/seller-ui/money";
import { formatCurrency } from "@/lib/utils";
import { EXPIRY_CHOICES, LINK_LIMITS, LINK_PAYMENTS_LIVE, PIX_CHOICES, afterSummary, expiryText, limitsSummary, publicLinkPath, readableLinkUrl, typeSlug, type ExpiryChoice, type LinkErrors, type LinkSection } from "./linkModel";
import type { PaymentLinkDraft, PaymentLinkPermissions } from "./types";

export type LimitChoice = "none" | "one" | "custom";

/** Escolhas de tela que não são campo do link (qual atalho está aceso, que blocos estão abertos). */
export interface LinkFormUi {
  expiry: ExpiryChoice;
  limit: LimitChoice;
  pixCustom: boolean;
  open: Record<Exclude<LinkSection, "main">, boolean>;
}

interface PaymentLinkFieldsProps {
  draft: PaymentLinkDraft;
  permissions: PaymentLinkPermissions;
  /** Ainda lendo no perfil quais formas a conta pode usar. */
  permissionsPending?: boolean;
  errors: LinkErrors;
  ui: LinkFormUi;
  /** Endereço público já normalizado. */
  publicSlug: string;
  /** Endereço que o link tinha ao abrir a edição (para avisar quando ele muda). */
  originalSlug?: string | null;
  /** Limite por venda da conta, quando o servidor informa. */
  maxTicket?: number | null;
  amountValue: number;
  coverPreview: string | null;
  coverError: string | null;
  fileInputRef: RefObject<HTMLInputElement>;
  onChange: (patch: Partial<PaymentLinkDraft>) => void;
  onUi: (patch: Partial<LinkFormUi>) => void;
  onPickFile: (file: File | null) => void;
  onClearCover: () => void;
}

const METHODS = [
  { key: "accept_pix" as const, label: "Pix", detail: "QR Code e copia e cola", icon: <QrCode className="h-5 w-5" /> },
  { key: "accept_card" as const, label: "Cartão", detail: "Cartão de crédito", icon: <CreditCard className="h-5 w-5" /> },
  { key: "accept_boleto" as const, label: "Boleto", detail: "Boleto bancário", icon: <Barcode className="h-5 w-5" /> },
];

function Fold({ id, title, summary, open, flagged, onToggle, children }: { id: string; title: string; summary: string; open: boolean; flagged: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="lk-fold" data-open={open}>
      <h3>
        <button type="button" className="lk-fold-head" aria-expanded={open} aria-controls={`${id}-panel`} onClick={onToggle}>
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-semibold leading-tight text-foreground">{title}</span>
            <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{summary}</span>
          </span>
          {flagged && !open && <span className="lk-fold-flag">Confira</span>}
          <ChevronDown aria-hidden className="lk-fold-chev" />
        </button>
      </h3>
      <div id={`${id}-panel`} role="group" aria-label={title} hidden={!open} className="lk-fold-body">{children}</div>
    </div>
  );
}

/** Grupo de atalhos em pílula com um nome para leitor de tela. */
function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-[13.5px] font-semibold text-foreground">{label}</p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function PaymentLinkFields({ draft, permissions, permissionsPending, errors, ui, publicSlug, originalSlug, maxTicket, amountValue, coverPreview, coverError, fileInputRef, onChange, onUi, onPickFile, onClearCover }: PaymentLinkFieldsProps) {
  const toggle = (key: keyof LinkFormUi["open"]) => onUi({ open: { ...ui.open, [key]: !ui.open[key] } });
  const pixMinutes = Number(draft.pix_expiration_minutes);
  const slugChanged = Boolean(originalSlug) && publicSlug !== originalSlug;
  const overTicket = typeof maxTicket === "number" && maxTicket > 0 && amountValue > maxTicket;
  const until = expiryText(draft.expires_at);

  return (
    <div className="space-y-6">
      <FormField id="link-title" label="Título" error={errors.title} hint="O que você está cobrando. É o nome que o comprador vê.">
        <input className="vp-field" {...fieldAria("link-title", errors.title, true)} value={draft.title} onChange={(e) => onChange({ title: e.target.value })} maxLength={LINK_LIMITS.titleMax} placeholder="Ex.: Consultoria de 1 hora" autoComplete="off" />
      </FormField>

      <div>
        <FormField id="link-amount" label="Valor" error={errors.amount}>
          <div className="relative">
            <span aria-hidden className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-[20px] font-bold text-muted-foreground">R$</span>
            <input className="vp-field vp-field-lg" {...fieldAria("link-amount", errors.amount)} type="text" inputMode="numeric" autoComplete="off" value={draft.amount} onChange={(e) => onChange({ amount: maskBRL(e.target.value) })} placeholder="0,00" />
          </div>
        </FormField>
        {overTicket && !errors.amount && (
          <p role="status" className="mt-1.5 text-[12.5px] font-medium leading-snug text-warning">Acima do limite por venda da sua conta, que é {formatCurrency(maxTicket as number)}. Enquanto o limite for esse, ninguém consegue pagar este link.</p>
        )}
      </div>

      <FormField id="link-description" label="Descrição" optional error={errors.description} hint="Diga o que está incluído nesta cobrança.">
        <textarea className="vp-field resize-none" {...fieldAria("link-description", errors.description, true)} rows={3} value={draft.description} onChange={(e) => onChange({ description: e.target.value })} maxLength={LINK_LIMITS.descriptionMax} placeholder="Ex.: Uma hora de consultoria por videochamada, com o plano por escrito." />
      </FormField>

      <div id="link-methods" tabIndex={-1} data-invalid={errors.accept_pix ? "true" : undefined} className="scroll-mt-4 outline-none">
        <p className="mb-2 text-[13.5px] font-semibold text-foreground">Como receber</p>
        <GroupBox>
          {METHODS.map((m) => {
            const allowed = permissions[m.key];
            return (
              <ToggleRow key={m.key} icon={m.icon} tone={allowed ? "accent" : "muted"} title={m.label} description={permissionsPending ? "Conferindo se a sua conta pode usar" : allowed ? m.detail : "Ainda não liberado para a sua conta"}>
                <Switch disabled={!allowed} checked={allowed && draft[m.key]} onCheckedChange={(checked) => onChange({ [m.key]: checked })} aria-label={`Aceitar ${m.label}`} />
              </ToggleRow>
            );
          })}
        </GroupBox>
        {errors.accept_pix && <p id="link-methods-err" role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{errors.accept_pix}</p>}
      </div>

      <div className="lk-folds">
        <Fold id="link-limits" title="Validade e limite" summary={limitsSummary(draft)} open={ui.open.limits} flagged={Boolean(errors.expires_at || errors.max_uses)} onToggle={() => toggle("limits")}>
          <div>
            <Chips label="Até quando o link vale">
              {EXPIRY_CHOICES.map((c) => (
                <ChoiceChip key={c.value} active={ui.expiry === c.value} className={chipTone(ui.expiry === c.value)} onClick={() => onUi({ expiry: c.value })}>{c.label}</ChoiceChip>
              ))}
            </Chips>
            {ui.expiry === "custom" ? (
              <FormField id="link-expiration" label="Dia e hora em que o link deixa de valer" error={errors.expires_at} className="mt-4">
                <input className="vp-field" {...fieldAria("link-expiration", errors.expires_at)} type="datetime-local" value={draft.expires_at} onChange={(e) => onChange({ expires_at: e.target.value })} />
              </FormField>
            ) : (
              <FieldHint className="!mt-2.5">{ui.expiry === "none" ? "O link vale até você pausar ou arquivar." : `Vale até ${until ?? ""}. Depois disso ninguém consegue pagar.`}</FieldHint>
            )}
          </div>

          <div>
            <Chips label="Quantos pagamentos o link aceita">
              <ChoiceChip active={ui.limit === "none"} className={chipTone(ui.limit === "none")} onClick={() => onUi({ limit: "none" })}>Sem limite</ChoiceChip>
              <ChoiceChip active={ui.limit === "one"} className={chipTone(ui.limit === "one")} onClick={() => onUi({ limit: "one" })}>Um só</ChoiceChip>
              <ChoiceChip active={ui.limit === "custom"} className={chipTone(ui.limit === "custom")} onClick={() => onUi({ limit: "custom" })}>Escolher quantos</ChoiceChip>
            </Chips>
            {ui.limit === "custom" ? (
              <FormField id="link-limit" label="Número de pagamentos" error={errors.max_uses} hint="Quando chegar nesse número, o link aparece como esgotado." className="mt-4">
                <input className="vp-field" {...fieldAria("link-limit", errors.max_uses, true)} inputMode="numeric" autoComplete="off" value={draft.max_uses} onChange={(e) => onChange({ max_uses: e.target.value.replace(/\D/g, "").slice(0, 7) })} placeholder="Ex.: 20" />
              </FormField>
            ) : (
              <FieldHint className="!mt-2.5">{ui.limit === "one" ? "Depois do primeiro pagamento aprovado o link aparece como esgotado." : "Quantas pessoas quiserem podem pagar."}</FieldHint>
            )}
          </div>
        </Fold>

        <Fold id="link-look" title="Capa e endereço" summary={`${coverPreview ? "Com capa" : "Sem capa"}, ${publicLinkPath(publicSlug)}`} open={ui.open.look} flagged={Boolean(errors.slug || coverError)} onToggle={() => toggle("look")}>
          <div>
            <p className="mb-2 text-[13.5px] font-semibold text-foreground">Capa <span className="ml-1 text-[12.5px] font-medium text-muted-foreground">opcional</span></p>
            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label="Arquivo da capa" onChange={(e) => onPickFile(e.target.files?.[0] ?? null)} />
            <div className="flex items-center gap-4">
              <span className="lk-cover">{coverPreview ? <img src={coverPreview} alt="Capa escolhida" /> : <ImagePlus aria-hidden className="h-6 w-6" />}</span>
              <div className="min-w-0">
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="vp-ghost !h-10 !px-4 text-[13.5px]" onClick={() => fileInputRef.current?.click()}>{coverPreview ? "Trocar a imagem" : "Escolher imagem"}</button>
                  {coverPreview && <button type="button" className="vp-ghost !h-10 !px-4 text-[13.5px] !text-destructive" onClick={onClearCover}>Remover capa</button>}
                </div>
                <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">JPG, PNG ou WebP, até 4 MB. Aparece pequena, ao lado do título.</p>
              </div>
            </div>
            {coverError && <p role="alert" className="mt-2 text-[12.5px] font-medium text-destructive">{coverError}</p>}
          </div>

          <div>
            <FormField id="link-slug" label="Endereço do link" error={errors.slug} hint={`Fica assim: ${readableLinkUrl(publicSlug)}`}>
              <input className="vp-field" {...fieldAria("link-slug", errors.slug, true)} value={draft.slug} onChange={(e) => onChange({ slug: typeSlug(e.target.value) })} maxLength={LINK_LIMITS.slugMax} placeholder={publicSlug} spellCheck={false} autoCapitalize="none" autoComplete="off" />
            </FormField>
            {slugChanged && !errors.slug && (
              <p role="status" className="mt-1.5 text-[12.5px] font-medium leading-snug text-warning">Quem já recebeu o endereço antigo ({publicLinkPath(originalSlug as string)}) não vai mais conseguir abrir.</p>
            )}
          </div>
        </Fold>

        <Fold id="link-after" title="Na hora de pagar e depois" summary={afterSummary(draft)} open={ui.open.after} flagged={Boolean(errors.pix_expiration_minutes || errors.redirect_url || errors.instructions)} onToggle={() => toggle("after")}>
          {!LINK_PAYMENTS_LIVE && <p className="text-[13px] leading-relaxed text-muted-foreground">Estas opções ficam guardadas no link e passam a valer quando o pagamento por link estiver ativo.</p>}

          <div>
            <Chips label="Por quanto tempo o Pix gerado vale">
              {PIX_CHOICES.map((c) => {
                const active = !ui.pixCustom && pixMinutes === c.minutes;
                return <ChoiceChip key={c.minutes} active={active} className={chipTone(active)} onClick={() => { onUi({ pixCustom: false }); onChange({ pix_expiration_minutes: String(c.minutes) }); }}>{c.label}</ChoiceChip>;
              })}
              <ChoiceChip active={ui.pixCustom} className={chipTone(ui.pixCustom)} onClick={() => onUi({ pixCustom: true })}>Outro tempo</ChoiceChip>
            </Chips>
            {ui.pixCustom && (
              <FormField id="link-pix-expiration" label="Validade do Pix em minutos" error={errors.pix_expiration_minutes} hint="De 5 a 1440 minutos (24 horas)." className="mt-4">
                <input className="vp-field" {...fieldAria("link-pix-expiration", errors.pix_expiration_minutes, true)} inputMode="numeric" autoComplete="off" value={draft.pix_expiration_minutes} onChange={(e) => onChange({ pix_expiration_minutes: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
              </FormField>
            )}
            {!ui.pixCustom && errors.pix_expiration_minutes && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{errors.pix_expiration_minutes}</p>}
          </div>

          <FormField id="link-redirect" label="Página para onde o comprador vai depois de pagar" optional error={errors.redirect_url} hint="Em branco, ele vê a confirmação da Vemprapay.">
            <input className="vp-field" {...fieldAria("link-redirect", errors.redirect_url, true)} type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} value={draft.redirect_url} onChange={(e) => onChange({ redirect_url: e.target.value })} maxLength={LINK_LIMITS.redirectMax} placeholder="https://seusite.com/obrigado" />
          </FormField>

          <FormField id="link-instructions" label="Instruções para quem vai pagar" optional error={errors.instructions} hint="Um recado sobre o pagamento ou a entrega.">
            <textarea className="vp-field resize-none" {...fieldAria("link-instructions", errors.instructions, true)} rows={3} value={draft.instructions} onChange={(e) => onChange({ instructions: e.target.value })} maxLength={LINK_LIMITS.instructionsMax} placeholder="Ex.: Depois de pagar, mande o comprovante no WhatsApp para agendarmos." />
          </FormField>
        </Fold>
      </div>
    </div>
  );
}
