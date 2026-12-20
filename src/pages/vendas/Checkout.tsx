/**
 * Checkouts: a página de pagamento de cada produto. Personalizar abre o construtor de checkout (a única tela que grava
 * aparência, formas de pagamento e order bumps, com a página de verdade ao lado). Produto que ainda não está no ar
 * também aparece: dá para deixar a página pronta antes da aprovação, mas o link só abre depois.
 * Cupons ficam em Marketing > Cupons; aqui só aparece o resumo.
 */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Check, Copy, ExternalLink, Info, Layers, Package, Palette, Plus, Ticket, Timer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useCoupons, useProducts } from "@/hooks/useQueryData";
import { Seo } from "@/components/Seo";
import { Money } from "@/components/home/Money";
import { PageHead } from "@/components/seller-ui/PageHead";
import { CardZoomControl, useCardZoom } from "@/components/seller-ui/CardZoom";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { Notice } from "@/components/seller-ui/studio";
import { StatusPill } from "@/components/seller-ui/tx";
import { couponState } from "@/components/marketing/couponMeta";
import { STAGE_META, checkoutMethods, getCheckoutLink, productStage, type AllowedMethods } from "@/components/products/productPresentation";
import { copyText } from "@/features/public-checkout/copyText";
import { defaultCheckoutProcessor } from "@/features/public-checkout/processor";
import { CheckoutShot } from "@/features/checkout-builder/CheckoutShot";
import { liveBumpCounts, themeName } from "@/features/checkout-builder/builderModel";
import type { Tables } from "@/integrations/supabase/types";
import "@/features/checkout-builder/checkoutList.css";

type Product = Tables<"products">;

const WAIT_TEXT: Record<ReturnType<typeof productStage>, string> = {
  draft: "Rascunho: envie o produto para análise. O link abre depois da aprovação.",
  review: "O link abre quando a análise aprovar o produto.",
  paused: "Produto pausado: o link volta a abrir quando você reativar.",
  held: "A equipe desativou este produto, e o link fica fechado.",
  live: "",
};

