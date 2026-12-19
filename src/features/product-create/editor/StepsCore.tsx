import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, Copy, CreditCard, ExternalLink, FileText, GraduationCap, Link2, Mail, MapPin, Palette, QrCode, Send } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { FieldHint, FieldLabel, GroupBox, ToggleRow } from "@/components/seller-ui/form";
import { Notice, OptionCard, StudioHeading, StudioPanel } from "@/components/seller-ui/studio";
import { copyText } from "@/components/seller-ui/copy";
import { openExternal } from "@/lib/safeUrl";
import { DELIVERY_LABELS, checkoutMethods, getCheckoutLink, type AllowedMethods, type Product, type ProductStage } from "@/components/products/productPresentation";
import { cn } from "@/lib/utils";
import { CoverPicker, type useCoverFile } from "../CoverPicker";
import { DESCRIPTION_MAX, DESCRIPTION_MIN, NAME_MAX, formatPhone, maskPrice, type ProductForm, type ReviewItem } from "../productRules";

export interface StepProps {
  form: ProductForm;
  set: (patch: Partial<ProductForm>) => void;
  /** Mensagem do campo, quando ele impede salvar. */
  error: (field: keyof ProductForm) => string | undefined;
}

export const fieldId = (field: string) => `pf-${field}`;

function Problem({ id, children }: { id: string; children?: string }) {
  return children ? <p id={id} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{children}</p> : null;
}

/** Campo de texto do editor: rótulo, input do kit e a mensagem (o erro vence a dica). */
export function TextField({ field, label, value, onChange, error, hint, ...input }: {
  field: string; label: ReactNode; value: string; onChange: (value: string) => void; error?: string; hint?: ReactNode;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "id" | "className">) {
  const id = fieldId(field);
  return (
    <div>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <input id={id} className="vp-field" value={value} onChange={(event) => onChange(event.target.value)} autoComplete="off"
        aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-msg` : undefined} {...input} />
      {error ? <Problem id={`${id}-msg`}>{error}</Problem> : hint ? <FieldHint><span id={`${id}-msg`}>{hint}</span></FieldHint> : null}
    </div>
  );
}

/** Campo de valor em reais (a pessoa digita só números). */
export function MoneyField({ field, label, value, onChange, error, hint }: { field: string; label: string; value: string; onChange: (value: string) => void; error?: string; hint?: ReactNode }) {
  const id = fieldId(field);
  return (
    <div>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-bold text-muted-foreground">R$</span>
        <input id={id} className="vp-field pq-price" type="text" inputMode="numeric" autoComplete="off" value={value} placeholder="0,00"
          onChange={(event) => onChange(maskPrice(event.target.value))} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-msg` : undefined} />
      </div>
      {error ? <Problem id={`${id}-msg`}>{error}</Problem> : hint ? <FieldHint><span id={`${id}-msg`}>{hint}</span></FieldHint> : null}
    </div>
  );
}

/* ───────── Produto ───────── */

