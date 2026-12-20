/**
 * Construtor de checkout: personaliza a página onde o comprador paga, com a página de verdade ao lado (iframe).
 * Tela cheia, fora do DashboardLayout: usa useSellerSkin() e a raiz `vp-seller-shell vp-stage`.
 * Regras e gravações em `src/features/checkout-builder/` (modelo puro, API, salvamento automático, order bumps).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertCircle, ArrowLeft, Copy, CreditCard, ExternalLink, Eye, FileText, Loader2, Mail, MapPin, Monitor, QrCode, SlidersHorizontal, Smartphone } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { GroupBox, ToggleRow } from "@/components/seller-ui/form";
import { Notice } from "@/components/seller-ui/studio";
import { useConfirm } from "@/components/seller-ui/confirm";
import { CheckoutLivePreview } from "@/components/products/CheckoutLivePreview";
import { formatCurrency, getCheckoutLink } from "@/components/products/productPresentation";
import { copyText } from "@/features/public-checkout/copyText";
import { defaultCheckoutProcessor } from "@/features/public-checkout/processor";
import { useAuth } from "@/hooks/useAuth";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { BannerSlot, ColorPicker, Group, MinutesField, SaveBadge, SectionHead, ThemePicker, Thumb } from "@/features/checkout-builder/BuilderParts";
import { BumpsPanel } from "@/features/checkout-builder/BumpsPanel";
import { loadAllowed, loadBumps, loadProduct } from "@/features/checkout-builder/builderApi";
import { bannerIssue, bumpState, colorIssue, effective, fromProduct, previewOf, timerIssue, toRow, type Allowed, type BumpProduct, type BumpRow, type CheckoutRow, type Product, type Settings } from "@/features/checkout-builder/builderModel";
import { useAutosave } from "@/features/checkout-builder/useAutosave";
import "@/features/checkout-builder/checkoutBuilder.css";

const TABS = [
  { id: "look", label: "Aparência" },
  { id: "content", label: "Conteúdo" },
  { id: "payment", label: "Pagamento" },
  { id: "bumps", label: "Order bumps" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** Parte da prévia que acompanha cada seção (ids dos títulos do checkout público). */
const FOCUS: Record<TabId, string | null> = { look: null, content: null, payment: "ck-h-customer", bumps: "ck-h-bumps" };

type Load = "loading" | "ready" | "missing" | "error";

