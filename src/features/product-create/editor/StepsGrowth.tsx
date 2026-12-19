import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { AlertTriangle, ArrowUpRight, Check, Clock, Copy, Crosshair, ExternalLink, Globe, GraduationCap, Handshake, Layers, Loader2, MessageSquare, Megaphone, Package, Plus, QrCode, Send, ShoppingCart, Sparkles, Tag, Trash2, Users, Zap } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { FieldHint, FieldLabel, GroupBox, ToggleRow } from "@/components/seller-ui/form";
import { Notice, OptionCard, StepEmpty, StudioHeading, StudioPanel } from "@/components/seller-ui/studio";
import { StatusPill } from "@/components/seller-ui/tx";
import { copyText } from "@/components/seller-ui/copy";
import { useConfirm } from "@/components/seller-ui/confirm";
import { InviteDialog, type InviteTarget, type InviteValues } from "@/components/marketing/InviteDialog";
import { STATE_META, coState, holdsProduct, type CoProduction } from "@/components/marketing/coproMeta";
import { MAX_ORDER_BUMPS, orderBumpError } from "@/components/products/orderBumps";
import { formatCurrency, getCheckoutLink, type Product } from "@/components/products/productPresentation";
import { openExternal } from "@/lib/safeUrl";
import { cn } from "@/lib/utils";
import { ProductThumb } from "../CoverPicker";
import { changeSplit, inviteCoProducer, loadCoProductions, removeCoProduction } from "../coproApi";
import { defaultCheckoutProcessor } from "@/features/public-checkout/processor";
import { isWebAddress, normalizeUrl, offerChargePrice, offerLinkFor, offerTarget, priceNumber, type OfferCandidate, type UpsellType } from "../productRules";
import { MoneyField, TextField, fieldId, type StepProps } from "./StepsCore";

function Loading({ label }: { label: string }) {
  return <div role="status" className="vp-sheet flex items-center justify-center gap-3 px-6 py-14 text-[14px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />{label}</div>;
}

function LoadFailed({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <Notice tone="warn" title="Não foi possível carregar">
      {children} <button type="button" onClick={onRetry} className="font-semibold text-primary underline-offset-2 hover:underline">Tentar de novo</button>
    </Notice>
  );
}

/* ───────── Order bump ───────── */

interface BumpRow { id: string; bump_product_id: string }
interface BumpOption { id: string; name: string; price: number; image_url: string | null; status: string }