export function ProductStep({ form, set, error, cover, coverImage, onClearCover }: StepProps & { cover: ReturnType<typeof useCoverFile>; coverImage: string | null; onClearCover: () => void }) {
  const chars = form.description.trim().length;
  return (
    <div>
      <StudioHeading title="Produto" subtitle="O que você vende, por quanto, e como o comprador fala com você." />
      <section className="vp-sheet divide-y divide-border" aria-label="Dados do produto">
        <div className="flex flex-col gap-6 p-5 sm:flex-row sm:p-7">
          <div className="shrink-0">
            <FieldLabel>Foto</FieldLabel>
            <CoverPicker size="lg" image={coverImage} onPick={(file) => { cover.pick(file); }} onClear={onClearCover} invalid={!!cover.problem} describedBy="pf-cover-msg" buttonId={fieldId("cover")} />
            <p id="pf-cover-msg" role={cover.problem ? "alert" : undefined} className={cn("mt-1.5 max-w-[176px] text-[12.5px] leading-snug", cover.problem ? "font-medium text-destructive" : "text-muted-foreground")}>
              {cover.problem ?? "Imagem de até 5 MB."}
            </p>
          </div>
          <div className="min-w-0 flex-1 space-y-5">
            <TextField field="name" label="Nome do produto" value={form.name} onChange={(name) => set({ name })} error={error("name")} maxLength={NAME_MAX} placeholder="Ex.: Formação em marketing digital" />
            <div className="sm:max-w-[340px]">
              <MoneyField field="price" label="Valor" value={form.price} onChange={(price) => set({ price })} error={error("price")} hint="Pagamento único, de R$ 1,00 a R$ 99.999,99." />
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-7">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <label htmlFor={fieldId("description")} className="text-[13.5px] font-semibold text-foreground">Descrição</label>
            <span aria-hidden className="text-[12.5px] tabular-nums text-muted-foreground">{form.description.length}/{DESCRIPTION_MAX}</span>
          </div>
          <textarea id={fieldId("description")} className="vp-field pq-area resize-none leading-relaxed" rows={5} value={form.description} maxLength={DESCRIPTION_MAX}
            onChange={(event) => set({ description: event.target.value })} placeholder="O que o comprador recebe e o resultado que pode esperar."
            aria-invalid={error("description") ? true : undefined} aria-describedby="pf-description-msg" />
          {error("description")
            ? <Problem id="pf-description-msg">{error("description")}</Problem>
            : <FieldHint><span id="pf-description-msg">{chars > 0 && chars < DESCRIPTION_MIN ? `Aparece no checkout. Faltam ${DESCRIPTION_MIN - chars} para os ${DESCRIPTION_MIN} que a análise pede.` : `Aparece no checkout. A análise pede pelo menos ${DESCRIPTION_MIN} caracteres.`}</span></FieldHint>}
        </div>

        <div className="p-5 sm:p-7">
          <h3 className="text-[16px] font-bold tracking-[-0.01em] text-foreground">Página e atendimento</h3>
          <p className="mt-0.5 text-[14px] leading-snug text-muted-foreground">A equipe confere esses dados na análise. O nome do produtor aparece no checkout.</p>
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-x-5 gap-y-5 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
            <TextField field="pageUrl" label="Página de vendas" value={form.pageUrl} onChange={(pageUrl) => set({ pageUrl })} error={error("pageUrl")} placeholder="seuproduto.com" inputMode="url" />
            <TextField field="displayName" label="Nome do produtor" value={form.displayName} onChange={(displayName) => set({ displayName })} error={error("displayName")} placeholder="Seu nome ou o da sua marca" maxLength={120} />
            <TextField field="supportEmail" label="E-mail de suporte" value={form.supportEmail} onChange={(supportEmail) => set({ supportEmail })} error={error("supportEmail")} placeholder="suporte@seuproduto.com" type="email" inputMode="email" />
            <TextField field="supportPhone" label="Telefone de suporte" value={form.supportPhone} onChange={(value) => set({ supportPhone: formatPhone(value) })} error={error("supportPhone")} placeholder="(11) 91234-5678" inputMode="tel" />
          </div>
        </div>
      </section>
    </div>
  );
}

/* ───────── Pagamento e entrega ───────── */

const DELIVERY = [
  { value: "digital", label: "Área de membros", text: "O comprador recebe o acesso às aulas quando o pagamento é confirmado.", icon: GraduationCap },
  { value: "link", label: "Só o pagamento", text: "Você entrega o produto por conta própria.", icon: Link2 },
  { value: "email", label: "Acesso por e-mail", text: "Você envia o material por e-mail ao comprador.", icon: Mail },
  { value: "external", label: "Área externa", text: "O acesso é na sua plataforma e você libera por lá.", icon: ExternalLink },
];