export default function CheckoutBuilder() {
  useSellerSkin();
  const { productId = "" } = useParams<{ productId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const userId = user?.id;
  const hinted = (location.state as { product?: Product } | null)?.product ?? null;

  const [load, setLoad] = useState<Load>("loading");
  const [attempt, setAttempt] = useState(0);
  const [product, setProduct] = useState<Product | null>(null);
  const [raw, setRaw] = useState<Settings | null>(null);
  const [allowed, setAllowed] = useState<Allowed | null>(null);
  const [allowedFailed, setAllowedFailed] = useState(false);
  const [initialRow, setInitialRow] = useState<CheckoutRow | null>(null);

  const [bumps, setBumps] = useState<BumpRow[]>([]);
  const [bumpProducts, setBumpProducts] = useState<BumpProduct[]>([]);
  const [bumpsStatus, setBumpsStatus] = useState<"loading" | "ready" | "error">("loading");

  const [tab, setTab] = useState<TabId>("look");
  const [device, setDevice] = useState<"desktop" | "mobile">(() => (typeof window !== "undefined" && window.innerWidth < 1024 ? "mobile" : "desktop"));
  const [mobileView, setMobileView] = useState<"edit" | "preview">("edit");
  const { ask, dialog } = useConfirm();

  /* Carga: a tela só fica editável com o produto lido agora (o que veio da lista pode estar velho). */
  useEffect(() => {
    if (!userId || !productId) return;
    let alive = true;
    setLoad("loading");
    Promise.all([loadProduct(userId, productId), loadAllowed(userId)])
      .then(([p, acc]) => {
        if (!alive) return;
        if (!p) { setLoad("missing"); return; }
        const s = fromProduct(p);
        setProduct(p);
        setAllowed(acc);
        setAllowedFailed(acc === null);
        setRaw(s);
        // A "foto" do salvo já com as formas da conta cortadas: abrir a tela não grava nada.
        setInitialRow(toRow(effective(s, acc), {}, p.checkout_timer_minutes ?? 15));
        setLoad("ready");
      })
      .catch(() => { if (alive) setLoad("error"); });
    return () => { alive = false; };
  }, [userId, productId, attempt]);

  const reloadBumps = useCallback(() => {
    if (!userId || !productId) return;
    setBumpsStatus("loading");
    loadBumps(userId, productId)
      .then(({ bumps: rows, products }) => { setBumps(rows); setBumpProducts(products); setBumpsStatus("ready"); })
      .catch(() => setBumpsStatus("error"));
  }, [userId, productId]);
  useEffect(() => { reloadBumps(); }, [reloadBumps]);

  const retryAllowed = async () => {
    if (!userId) return;
    const acc = await loadAllowed(userId);
    if (!acc) { toast.error("Ainda não deu para conferir. Tente de novo em instantes."); return; }
    setAllowed(acc); setAllowedFailed(false);
  };

  const settings = useMemo(() => (raw ? effective(raw, allowed) : null), [raw, allowed]);
  const patch = (next: Partial<Settings>) => setRaw((s) => (s ? { ...s, ...next } : s));

  /* Banner enviado: troca o arquivo pela URL, a não ser que a pessoa tenha escolhido outro enquanto subia. */
  const onBannerUploaded = useCallback((kind: "desktop" | "mobile", file: File, url: string) => {
    setRaw((s) => {
      if (!s) return s;
      if (kind === "desktop" && s.fileDesktop === file) { if (s.bannerDesktop.startsWith("blob:")) URL.revokeObjectURL(s.bannerDesktop); return { ...s, fileDesktop: null, bannerDesktop: url }; }
      if (kind === "mobile" && s.fileMobile === file) { if (s.bannerMobile.startsWith("blob:")) URL.revokeObjectURL(s.bannerMobile); return { ...s, fileMobile: null, bannerMobile: url }; }
      return s;
    });
  }, []);
  const autosave = useAutosave({ userId, productId, settings, initialRow, onBannerUploaded });

  const setBanner = (kind: "desktop" | "mobile", file: File | null) => {
    if (file) { const issue = bannerIssue(file); if (issue) { toast.error(issue); return; } }
    const url = file ? URL.createObjectURL(file) : "";
    setRaw((s) => {
      if (!s) return s;
      const prev = kind === "desktop" ? s.bannerDesktop : s.bannerMobile;
      if (prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return kind === "desktop" ? { ...s, bannerDesktop: url, fileDesktop: file } : { ...s, bannerMobile: url, fileMobile: file };
    });
  };

  /* Sair: grava antes; se não der, pergunta. */
  const leaving = useRef(false);
  const leave = async (to: string | -1) => {
    if (leaving.current) return;
    leaving.current = true;
    try {
      const ok = await autosave.flush();
      if (!ok) {
        const go = await ask(autosave.valid
          ? { title: "A última mudança não foi salva", description: "Confira a conexão. Se sair agora, ela se perde.", confirmLabel: "Sair sem salvar", cancelLabel: "Continuar aqui", tone: "warning" }
          : { title: "Tem um campo para corrigir", description: "A mudança com o campo marcado em vermelho não é salva. O resto já está salvo.", confirmLabel: "Sair sem essa mudança", cancelLabel: "Corrigir", tone: "warning" });
        if (!go) return;
      }
      if (to === -1) navigate(-1); else navigate(to);
    } finally { leaving.current = false; }
  };
  const goBack = () => void leave(location.key !== "default" ? -1 : "/vendas/produtos");

  const link = product?.checkout_url ? getCheckoutLink(product.checkout_url) : "";
  const live = product?.status === "active";
  const copyLink = async () => { if (await copyText(link)) toast.success("Link do checkout copiado."); else toast.error("Não foi possível copiar. Abra o checkout e copie o endereço do navegador."); };
  const openLink = () => window.open(link, "_blank", "noopener,noreferrer");

  const preview = useMemo(() => (product && settings ? previewOf(product, settings, bumps, bumpProducts) : null), [product, settings, bumps, bumpProducts]);
  const liveBumps = bumps.filter((b) => bumpState(b, bumpProducts.find((p) => p.id === b.bump_product_id)) === "live").length;

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const n = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    setTab(TABS[n].id);
    requestAnimationFrame(() => { const el = document.getElementById(`ckb-tab-${TABS[n].id}`); el?.focus(); el?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); });
  };

  if (load !== "ready" || !product || !settings) {
    return (
      <div className="vp-seller-shell vp-stage grid h-[100dvh] place-items-center px-6" role={load === "loading" ? "status" : undefined} aria-live="polite">
        {load === "loading" ? (
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <Loader2 className="h-7 w-7 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
            <p className="text-[14.5px] font-semibold">{hinted?.name ? `Abrindo o checkout de ${hinted.name}` : "Abrindo o construtor de checkout"}</p>
          </div>
        ) : (
          <div className="max-w-[380px] text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-accent text-accent-foreground"><AlertCircle className="h-6 w-6" aria-hidden /></span>
            <h1 className="mt-4 text-[19px] font-extrabold tracking-[-0.02em] text-foreground">{load === "missing" ? "Produto não encontrado" : "O construtor não abriu"}</h1>
            <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted-foreground">{load === "missing" ? "Ele pode ter sido apagado ou ser de outra conta." : "Confira a conexão e tente de novo. Nada foi mudado."}</p>
            <div className="mt-6 flex justify-center gap-2">
              <button type="button" className="vp-ghost" onClick={() => navigate("/vendas/produtos")}>Ir para Produtos</button>
              {load === "error" && <button type="button" className="vp-cta" onClick={() => setAttempt((n) => n + 1)}>Tentar de novo</button>}
            </div>
          </div>
        )}
      </div>
    );
  }

  const colorError = colorIssue(settings);
  const timerError = timerIssue(settings);
  const noMethod = !settings.pix && !settings.card && !settings.boleto;
  const methodDesc = (ok: boolean | undefined, text: string) => (ok === false ? "Não liberado na sua conta. Fale com o suporte para liberar." : text);

  const linkActions = (full: boolean) => link && live ? (
    <>
      <button type="button" onClick={() => void copyLink()} className={full ? "vp-ghost flex-1" : "vp-ghost"}><Copy className="h-4 w-4" aria-hidden /> Copiar link</button>
      <button type="button" onClick={openLink} className={full ? "vp-ghost flex-1" : "vp-ghost"}><ExternalLink className="h-4 w-4" aria-hidden /> Abrir checkout</button>
    </>
  ) : null;

  return (
    <div className="vp-seller-shell vp-stage ckb">
      <header className="ckb-top">
        <div className="ckb-top-row">
          <button type="button" onClick={goBack} aria-label="Voltar" className="vp-orb shrink-0"><ArrowLeft className="h-[18px] w-[18px]" aria-hidden /></button>
          <div className="ckb-title">
            <h1>{product.name}</h1>
            <p>Personalizar checkout</p>
          </div>
          <SaveBadge view={autosave.view} onRetry={() => void autosave.retry()} />
          <div className="hidden items-center gap-2 lg:flex">{linkActions(false)}</div>
        </div>
        <div className="px-4 pb-3 lg:hidden">
          <div className="ckb-seg" role="group" aria-label="Mostrar">
            <button type="button" aria-pressed={mobileView === "edit"} onClick={() => setMobileView("edit")}><SlidersHorizontal aria-hidden /> Editar</button>
            <button type="button" aria-pressed={mobileView === "preview"} onClick={() => setMobileView("preview")}><Eye aria-hidden /> Prévia</button>
          </div>
        </div>
      </header>

      <div className="ckb-body">
        {/* ─── Ajustes ─── */}
        <aside className="ckb-edit" data-hidden={mobileView !== "edit"} aria-label="Ajustes do checkout">
          <div role="tablist" aria-label="Seções" className="ckb-tabs" onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button key={t.id} id={`ckb-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls="ckb-panel" tabIndex={tab === t.id ? 0 : -1} onClick={(e) => { setTab(t.id); e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }} className="ckb-tab">
                {t.label}
              </button>
            ))}
          </div>

          <div id="ckb-panel" role="tabpanel" aria-labelledby={`ckb-tab-${tab}`} className="ckb-scroll">
            {!live && (
              <Notice tone="warn" className="mt-4" title="Este produto ainda não está no ar">
                Você já pode deixar a página pronta. O link do checkout só abre para o comprador depois que o produto for aprovado e estiver ativo.
              </Notice>
            )}

            {tab === "look" && (
              <>
                <SectionHead title="Aparência">O fundo da página e a cor do botão de pagar, que também colore os destaques (preço, campos marcados, ofertas escolhidas).</SectionHead>
                <Group title="Tema" id="ckb-g-theme" description="O fundo e a cor dos blocos do formulário.">
                  <ThemePicker value={settings.theme} color={settings.buttonColor} onChange={(theme) => patch({ theme })} />
                </Group>
                <Group title="Cor do botão" id="ckb-g-color" description="O texto do botão fica branco ou escuro sozinho, o que for mais legível sobre a cor.">
                  <ColorPicker value={settings.buttonColor} error={colorError} onChange={(buttonColor) => patch({ buttonColor })} />
                </Group>
              </>
            )}

            {tab === "content" && (
              <>
                <SectionHead title="Conteúdo">O que aparece em volta do formulário: o produto, o banner, o cronômetro e a garantia.</SectionHead>
                <Group title="Produto" id="ckb-g-product" description="Nome, foto, preço e o nome de quem vende vêm do cadastro do produto.">
                  <div className="ckb-product">
                    <Thumb src={product.image_url} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-semibold text-foreground">{product.name}</p>
                      <p className="text-[13.5px] font-bold tabular-nums text-foreground">{formatCurrency(Number(product.price || 0))}</p>
                      <p className="truncate text-[13px] text-muted-foreground">{product.display_name ? `Vendido por ${product.display_name}` : "Sem o nome de quem vende"}</p>
                    </div>
                    <button type="button" className="vp-ghost shrink-0 !h-10 px-4 text-[13.5px]" onClick={() => void leave(`/vendas/produtos/${product.id}/editar`)}>Editar produto</button>
                  </div>
                </Group>
                <Group title="Banner" id="ckb-g-banner" description="Imagem no topo, na largura toda da página, com até 280 px de altura (o que passar é cortado em cima e embaixo). JPG, PNG ou WebP, até 5 MB.">
                  <div className="ckb-banners">
                    <BannerSlot kind="desktop" label="Computador" size="Larga e baixa, como 1600 × 300" image={settings.bannerDesktop} onFile={(f) => setBanner("desktop", f)} onClear={() => setBanner("desktop", null)} />
                    <BannerSlot kind="mobile" label="Celular" size="Como 800 × 400" image={settings.bannerMobile} onFile={(f) => setBanner("mobile", f)} onClear={() => setBanner("mobile", null)} />
                  </div>
                  <p className="ckb-fineprint">Sem a imagem do celular, o celular usa a do computador (e o contrário também).</p>
                </Group>
                <Group title="Cronômetro" id="ckb-g-timer"
                  description="Uma faixa no topo com a contagem. Cada comprador tem a sua, que não reinicia se ele recarregar a página. Ao chegar a zero, a faixa diz “O tempo da oferta acabou”: o preço e a compra continuam iguais."
                  aside={<Switch checked={settings.timerEnabled} onCheckedChange={(timerEnabled) => patch({ timerEnabled })} aria-label="Mostrar cronômetro" />}>
                  {settings.timerEnabled && <MinutesField value={settings.timerMinutes} error={timerError} onChange={(timerMinutes) => patch({ timerMinutes })} />}
                </Group>
                <Group title="Selo de garantia" id="ckb-g-guarantee"
                  description="No resumo do pedido: “Garantia de 7 dias. Se não for o que você esperava, peça o reembolso em até 7 dias depois da compra.” O prazo é fixo."
                  aside={<Switch checked={settings.guarantee} onCheckedChange={(guarantee) => patch({ guarantee })} aria-label="Mostrar selo de garantia" />} />
              </>
            )}

            {tab === "payment" && (
              <>
                <SectionHead title="Pagamento">As formas que o comprador pode escolher e os dados que ele preenche antes de pagar.</SectionHead>
                {!defaultCheckoutProcessor.available && (
                  <Notice tone="warn" className="mt-4" icon={<AlertCircle className="h-4 w-4" />} title="Os pagamentos ainda não estão ligados">
                    Sem adquirente, o comprador vê “Pagamentos indisponíveis agora” e nada é cobrado. As formas escolhidas aqui passam a valer quando os pagamentos entrarem no ar.
                  </Notice>
                )}
                {allowedFailed && (
                  <Notice tone="warn" className="mt-4" title="Não conferimos as formas liberadas na sua conta">
                    O checkout só mostra as formas que a sua conta pode usar. <button type="button" onClick={() => void retryAllowed()} className="font-semibold text-primary underline underline-offset-2">Conferir de novo</button>
                  </Notice>
                )}
                <Group title="Formas de pagamento" id="ckb-g-methods" description="Ligue pelo menos uma.">
                  <GroupBox>
                    <ToggleRow icon={<QrCode className="h-[18px] w-[18px]" />} title="Pix" description={methodDesc(allowed?.pix, "Código e QR Code para pagar no app do banco.")} tone={allowed?.pix === false ? "muted" : "accent"}>
                      <Switch checked={settings.pix} disabled={allowed?.pix === false} onCheckedChange={(pix) => patch({ pix })} aria-label="Aceitar Pix" />
                    </ToggleRow>
                    <ToggleRow icon={<CreditCard className="h-[18px] w-[18px]" />} title="Cartão de crédito" description={methodDesc(allowed?.card, "À vista ou em até 12 parcelas.")} tone={allowed?.card === false ? "muted" : "accent"}>
                      <Switch checked={settings.card} disabled={allowed?.card === false} onCheckedChange={(card) => patch({ card })} aria-label="Aceitar cartão de crédito" />
                    </ToggleRow>
                    <ToggleRow icon={<FileText className="h-[18px] w-[18px]" />} title="Boleto" description={methodDesc(allowed?.boleto, "Código de barras para pagar até o vencimento.")} tone={allowed?.boleto === false ? "muted" : "accent"}>
                      <Switch checked={settings.boleto} disabled={allowed?.boleto === false} onCheckedChange={(boleto) => patch({ boleto })} aria-label="Aceitar boleto" />
                    </ToggleRow>
                  </GroupBox>
                  {noMethod && <p className="ckb-error" role="alert">Nenhuma forma ligada: ninguém consegue pagar neste checkout.</p>}
                </Group>
                <Group title="Dados do comprador" id="ckb-g-fields" description="Sempre pedidos: e-mail, nome completo, CPF ou CNPJ e WhatsApp.">
                  <GroupBox>
                    <ToggleRow icon={<Mail className="h-[18px] w-[18px]" />} title="Confirmar o e-mail" description="Digitado duas vezes, para o acesso não ir para um e-mail errado.">
                      <Switch checked={settings.emailConfirm} onCheckedChange={(emailConfirm) => patch({ emailConfirm })} aria-label="Pedir o e-mail duas vezes" />
                    </ToggleRow>
                    <ToggleRow icon={<MapPin className="h-[18px] w-[18px]" />} title="Endereço de entrega" description="CEP, rua, número, bairro, cidade e UF. Ligue só se você envia algo.">
                      <Switch checked={settings.address} onCheckedChange={(address) => patch({ address })} aria-label="Pedir endereço de entrega" />
                    </ToggleRow>
                  </GroupBox>
                </Group>
              </>
            )}

            {tab === "bumps" && (
              <BumpsPanel productId={product.id} bumps={bumps} products={bumpProducts} status={bumpsStatus} onRetry={reloadBumps} onChange={setBumps}
                onCreateProduct={() => void leave("/vendas/produtos/novo/editar")} />
            )}

            {link && live && (
              <div className="ckb-link">
                <p className="text-[14px] font-semibold text-foreground">Link do checkout</p>
                <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{link.replace(/^https?:\/\//, "")}</p>
                <div className="mt-3 flex gap-2">{linkActions(true)}</div>
              </div>
            )}
          </div>
        </aside>

        {/* ─── Prévia ─── */}
        <main className="ckb-view !pb-0" data-hidden={mobileView !== "preview"} aria-label="Prévia do checkout">
          <div className="ckb-view-bar">
            <div className="min-w-0 max-sm:hidden">
              <strong>Como o comprador vê</strong>
              <span>{liveBumps > 0 ? `Com o que você mudou aqui e ${liveBumps === 1 ? "1 order bump" : `${liveBumps} order bumps`}.` : "Com o que você mudou aqui, antes mesmo de salvar."}</span>
            </div>
            <div className="ckb-seg shrink-0 max-sm:flex-1" role="group" aria-label="Tamanho da prévia">
              <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}><Monitor aria-hidden />Computador</button>
              <button type="button" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Smartphone aria-hidden />Celular</button>
            </div>
          </div>
          <div className="ckb-stage">
            {preview && <CheckoutLivePreview device={device} payload={preview} focus={tab === "bumps" && liveBumps === 0 ? "ck-h-pay" : FOCUS[tab]} host={(link || "seu-checkout").replace(/^https?:\/\//, "")} />}
          </div>
        </main>
      </div>
      {dialog}
    </div>
  );
}