export function OrderBumpStep({ userId, productId }: { userId: string; productId: string }) {
  const [bumps, setBumps] = useState<BumpRow[] | null>(null);
  const [others, setOthers] = useState<BumpOption[]>([]);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false); // um pedido por vez: clique duplo não adiciona nem remove duas vezes

  const load = useCallback(async () => {
    setFailed(false);
    const [rows, mine] = await Promise.all([
      supabase.from("order_bumps").select("id, bump_product_id").eq("product_id", productId).order("sort_order", { ascending: true }),
      supabase.from("products").select("id, name, price, image_url, status").eq("user_id", userId).is("deleted_at", null).neq("id", productId),
    ]);
    if (rows.error || mine.error) { setFailed(true); setBumps([]); return; }
    setBumps((rows.data ?? []) as BumpRow[]);
    setOthers((mine.data ?? []) as BumpOption[]);
  }, [userId, productId]);

  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    if (!pick || !bumps || lock.current) return;
    if (bumps.length >= MAX_ORDER_BUMPS) { toast.error(`Cada produto pode ter até ${MAX_ORDER_BUMPS} order bumps.`); return; }
    lock.current = true; setBusy("add");
    const nextOrder = bumps.length;
    const { data, error } = await supabase.from("order_bumps").insert({ product_id: productId, bump_product_id: pick, sort_order: nextOrder }).select("id, bump_product_id").maybeSingle();
    lock.current = false; setBusy(null);
    if (error || !data) { toast.error(orderBumpError(error)); return; }
    setBumps((current) => [...(current ?? []), data as BumpRow]);
    setPick("");
    toast.success("Order bump adicionado.");
  };

  const remove = async (id: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(id);
    // Só apaga oferta deste produto (a política do banco confere o dono).
    const { error } = await supabase.from("order_bumps").delete().eq("id", id).eq("product_id", productId);
    lock.current = false; setBusy(null);
    if (error) { toast.error("Não foi possível remover o order bump. Tente de novo."); return; }
    setBumps((current) => (current ?? []).filter((bump) => bump.id !== id));
    toast.success("Order bump removido.");
  };

  const heading = <StudioHeading title="Order bump" subtitle="Uma oferta a mais que aparece no checkout, antes do pagamento. O comprador adiciona ao pedido com um toque." />;
  if (bumps === null) return <div>{heading}<Loading label="Carregando as ofertas" /></div>;
  if (failed) return <div>{heading}<LoadFailed onRetry={() => { setBumps(null); void load(); }}>As ofertas deste produto não carregaram.</LoadFailed></div>;

  const used = new Set(bumps.map((bump) => bump.bump_product_id));
  const available = others.filter((product) => product.status === "active" && !used.has(product.id));
  const hasActive = others.some((product) => product.status === "active");

  if (bumps.length === 0 && !hasActive) {
    return (
      <div>{heading}
        <StepEmpty icon={<Layers className="h-7 w-7" />} title="Você ainda não tem outro produto ativo"
          action={<button type="button" onClick={() => window.open("/vendas/produtos/novo/editar", "_blank", "noopener,noreferrer")} className="vp-cta"><Plus className="h-4 w-4" /> Criar outro produto</button>}>
          O order bump é outro produto seu, já aprovado, oferecido junto com este. Crie mais um produto e espere a aprovação para configurar.
        </StepEmpty>
      </div>
    );
  }

  return (
    <div>{heading}
      <StudioPanel title="Ofertas neste checkout" subtitle={`Até ${MAX_ORDER_BUMPS} por produto.`}
        aside={<span className="rounded-full bg-muted px-3 py-1 text-[13px] font-semibold tabular-nums text-muted-foreground">{bumps.length} de {MAX_ORDER_BUMPS}</span>}>
        {bumps.length > 0 ? (
          <GroupBox>
            {bumps.map((bump) => {
              const product = others.find((item) => item.id === bump.bump_product_id);
              const off = !product || product.status !== "active";
              return (
                <div key={bump.id} className="flex items-center gap-3.5 px-4 py-3.5">
                  <ProductThumb image={product?.image_url} className="h-12 w-12" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] font-semibold text-foreground">{product?.name || "Produto removido"}</p>
                    <p className={cn("text-[13.5px] tabular-nums", off ? "text-muted-foreground" : "font-bold vp-green-ink")}>{off ? "Fora do ar: não aparece no checkout" : formatCurrency(Number(product!.price))}</p>
                  </div>
                  <button type="button" onClick={() => { void remove(bump.id); }} disabled={busy !== null} aria-label={`Remover order bump ${product?.name || ""}`.trim()} className="vp-orb text-destructive">
                    {busy === bump.id ? <Loader2 className="h-[18px] w-[18px] animate-spin motion-reduce:animate-none" /> : <Trash2 className="h-[18px] w-[18px]" />}
                  </button>
                </div>
              );
            })}
          </GroupBox>
        ) : (
          <p className="rounded-[16px] border border-dashed border-border px-4 py-6 text-center text-[14px] text-muted-foreground">Nenhuma oferta ainda. Escolha um produto abaixo.</p>
        )}

        {available.length > 0 && bumps.length < MAX_ORDER_BUMPS && (
          <div className="mt-6">
            <FieldLabel htmlFor="bump-select">Adicionar produto</FieldLabel>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger id="bump-select" className="vp-r16 h-12 min-w-0 flex-1 border-border bg-background px-4 text-[15px]"><SelectValue placeholder="Escolha um dos seus produtos" /></SelectTrigger>
                <SelectContent collisionPadding={16}>
                  {available.map((product) => <SelectItem key={product.id} value={product.id}>{product.name} <span className="text-muted-foreground">{formatCurrency(Number(product.price))}</span></SelectItem>)}
                </SelectContent>
              </Select>
              <button type="button" onClick={() => { void add(); }} disabled={!pick || busy !== null} className="vp-cta">
                {busy === "add" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Plus className="h-4 w-4" />} Adicionar
              </button>
            </div>
            <FieldHint>Só entram produtos seus que estão ativos. As ofertas são salvas na hora.</FieldHint>
          </div>
        )}
      </StudioPanel>
    </div>
  );
}

/* ───────── Upsell e downsell ───────── */

const UPSELL_OPTIONS: Array<{ value: UpsellType; label: string; text: string; icon: typeof Check }> = [
  { value: "none", label: "Nenhum", text: "O comprador vê só a confirmação do pagamento.", icon: Check },
  { value: "popup", label: "Cartão de oferta", text: "A oferta aparece na própria tela de pagamento aprovado.", icon: Sparkles },
  { value: "page", label: "Levar para a página", text: "Depois de pagar, o comprador é levado ao endereço da oferta.", icon: ExternalLink },
];