export function PaymentStep({ form, set, allowed }: StepProps & { allowed: AllowedMethods }) {
  const anyAllowed = allowed.pix || allowed.card || allowed.boleto;
  const anyOn = (form.pix && allowed.pix) || (form.card && allowed.card) || (form.boleto && allowed.boleto);
  const known = DELIVERY.some((option) => option.value === form.deliveryType);

  return (
    <div className="space-y-5">
      <StudioHeading title="Pagamento e entrega" subtitle="Como o comprador paga, o que ele preenche e como recebe o que comprou." />

      <StudioPanel title="Formas de pagamento" subtitle="O comprador escolhe entre as que estiverem ligadas.">
        {!anyAllowed ? (
          <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />} title="Nenhuma forma de pagamento liberada">
            Sua conta ainda não tem formas de pagamento liberadas. <Link to="/suporte" className="font-semibold text-primary underline-offset-2 hover:underline">Fale com o suporte</Link> para liberar.
          </Notice>
        ) : (
          <div id={fieldId("pix")} tabIndex={-1} className="outline-none">
            <GroupBox>
              {allowed.pix && <ToggleRow icon={<QrCode className="h-[18px] w-[18px]" />} title="Pix" description="QR Code ou copia e cola."><Switch checked={form.pix} onCheckedChange={(pix) => set({ pix })} aria-label="Aceitar Pix" /></ToggleRow>}
              {allowed.card && <ToggleRow icon={<CreditCard className="h-[18px] w-[18px]" />} title="Cartão de crédito" description="Parcelado em até 12 vezes."><Switch checked={form.card} onCheckedChange={(card) => set({ card })} aria-label="Aceitar cartão de crédito" /></ToggleRow>}
              {allowed.boleto && <ToggleRow icon={<FileText className="h-[18px] w-[18px]" />} title="Boleto" description="Para quem prefere pagar no banco." tone="warning"><Switch checked={form.boleto} onCheckedChange={(boleto) => set({ boleto })} aria-label="Aceitar boleto" /></ToggleRow>}
            </GroupBox>
            {!anyOn && (
              <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />} className="mt-4">
                Ligue pelo menos uma forma de pagamento. Sem isso o comprador não consegue pagar e o produto não vai para a análise.
              </Notice>
            )}
            <FieldHint className="mt-3">As taxas de cada forma estão em <Link to="/financeiro/taxas" className="font-semibold text-primary underline-offset-2 hover:underline">Financeiro, Taxas</Link>.</FieldHint>
          </div>
        )}
      </StudioPanel>

      <StudioPanel title="Formulário de compra" subtitle="Campos a mais que o comprador preenche.">
        <GroupBox>
          <ToggleRow icon={<Mail className="h-[18px] w-[18px]" />} title="Confirmação de e-mail" description="O comprador digita o e-mail duas vezes."><Switch checked={form.emailConfirm} onCheckedChange={(emailConfirm) => set({ emailConfirm })} aria-label="Pedir confirmação de e-mail" /></ToggleRow>
          <ToggleRow icon={<MapPin className="h-[18px] w-[18px]" />} title="Endereço do comprador" description="Pede o CEP e o endereço."><Switch checked={form.addressRequired} onCheckedChange={(addressRequired) => set({ addressRequired })} aria-label="Pedir endereço do comprador" /></ToggleRow>
        </GroupBox>
      </StudioPanel>

      <StudioPanel title="Entrega" subtitle="O que acontece depois que o pagamento é confirmado.">
        <div role="radiogroup" aria-label="Entrega" className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
          {DELIVERY.map((option) => (
            <OptionCard key={option.value} selected={form.deliveryType === option.value} onClick={() => set({ deliveryType: option.value })} icon={<option.icon className="h-[18px] w-[18px]" />} title={option.label} description={option.text} />
          ))}
        </div>
        {form.deliveryType === "digital" ? (
          <Notice tone="ok" icon={<GraduationCap className="h-4 w-4" />} className="mt-4">
            Ao salvar, criamos uma Área de membros em rascunho para este produto, se ainda não existir. As aulas você monta em <Link to="/vendas/conteudo" className="font-semibold text-primary underline-offset-2 hover:underline">Área de membros</Link>.
          </Notice>
        ) : (
          <Notice tone="info" className="mt-4">
            {known
              ? "A plataforma só entrega sozinha a Área de membros. Nesta opção, enviar o produto ao comprador é com você: nenhum e-mail ou arquivo sai daqui."
              : `Este produto está marcado com um tipo antigo (${DELIVERY_LABELS[form.deliveryType] ?? form.deliveryType}), que continua valendo. Para mudar, escolha uma das opções acima.`}
          </Notice>
        )}
      </StudioPanel>
    </div>
  );
}