export default function Checkout() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: products = [], isLoading, isError, refetch } = useProducts();
  const { data: coupons = [] } = useCoupons();
  const zoom = useCardZoom("checkouts");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { data: allowed = null } = useQuery({
    queryKey: ["my-payment-methods", user?.id],
    enabled: !!user?.id,
    staleTime: 60_000,
    queryFn: async (): Promise<AllowedMethods> => {
      const { data, error } = await supabase.from("profiles").select("pix_enabled, boleto_enabled, credit_card_enabled").eq("user_id", user!.id).maybeSingle();
      if (error) throw error;
      return { pix: !!data?.pix_enabled, boleto: !!data?.boleto_enabled, card: !!data?.credit_card_enabled };
    },
  });

  const visible = useMemo(() => products.filter((p) => !p.deleted_at), [products]);
  const ids = visible.map((p) => p.id);
  const { data: bumpCounts = null } = useQuery({
    queryKey: ["checkout-bump-counts", user?.id, ids.join(",")],
    enabled: !!user?.id && ids.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("order_bumps").select("product_id, bump_product_id, is_active").in("product_id", ids);
      if (error) throw error;
      return liveBumpCounts(data ?? [], visible);
    },
  });

  const live = visible.filter((p) => p.status === "active");
  const waiting = visible.filter((p) => p.status !== "active");
  const usableCoupons = useMemo(() => coupons.filter((c) => couponState(c) === "active"), [coupons]);
  const couponsFor = (productId: string) => usableCoupons.filter((c) => c.product_id === productId || c.product_id === null).length;

  const openBuilder = (p: Product) => navigate(`/vendas/produtos/${p.id}/checkout-builder`, { state: { product: p } });
  const copyLink = async (p: Product, link: string) => {
    if (await copyText(link)) {
      toast.success("Link do checkout copiado.");
      setCopiedId(p.id);
      window.setTimeout(() => setCopiedId((id) => (id === p.id ? null : id)), 2000);
    } else {
      toast.error("Não foi possível copiar. Abra o checkout e copie o endereço do navegador.");
    }
  };

  const card = (p: Product) => {
    const methods = checkoutMethods(p, allowed);
    const couponCount = couponsFor(p.id);
    const isLive = p.status === "active";
    const link = isLive && p.checkout_url ? getCheckoutLink(p.checkout_url) : "";
    const stage = STAGE_META[productStage(p)];
    const bumps = bumpCounts?.get(p.id) ?? 0;
    return (
      <article key={p.id} className="vp-sheet ckl-card">
        <CheckoutShot product={p} />
        <div className="flex flex-1 flex-col p-5">
          <div className="flex items-start justify-between gap-3">
            <h3 title={p.name} className="min-w-0 truncate font-heading text-[18px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">{p.name}</h3>
            {!isLive && <StatusPill label={stage.label} tone={stage.tone} className="shrink-0" />}
          </div>
          <Money value={Number(p.price)} className="mt-1.5 block text-[22px] font-extrabold leading-none tracking-[-0.04em] text-foreground" centsClassName="opacity-65" />

          <ul className="ckl-facts" aria-label="Como está este checkout">
            {methods.length > 0
              ? <li className="ckl-fact">{methods.join(", ")}</li>
              : <li className="ckl-fact" data-tone="warn"><AlertCircle aria-hidden />Sem forma de pagamento</li>}
            <li className="ckl-fact"><Palette aria-hidden />Tema {themeName((p as { checkout_theme?: string | null }).checkout_theme).toLowerCase()}</li>
            {bumps > 0 && <li className="ckl-fact"><Layers aria-hidden />{bumps === 1 ? "1 order bump" : `${bumps} order bumps`}</li>}
            {p.checkout_timer_enabled && <li className="ckl-fact"><Timer aria-hidden />Cronômetro</li>}
            {couponCount > 0 && <li className="ckl-fact"><Ticket aria-hidden />{couponCount === 1 ? "1 cupom vale" : `${couponCount} cupons valem`}</li>}
          </ul>

          {link ? (
            <button type="button" onClick={() => void copyLink(p, link)} aria-label={`Copiar link do checkout de ${p.name}`} className="ckl-link" data-done={copiedId === p.id}>
              {copiedId === p.id ? <Check aria-hidden strokeWidth={2.6} /> : <Copy aria-hidden />}
              <span>{copiedId === p.id ? "Link copiado" : link.replace(/^https?:\/\//, "")}</span>
            </button>
          ) : (
            <p className="ckl-wait">{WAIT_TEXT[productStage(p)]}</p>
          )}

          <div className="mt-auto flex items-center gap-2 pt-5">
            <button type="button" className="vp-cta h-10 px-4 text-[13.5px]" onClick={() => openBuilder(p)}>
              <Palette className="h-4 w-4" strokeWidth={2.3} aria-hidden />
              Personalizar
            </button>
            {link && (
              <button type="button" onClick={() => window.open(link, "_blank", "noopener,noreferrer")} className="vp-ghost ml-auto h-10 px-4 text-[13.5px]" aria-label={`Abrir o checkout de ${p.name} em outra aba`}>
                <ExternalLink className="h-4 w-4" aria-hidden /> Abrir
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="vp-fade space-y-6 pb-6 md:space-y-8">
      <Seo title="Checkouts | Vemprapay" description="A página de pagamento de cada produto." path="/vendas/checkout" noindex />

      <SectionTabs section="products" />
      <PageHead title="Checkouts" subtitle="A página onde o comprador paga, uma por produto. No construtor você escolhe tema, cor, banner, cronômetro, formas de pagamento e order bumps."
        actions={<CardZoomControl zoom={zoom} what="checkouts" />} />

      {!defaultCheckoutProcessor.available && (
        <Notice tone="warn" icon={<Info className="h-4 w-4" />} title="Os pagamentos ainda não estão ligados">
          A plataforma ainda não tem adquirente conectada. Os links já abrem e mostram o pedido, mas o comprador vê o aviso “Pagamentos indisponíveis agora” e nada é cobrado.
        </Notice>
      )}

      {isError ? (
        <section className="vp-sheet">
          <EmptyPanel icon={<AlertCircle className="h-7 w-7" strokeWidth={1.8} />} title="Não foi possível carregar seus produtos" text="Confira sua conexão e tente de novo."
            action={<button type="button" className="vp-ghost" onClick={() => void refetch()}>Tentar de novo</button>} />
        </section>
      ) : isLoading ? (
        <section aria-label="Carregando checkouts" {...zoom.grid}>
          {[0, 1, 2].map((i) => <div key={i} className="vp-sheet h-[420px] animate-pulse bg-muted/40 motion-reduce:animate-none" />)}
        </section>
      ) : visible.length === 0 ? (
        <section className="vp-sheet" aria-label="Checkouts">
          <EmptyPanel icon={<Package className="h-7 w-7" />} title="Nenhum produto ainda" text="O checkout nasce junto com o produto. Crie um produto para personalizar a página de pagamento dele."
            action={<button type="button" className="vp-cta" onClick={() => navigate("/vendas/produtos/novo/editar")}><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} aria-hidden />Criar produto</button>} />
        </section>
      ) : (
        <>
          {live.length > 0 && <section aria-label="Checkouts no ar" {...zoom.grid}>{live.map(card)}</section>}
          {waiting.length > 0 && (
            <section aria-labelledby="ckl-waiting" className="space-y-4">
              <div>
                <h2 id="ckl-waiting" className="ckl-group-title">Ainda não estão no ar</h2>
                <p className="ckl-group-sub">Você já pode deixar a página pronta. O link abre quando o produto for aprovado e ativado.</p>
              </div>
              <div {...zoom.grid}>{waiting.map(card)}</div>
            </section>
          )}
        </>
      )}

      {/* Cupons: só o resumo; criar e editar fica em Marketing > Cupons, com as regras completas. */}
      <section className="vp-sheet flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7" aria-label="Cupons de desconto">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><Ticket className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0">
            <h2 className="font-heading text-[19px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">Cupons de desconto</h2>
            <p className="mt-0.5 text-[14px] text-muted-foreground">
              {usableCoupons.length === 0
                ? "Nenhum cupom valendo agora. Crie e acompanhe seus cupons em Marketing."
                : `${usableCoupons.length} ${usableCoupons.length === 1 ? "cupom valendo" : "cupons valendo"} agora. O comprador digita o código no checkout ou abre o link com o cupom, que já aplica o desconto.`}
            </p>
          </div>
        </div>
        <div className="shrink-0"><Link to="/vendas/cupons" className="vp-ghost">{coupons.length === 0 ? "Criar cupom" : "Ver cupons"}</Link></div>
      </section>
    </div>
  );
}