type OfferMode = "product" | "link";

/** O checkout tem como cobrar a oferta agora? Sem adquirente a etapa cobrável vira link (falha fechada, `stepMode` do checkout). */
const offerChargeReady = () => defaultCheckoutProcessor.available && typeof defaultCheckoutProcessor.createOfferPayment === "function";

/** Os outros produtos do vendedor, para escolher a oferta. */
function useOfferProducts(userId: string, productId: string) {
  const [list, setList] = useState<OfferCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    const { data, error } = await supabase.from("products").select("id, name, price, image_url, status, checkout_url")
      .eq("user_id", userId).is("deleted_at", null).neq("id", productId).order("created_at", { ascending: true });
    if (error) { setFailed(true); setList([]); return; }
    setList(Array.isArray(data) ? (data as OfferCandidate[]) : []);
  }, [userId, productId]);
  useEffect(() => { void load(); }, [load]);
  return { list, failed, retry: () => { setList(null); void load(); } };
}

const isSellable = (product: OfferCandidate) => product.status === "active" && Number(product.price) > 0 && !!product.checkout_url;

/** O que o campo de preço da oferta faz, com os valores de verdade. */
function chargeHint(masked: string, normal: number): string {
  const offer = masked.trim() ? priceNumber(masked) : 0;
  if (!offer) return `Vazio, o comprador paga o preço normal: ${formatCurrency(normal)}.`;
  if (offer >= normal) return `Igual ou acima do preço normal não vale: o comprador paga ${formatCurrency(normal)}.`;
  return `O comprador paga ${formatCurrency(offer)}, com o preço normal de ${formatCurrency(normal)} riscado.`;
}

/**
 * De onde vem a oferta: um produto do próprio vendedor (o link vira o checkout dele e o checkout cobra ali mesmo)
 * ou um link de fora (o botão só abre o endereço).
 */