/* ───────── Checkout ───────── */

/** Mesmos três temas do checkout público (`resolveThemeMode`): o que não for branco nem escuro é o cinza. */
const themeLabel = (value: string | null | undefined) => (value === "dark" ? "Escuro" : value === "white" ? "Branco" : "Cinza");

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <dt className="text-[14px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-[14px] font-semibold text-foreground">{children}</dd>
    </div>
  );
}

/**
 * A aparência do checkout (cor, tema, timer, selo, banners) é editada só no construtor, que mostra o checkout de verdade.
 * Aqui fica o resumo do que está salvo, o link e a entrada para o construtor.
 */
export function CheckoutStep({ product, form, allowed, live, onCustomize }: { product: Product; form: ProductForm; allowed: AllowedMethods; live: boolean; onCustomize: () => void }) {
  const link = product.checkout_url ? getCheckoutLink(product.checkout_url) : "";
  const color = /^#[0-9a-fA-F]{6}$/.test(product.checkout_button_color ?? "") ? product.checkout_button_color! : "#10b981";
  const methods = checkoutMethods({ checkout_pix_enabled: form.pix, checkout_credit_card_enabled: form.card, checkout_boleto_enabled: form.boleto }, allowed);
  const banners = [product.checkout_banner_desktop_url && "computador", product.checkout_banner_mobile_url && "celular"].filter(Boolean) as string[];

  return (
    <div className="space-y-5">
      <StudioHeading title="Checkout" subtitle="A página onde o comprador paga. A aparência é ajustada no construtor, com a prévia do checkout de verdade." />

      <section className="vp-sheet p-5 sm:p-7" aria-label="Link do checkout">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-[260px]">
            <p className="text-[16px] font-bold leading-tight text-foreground">Link do checkout</p>
            {link ? (
              <p className="mt-2 flex items-center gap-2 rounded-[12px] bg-muted/60 px-3 py-2.5">
                <Link2 aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-[13.5px] text-foreground">{link.replace(/^https?:\/\//, "")}</span>
              </p>
            ) : <p className="mt-1 text-[14px] text-muted-foreground">Este produto ainda não tem link de checkout.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {link && <button type="button" onClick={() => { void copyText(link, "Link copiado."); }} className="vp-ghost"><Copy className="h-4 w-4" /> Copiar link</button>}
            {link && live && <button type="button" onClick={() => openExternal(link)} className="vp-ghost"><ExternalLink className="h-4 w-4" /> Abrir</button>}
          </div>
        </div>
        {link && !live && <FieldHint className="mt-3">O link só abre para compradores com o produto ativo.</FieldHint>}
      </section>

      <StudioPanel
        title="Como está o checkout"
        subtitle="O que está salvo hoje."
        aside={<button type="button" onClick={onCustomize} className="vp-cta shrink-0"><Palette className="h-4 w-4" /> Personalizar o checkout</button>}
      >
        <dl className="divide-y divide-border overflow-hidden rounded-[16px] border border-border">
          <Fact label="Cor do botão"><span className="inline-flex items-center gap-2"><span aria-hidden className="h-4 w-4 rounded-full ring-1 ring-black/10" style={{ backgroundColor: color }} />{color.toUpperCase()}</span></Fact>
          <Fact label="Tema">{themeLabel(product.checkout_theme)}</Fact>
          <Fact label="Timer de urgência">{product.checkout_timer_enabled ? `Ligado, ${product.checkout_timer_minutes ?? 15} min` : "Desligado"}</Fact>
          <Fact label="Selo de garantia">{product.checkout_guarantee_enabled ? "Ligado, 7 dias" : "Desligado"}</Fact>
          <Fact label="Banners">{banners.length ? `No ${banners.join(" e no ")}` : "Nenhum"}</Fact>
          <Fact label="Formas de pagamento">{methods.length ? methods.join(", ") : "Nenhuma ligada"}</Fact>
        </dl>
      </StudioPanel>
    </div>
  );
}

/* ───────── Situação e o que falta para a análise ───────── */

const STAGE_TEXT: Record<ProductStage, { title: string; text: string }> = {
  draft: { title: "Rascunho", text: "O checkout abre para compradores depois que a equipe aprovar o produto." },
  review: { title: "Em análise", text: "A equipe está conferindo o produto. Quando for aprovado, o checkout abre e você recebe um aviso no painel." },
  live: { title: "No ar", text: "O produto foi aprovado e o link do checkout está aberto." },
  paused: { title: "Vendas pausadas", text: "Você pausou as vendas. O link do checkout está fora do ar até reativar." },
  held: { title: "Desativado pela equipe", text: "O link do checkout está fora do ar. Ajuste o que for preciso e envie de novo para a análise." },
};

export function StatusPanel({ stage, reason, items, dirty, busy, collapsible, open, link, onToggle, onJump, onSubmit, onResume }: {
  stage: ProductStage;
  /** Motivo informado pela equipe (produto desativado ou devolvido para revisão). */
  reason: string | null;
  items: ReviewItem[];
  dirty: boolean;
  busy: boolean;
  /** No celular a lista do que falta começa recolhida e abre pelo contador. */
  collapsible: boolean;
  open: boolean;
  /** Link do checkout, mostrado como atalho quando o produto está no ar. */
  link?: string;
  onToggle: () => void;
  onJump: (item: ReviewItem) => void;
  onSubmit: () => void;
  onResume: () => void;
}) {
  const info = STAGE_TEXT[stage];
  const canSubmit = stage === "draft" || stage === "held";
  const missing = items.filter((item) => !item.done);
  const count = missing.length === 0 ? "Pronto para a análise" : missing.length === 1 ? "Falta 1 item" : `Faltam ${missing.length} itens`;

  return (
    <section className="pe-status" aria-label="Situação do produto" data-stage={stage} data-open={open ? "true" : undefined} data-ready={canSubmit && missing.length === 0 ? "true" : undefined}>
      <div className="pe-status-head">
        <p className="pe-status-title">{info.title}</p>
        {canSubmit && (collapsible
          ? <button type="button" className="pe-status-count" data-ready={missing.length === 0 ? "true" : undefined} onClick={onToggle} aria-expanded={open} aria-controls="pe-review-list">{count}</button>
          : <span className="pe-status-count" data-ready={missing.length === 0 ? "true" : undefined}>{count}</span>)}
      </div>
      <p className="pe-status-text">{info.text}</p>
      {reason && (stage === "held" || stage === "review") && <p className="pe-status-reason"><span className="font-semibold text-foreground">Motivo informado pela equipe:</span> {reason}</p>}

      {canSubmit && (
        <>
          <div id="pe-review-list" className="pe-review">
            {missing.length === 0 ? (
              <p className="pe-review-ready"><Check className="h-3.5 w-3.5 shrink-0" strokeWidth={3} aria-hidden />Tudo o que a equipe confere está preenchido.</p>
            ) : (
              <>
                <p className="pe-review-lead">Para enviar para a análise, falta:</p>
                <ul aria-label="O que falta para a análise">
                  {missing.map((item) => (
                    <li key={item.key}><button type="button" className="pe-review-row" onClick={() => onJump(item)}><span className="pe-review-dot" aria-hidden />{item.label}</button></li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <button type="button" className="vp-cta pe-status-cta" disabled={busy || missing.length > 0} onClick={onSubmit}>
            <Send className="h-4 w-4" aria-hidden />{dirty ? "Salvar e enviar para análise" : "Enviar para análise"}
          </button>
        </>
      )}
      {stage === "live" && link && <button type="button" className="vp-ghost pe-status-cta" onClick={() => { void copyText(link, "Link copiado."); }}><Copy className="h-4 w-4" aria-hidden />Copiar link do checkout</button>}
      {stage === "paused" && <button type="button" className="vp-cta pe-status-cta" disabled={busy} onClick={onResume}>Reativar vendas</button>}
    </section>
  );
}