function OfferSource({ which, mode, onMode, url, onUrl, price, onPrice, products, mainId, redirect, error, linkLabel, linkHint, linkExtra, onRetry, failed }: {
  which: "upsell" | "downsell";
  mode: OfferMode | null;
  onMode: (mode: OfferMode) => void;
  url: string;
  onUrl: (url: string) => void;
  price: string;
  onPrice: (price: string) => void;
  products: OfferCandidate[] | null;
  mainId: string;
  /** Upsell do tipo "Levar para a página": o comprador vai ao checkout do produto e paga o preço normal. */
  redirect: boolean;
  error: StepProps["error"];
  linkLabel: string;
  linkHint: string;
  linkExtra?: ReactNode;
  failed: boolean;
  onRetry: () => void;
}) {
  const urlField = which === "upsell" ? "upsellUrl" : "downsellUrl";
  const priceField = which === "upsell" ? "upsellPrice" : "downsellPrice";
  if (mode === null || products === null) return <p role="status" className="flex items-center gap-2 text-[14px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Carregando os seus produtos</p>;

  const target = offerTarget(url, products, mainId);
  const options = products.filter((product) => isSellable(product) || product.id === target?.id);
  const canPick = options.length > 0;
  const urlError = error(urlField);

  return (
    <div className="space-y-5">
      <div role="radiogroup" aria-label={which === "upsell" ? "De onde vem o upsell" : "De onde vem o downsell"} className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
        <OptionCard selected={mode === "product"} onClick={() => onMode("product")} disabled={!canPick} icon={<Package className="h-[18px] w-[18px]" />} title="Um produto seu"
          description={!canPick ? "Você ainda não tem outro produto ativo para oferecer." : redirect ? "Leva ao checkout de um produto seu que está no ar." : "O comprador paga a oferta ali mesmo, sem digitar os dados de novo."} />
        <OptionCard selected={mode === "link"} onClick={() => onMode("link")} icon={<Globe className="h-[18px] w-[18px]" />} title="Outro link"
          description="Uma página sua ou de outra plataforma. O botão abre o link; nada é cobrado por aqui." />
      </div>

      {failed && <LoadFailed onRetry={onRetry}>Os seus produtos não carregaram, então só dá para usar um link agora.</LoadFailed>}

      {mode === "product" ? (
        <>
          <div>
            <FieldLabel htmlFor={fieldId(urlField)}>{which === "upsell" ? "Produto oferecido" : "Produto do downsell"}</FieldLabel>
            <Select value={target?.id ?? ""} onValueChange={(id) => { const picked = products.find((product) => product.id === id); if (picked) onUrl(offerLinkFor(picked.checkout_url)); }}>
              <SelectTrigger id={fieldId(urlField)} aria-invalid={urlError ? true : undefined} className={cn("vp-r16 h-12 min-w-0 border-border bg-background px-4 text-[15px]", urlError && "!border-destructive")}>
                <SelectValue placeholder="Escolha um dos seus produtos" />
              </SelectTrigger>
              <SelectContent collisionPadding={16}>
                {options.map((product) => (
                  <SelectItem key={product.id} value={product.id}>
                    {product.name} <span className="text-muted-foreground">{isSellable(product) ? formatCurrency(Number(product.price)) : "fora do ar"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {urlError && !target ? <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">Escolha o produto da oferta, ou desligue esta oferta.</p>
              : <FieldHint>Só entram produtos seus que estão ativos. O link da oferta é o checkout desse produto.</FieldHint>}
          </div>

          {target && !isSellable(target) && (
            <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />}>Este produto não está ativo. Enquanto ele não estiver no ar, a oferta não é cobrada e o botão leva a um checkout fechado.</Notice>
          )}

          {target && (redirect ? (
            <FieldHint>O comprador vai ao checkout desse produto, preenche os dados de novo e paga o preço normal, {formatCurrency(Number(target.price))}. Para cobrar um preço de oferta na própria confirmação, escolha Cartão de oferta.</FieldHint>
          ) : (
            <div className="sm:max-w-[340px]">
              <MoneyField field={priceField} label={which === "upsell" ? "Preço da oferta (opcional)" : "Preço do downsell (opcional)"} value={price} onChange={onPrice} error={error(priceField)} hint={chargeHint(price, Number(target.price))} />
            </div>
          ))}
        </>
      ) : (
        <>
          <TextField field={urlField} label={linkLabel} value={url} onChange={onUrl} error={urlError} type="url" inputMode="url" placeholder="https://" hint={linkHint} />
          {linkExtra}
        </>
      )}
    </div>
  );
}

function JourneyStep({ n, label, title, price, muted }: { n: number; label: string; title: string; price?: number; muted?: boolean }) {
  return (
    <li className={cn("flex min-h-[104px] flex-col gap-2 rounded-[16px] border p-4", muted ? "border-dashed border-border bg-muted/40" : "border-border bg-card")}>
      <span className={cn("grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold tabular-nums", muted ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground")}>{n}</span>
      <div className="min-w-0">
        <p className="text-[12.5px] leading-tight text-muted-foreground">{label}</p>
        <p className={cn("mt-0.5 line-clamp-2 break-words text-[14px] font-bold leading-tight", muted ? "text-muted-foreground" : "text-foreground")}>{title}</p>
      </div>
      {typeof price === "number" && price > 0 && <p className="mt-auto text-[13.5px] font-bold tabular-nums text-foreground">{formatCurrency(price)}</p>}
    </li>
  );
}

export function UpsellStep({ form, set, error, userId, productId }: StepProps & { userId: string; productId: string }) {
  const offers = useOfferProducts(userId, productId);
  const list = offers.list;
  const [upMode, setUpMode] = useState<OfferMode | null>(null);
  const [downMode, setDownMode] = useState<OfferMode | null>(null);
  const typed = useRef({ upsell: "", downsell: "" }); // o link de fora digitado, para voltar a ele ao trocar de ideia

  // Com os produtos lidos, cada oferta abre no modo do que está salvo: link de um produto seu, outro link, ou (vazia) produto.
  useEffect(() => {
    if (!list) return;
    const guess = (url: string): OfferMode => (offerTarget(url, list, productId) ? "product" : url.trim() || !list.some(isSellable) ? "link" : "product");
    setUpMode((mode) => mode ?? guess(form.upsellUrl));
    setDownMode((mode) => mode ?? guess(form.downsellUrl));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na primeira leitura da lista
  }, [list]);

  const switchMode = (which: "upsell" | "downsell", mode: OfferMode) => {
    const key = which === "upsell" ? "upsellUrl" : "downsellUrl";
    const url = form[key];
    const isProduct = !!offerTarget(url, list ?? [], productId);
    (which === "upsell" ? setUpMode : setDownMode)(mode);
    if (mode === "product" && !isProduct) { typed.current[which] = url; set({ [key]: "" }); }
    if (mode === "link" && (isProduct || !url.trim())) set({ [key]: typed.current[which] });
  };

  const offerOn = form.upsellEnabled && form.upsellType !== "none";
  const redirect = form.upsellType === "page";
  const upTarget = upMode === "product" ? offerTarget(form.upsellUrl, list ?? [], productId) : null;
  const downTarget = downMode === "product" ? offerTarget(form.downsellUrl, list ?? [], productId) : null;
  const upPrice = upTarget ? (redirect ? Number(upTarget.price) : offerChargePrice(form.upsellPrice, Number(upTarget.price))) : priceNumber(form.upsellPrice);
  const downPrice = downTarget ? offerChargePrice(form.downsellPrice, Number(downTarget.price)) : priceNumber(form.downsellPrice);
  const anyProduct = offerOn && (upMode === "product" || (form.downsellEnabled && downMode === "product"));

  return (
    <div className="space-y-5">
      <StudioHeading title="Upsell e downsell" subtitle="Uma oferta mostrada depois que o pagamento é aprovado. Ofereça um produto seu e o checkout cobra a oferta ali mesmo, ou use um link de fora." />

      <GroupBox>
        <ToggleRow icon={<ArrowUpRight className="h-[18px] w-[18px]" />} title="Oferta depois da compra" description="Desligada, o comprador vê só a confirmação.">
          <Switch checked={form.upsellEnabled} onCheckedChange={(upsellEnabled) => set({ upsellEnabled })} aria-label="Ligar a oferta depois da compra" />
        </ToggleRow>
      </GroupBox>

      {form.upsellEnabled && (
        <>
          <StudioPanel title="O caminho do comprador" subtitle="A ordem em que as telas aparecem.">
            <ol className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-[repeat(4,minmax(0,1fr))]">
              <JourneyStep n={1} label="Compra" title={form.name || "Seu produto"} price={priceNumber(form.price)} />
              <JourneyStep n={2} label={offerOn ? "Upsell" : "Sem upsell"} title={offerOn ? (upTarget?.name || form.upsellName || "Oferta complementar") : "Vai direto à confirmação"} price={offerOn ? upPrice : undefined} muted={!offerOn} />
              <JourneyStep n={3} label={offerOn && form.downsellEnabled ? "Downsell" : "Sem downsell"} title={offerOn && form.downsellEnabled ? (downTarget?.name || "Para quem recusar o upsell") : "Opcional"} price={offerOn && form.downsellEnabled ? downPrice : undefined} muted={!(offerOn && form.downsellEnabled)} />
              <JourneyStep n={4} label="Confirmação" title="Página de obrigado" />
            </ol>
          </StudioPanel>

          <StudioPanel title="Oferta de upsell">
            <div role="radiogroup" aria-label="Tipo de upsell" className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))]">
              {UPSELL_OPTIONS.map((option) => (
                <OptionCard key={option.value} selected={form.upsellType === option.value} onClick={() => set({ upsellType: option.value })} icon={<option.icon className="h-[18px] w-[18px]" />} title={option.label} description={option.text} />
              ))}
            </div>
            {offerOn && (
              <div className="mt-6 border-t border-border pt-6">
                <OfferSource
                  which="upsell" mode={upMode} onMode={(mode) => switchMode("upsell", mode)} url={form.upsellUrl} onUrl={(upsellUrl) => set({ upsellUrl })}
                  price={form.upsellPrice} onPrice={(upsellPrice) => set({ upsellPrice })} products={list} mainId={productId} redirect={redirect} error={error}
                  failed={offers.failed} onRetry={offers.retry}
                  linkLabel={redirect ? "Endereço da página de upsell" : "Link para comprar a oferta"}
                  linkHint={redirect ? "O comprador vê um aviso de alguns segundos e é levado para esse endereço." : "O botão do cartão abre esse link em outra aba."}
                  linkExtra={!redirect && (
                    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
                      <TextField field="upsellName" label="Nome da oferta" value={form.upsellName} onChange={(upsellName) => set({ upsellName })} placeholder="Ex.: Mentoria em grupo" maxLength={120} />
                      <MoneyField field="upsellPrice" label="Valor anunciado" value={form.upsellPrice} onChange={(upsellPrice) => set({ upsellPrice })} error={error("upsellPrice")} />
                      <TextField field="upsellDiscount" label="Desconto anunciado (%)" value={form.upsellDiscount} onChange={(value) => set({ upsellDiscount: value.replace(/\D/g, "").slice(0, 2) })} error={error("upsellDiscount")} inputMode="numeric" placeholder="0" hint="De 0 a 90. Com 0, não aparece." />
                    </div>
                  )}
                />
              </div>
            )}
          </StudioPanel>

          {offerOn && (
            <StudioPanel title="Downsell" subtitle="Uma segunda oferta, mostrada só para quem recusar o upsell."
              aside={<Switch checked={form.downsellEnabled} onCheckedChange={(downsellEnabled) => set({ downsellEnabled })} aria-label="Ligar o downsell" />}>
              {form.downsellEnabled ? (
                <OfferSource
                  which="downsell" mode={downMode} onMode={(mode) => switchMode("downsell", mode)} url={form.downsellUrl} onUrl={(downsellUrl) => set({ downsellUrl })}
                  price={form.downsellPrice} onPrice={(downsellPrice) => set({ downsellPrice })} products={list} mainId={productId} redirect={false} error={error}
                  failed={offers.failed} onRetry={offers.retry}
                  linkLabel="Link da oferta com valor menor" linkHint="O botão abre esse link em outra aba."
                  linkExtra={<div className="sm:max-w-[340px]"><MoneyField field="downsellPrice" label="Valor anunciado" value={form.downsellPrice} onChange={(downsellPrice) => set({ downsellPrice })} error={error("downsellPrice")} /></div>}
                />
              ) : (
                <p className="text-[14px] text-muted-foreground">Desligado.</p>
              )}
            </StudioPanel>
          )}

          {anyProduct && !offerChargeReady() && (
            <Notice tone="info" icon={<Clock className="h-4 w-4" />} title="Os pagamentos ainda não estão no ar">
              Até lá, o botão da oferta abre o checkout do produto escolhido em outra aba, e nada é cobrado na confirmação.
            </Notice>
          )}
        </>
      )}

      <StudioPanel title="Quando liberar o acesso"
        aside={<span className="shrink-0 rounded-full bg-warning/15 px-3 py-1 text-[12.5px] font-bold text-warning">Ainda sem efeito</span>}>
        <p className="mb-4 text-[14px] leading-relaxed text-muted-foreground">Hoje o acesso à Área de membros é liberado assim que o pagamento é confirmado, nas duas opções. A escolha fica salva para quando esse ajuste passar a valer.</p>
        <div role="radiogroup" aria-label="Quando liberar o acesso" className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
          <OptionCard selected={form.emailTiming === "immediate"} onClick={() => set({ emailTiming: "immediate" })} icon={<Zap className="h-[18px] w-[18px]" />} title="Logo após o pagamento" description="Assim que o pagamento é confirmado." />
          <OptionCard selected={form.emailTiming === "after_upsell"} onClick={() => set({ emailTiming: "after_upsell" })} icon={<Clock className="h-[18px] w-[18px]" />} title="Depois das ofertas" description="Espera o comprador passar pelo upsell e pelo downsell." />
        </div>
      </StudioPanel>
    </div>
  );
}

/* ───────── Coprodução ───────── */

export function CoProductionStep({ userId, ownEmail, product }: { userId: string; ownEmail: string; product: Pick<Product, "id" | "name" | "price" | "image_url"> }) {
  const [rows, setRows] = useState<CoProduction[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [target, setTarget] = useState<InviteTarget | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

  const load = useCallback(async () => {
    const result = await loadCoProductions(userId, product.id);
    if (!result.ok) { setFailed(result.message ?? "A coprodução deste produto não carregou."); setRows([]); return; }
    setFailed(null); setRows(result.rows ?? []);
  }, [userId, product.id]);

  useEffect(() => { void load(); }, [load]);

  const heading = <StudioHeading title="Coprodução" subtitle="Divida o valor líquido de cada venda deste produto com um parceiro. Ele precisa aceitar o convite." />;
  if (rows === null) return <div>{heading}<Loading label="Carregando a coprodução" /></div>;
  if (failed) return <div>{heading}<LoadFailed onRetry={() => { setRows(null); void load(); }}>{failed}</LoadFailed></div>;

  const current = rows.find(holdsProduct) ?? null;
  const past = rows.filter((row) => !holdsProduct(row));

  const save = async (values: InviteValues) => {
    const result = target?.mode === "edit" && current ? await changeSplit(userId, current, values.split) : await inviteCoProducer(userId, product.id, values.email, values.split);
    if (!result.ok) return { ok: false, message: result.message };
    toast.success(target?.mode === "edit" ? "Divisão atualizada." : "Convite criado. O parceiro vê em Coproduções ao entrar com esse e-mail.");
    setTarget(null);
    await load();
    return { ok: true };
  };

  const remove = async (row: CoProduction) => {
    if (busyId) return;
    const state = coState(row);
    const copy = state === "pending"
      ? { title: "Cancelar este convite?", description: `${row.co_producer_email} deixa de ver o convite. Você pode convidar de novo depois.`, confirmLabel: "Cancelar convite", done: "Convite cancelado." }
      : state === "rejected"
        ? { title: "Remover da lista?", description: `O convite recusado por ${row.co_producer_email} sai da lista.`, confirmLabel: "Remover", done: "Convite removido da lista." }
        : { title: "Encerrar a parceria?", description: `As próximas vendas deixam de ser divididas com ${row.co_producer_email}. O que já foi dividido continua com ele.`, confirmLabel: "Encerrar parceria", done: "Parceria encerrada." };
    if (!(await ask({ title: copy.title, description: copy.description, confirmLabel: copy.confirmLabel, cancelLabel: "Voltar" }))) return;
    setBusyId(row.id);
    const result = await removeCoProduction(userId, row);
    setBusyId(null);
    if (!result.ok) { toast.error(result.message); return; }
    toast.success(copy.done);
    await load();
  };

  const line = (row: CoProduction, actions: ReactNode) => {
    const meta = STATE_META[coState(row)];
    return (
      <div key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-[14px] font-bold text-muted-foreground">{(row.co_producer_email || "?").charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1 basis-[180px]">
          <p className="truncate text-[14.5px] font-semibold text-foreground">{row.co_producer_email}</p>
          <p className="text-[13px] tabular-nums text-muted-foreground">Recebe {Number(row.split_percentage)}% do valor líquido, você fica com {100 - Number(row.split_percentage)}%</p>
        </div>
        <StatusPill label={meta.label} tone={meta.tone} />
        <div className="flex items-center gap-2">{actions}</div>
      </div>
    );
  };

  return (
    <div className="space-y-5">{heading}
      {current ? (
        <StudioPanel title="Coprodução deste produto" subtitle="Cada produto tem um parceiro por vez.">
          <GroupBox>
            {line(current, <>
              {current.status === "pending" && <button type="button" className="vp-ghost !h-10 px-4 text-[13.5px]" onClick={() => setTarget({ mode: "edit", productId: product.id, email: current.co_producer_email, split: Number(current.split_percentage) })}>Alterar divisão</button>}
              <button type="button" className="vp-ghost !h-10 px-4 text-[13.5px] text-destructive" disabled={busyId === current.id} onClick={() => { void remove(current); }}>{current.status === "pending" ? "Cancelar convite" : "Encerrar parceria"}</button>
            </>)}
          </GroupBox>
          {current.status === "pending" && <FieldHint className="mt-3">Não enviamos e-mail: o parceiro vê o convite em Marketing, Coproduções, ao entrar na conta com esse e-mail.</FieldHint>}
        </StudioPanel>
      ) : (
        <StepEmpty icon={<Handshake className="h-7 w-7" />} title="Este produto não tem coprodução"
          action={<button type="button" className="vp-cta" onClick={() => setTarget({ mode: "create", productId: product.id })}><Plus className="h-4 w-4" /> Convidar coprodutor</button>}>
          Convide pelo e-mail da conta do parceiro e defina a parte dele, de 1% a 99% do valor líquido.
        </StepEmpty>
      )}

      {past.length > 0 && (
        <StudioPanel title="Convites recusados">
          <GroupBox>
            {past.map((row) => line(row, <button type="button" className="vp-ghost !h-10 px-4 text-[13.5px]" disabled={busyId === row.id} onClick={() => { void remove(row); }}>Remover da lista</button>))}
          </GroupBox>
        </StudioPanel>
      )}

      <InviteDialog target={target} products={[{ id: product.id, name: product.name, price: Number(product.price), image_url: product.image_url }]} ownEmail={ownEmail} onOpenChange={(open) => { if (!open) setTarget(null); }} onSave={save} />
      {dialog}
    </div>
  );
}

/* ───────── Links ───────── */

export function LinksStep({ product, pageUrl, live, onGo, onPixels }: { product: Product; pageUrl: string; live: boolean; onGo: (path: string) => void; onPixels: () => void }) {
  const [qr, setQr] = useState(false);
  const checkout = product.checkout_url ? getCheckoutLink(product.checkout_url) : "";
  const page = isWebAddress(pageUrl) ? normalizeUrl(pageUrl) : "";
  const price = formatCurrency(Number(product.price));
  const message = `${product.name}, ${price}`;
  const share = [
    { label: "WhatsApp", icon: MessageSquare, url: `https://wa.me/?text=${encodeURIComponent(`${message}: ${checkout}`)}` },
    { label: "Telegram", icon: Send, url: `https://t.me/share/url?url=${encodeURIComponent(checkout)}&text=${encodeURIComponent(message)}` },
    { label: "X", icon: Megaphone, url: `https://twitter.com/intent/tweet?text=${encodeURIComponent(message)}&url=${encodeURIComponent(checkout)}` },
  ];
  const more = [
    { label: "Área de membros", text: "Aulas e materiais entregues a quem compra.", icon: GraduationCap, run: () => onGo("/vendas/conteudo") },
    { label: "Cupons", text: "Códigos de desconto para este e outros produtos.", icon: Tag, run: () => onGo("/vendas/cupons") },
    { label: "Afiliados", text: "Abra o programa e defina a comissão de quem divulga.", icon: Users, run: () => onGo("/vendas/afiliados?tab=program") },
    { label: "Pixels e rastreamento", text: "Meta, Google, TikTok e outros pixels deste produto.", icon: Crosshair, run: onPixels },
  ];

  const row = (key: string, Icon: typeof Globe, label: string, text: string, url: string, withQr: boolean) => (
    <div key={key}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-5 sm:px-7">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><Icon className="h-[18px] w-[18px]" /></span>
        <div className="min-w-0 flex-1 basis-[240px]">
          <p className="text-[15px] font-bold leading-tight text-foreground">{label}</p>
          <p className="mt-0.5 text-[13.5px] text-muted-foreground">{text}</p>
          <p className="mt-2.5 truncate rounded-[12px] bg-muted/60 px-3 py-2 text-[13px] text-foreground">{url.replace(/^https?:\/\//, "")}</p>
        </div>
        <div className="flex items-center justify-end gap-2">
          {withQr && <button type="button" onClick={() => setQr((open) => !open)} aria-pressed={qr} aria-label="Mostrar QR Code" title="QR Code" className={cn("vp-orb", qr && "!border-primary !bg-accent text-accent-foreground")}><QrCode className="h-[18px] w-[18px]" /></button>}
          <button type="button" onClick={() => openExternal(url)} aria-label={`Abrir ${label.toLowerCase()}`} title="Abrir" className="vp-orb"><ExternalLink className="h-[18px] w-[18px]" /></button>
          <button type="button" onClick={() => { void copyText(url, "Link copiado."); }} className="vp-cta !h-11"><Copy className="h-4 w-4" /> Copiar</button>
        </div>
      </div>
      {withQr && qr && (
        <div className="flex flex-col items-center gap-3 border-t border-border bg-muted/30 py-6">
          <div className="rounded-[16px] bg-white p-3.5 ring-1 ring-black/5"><QRCodeSVG value={url} size={168} level="M" bgColor="#ffffff" fgColor="#0b1220" /></div>
          <p className="text-[13px] text-muted-foreground">Aponte a câmera do celular para abrir o checkout.</p>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      <StudioHeading title="Links" subtitle="Os endereços deste produto e os atalhos para o que é configurado em outras telas." />

      {checkout && !live && (
        <Notice tone="info" icon={<Clock className="h-4 w-4" />}>O link do checkout só abre para compradores com o produto ativo. Você já pode copiar e deixar pronto na sua página.</Notice>
      )}

      {checkout || page ? (
        <section className="vp-sheet divide-y divide-border overflow-hidden" aria-label="Links do produto">
          {checkout && row("checkout", ShoppingCart, "Link do checkout", "Leva direto ao pagamento deste produto.", checkout, true)}
          {page && row("page", Globe, "Página de vendas", "A página que apresenta o produto.", page, false)}
        </section>
      ) : (
        <StepEmpty icon={<Package className="h-7 w-7" />} title="Nenhum link ainda">Este produto não tem link de checkout. Preencha a página de vendas na etapa Produto para ela aparecer aqui.</StepEmpty>
      )}

      {checkout && live && (
        <StudioPanel title="Compartilhar" subtitle="Abre o aplicativo com o nome, o valor e o link do checkout.">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 sm:grid-cols-[repeat(3,minmax(0,1fr))]">
            {share.map((item) => <a key={item.label} href={item.url} target="_blank" rel="noopener noreferrer" className="vp-ghost"><item.icon className="h-4 w-4 text-muted-foreground" /> {item.label}</a>)}
          </div>
        </StudioPanel>
      )}

      <StudioPanel title="Mais deste produto" subtitle="Ficam em outras telas do painel.">
        <div className="pq-shortcuts">
          {more.map((item) => (
            <button key={item.label} type="button" onClick={item.run} className="pq-shortcut">
              <span className="pq-shortcut-icon"><item.icon className="h-[18px] w-[18px]" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block text-[14.5px] font-bold leading-tight text-foreground">{item.label}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{item.text}</span>
              </span>
            </button>
          ))}
        </div>
      </StudioPanel>
    </div>
  );
}

