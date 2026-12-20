import { inkOn, SURFACES } from "@/features/public-checkout/theme";
import { formatBRL } from "@/features/public-checkout/pricing";
import { THEME_COLORS, buttonLook, normalizeTheme, type Product } from "./builderModel";

/**
 * Miniatura da página de pagamento de um produto, desenhada com o tema, a cor do botão, o banner e o cronômetro
 * que estão gravados. Não é captura: são as mesmas cores de `checkout.css`, para a lista mostrar como cada checkout está.
 */
export function CheckoutShot({ product }: { product: Product }) {
  const theme = normalizeTheme((product as { checkout_theme?: unknown }).checkout_theme);
  const c = THEME_COLORS[theme];
  const look = buttonLook(product.checkout_button_color || "");
  const banner = product.checkout_banner_desktop_url || product.checkout_banner_mobile_url;
  const timer = !!product.checkout_timer_enabled;
  const top = banner && timer ? "both" : banner || timer ? "one" : "none";
  const minutes = product.checkout_timer_minutes && product.checkout_timer_minutes >= 1 && product.checkout_timer_minutes <= 60 ? product.checkout_timer_minutes : 15;
  return (
    <div className="ckl-shot" data-top={top} style={{ background: c.page }} aria-hidden>
      {timer && (
        <div className="ckl-shot-timer" style={{ background: c.card, color: c.text, borderBottom: `1px solid ${c.line}` }}>
          <span>Finalize em</span><span style={{ color: inkOn(look.background, SURFACES[theme]) }}>{String(minutes).padStart(2, "0")}:00</span>
        </div>
      )}
      {banner && <img src={banner} alt="" loading="lazy" decoding="async" className="ckl-shot-banner" />}
      <div className="ckl-shot-body">
        <div className="ckl-shot-card" style={{ background: c.card, border: `1px solid ${c.line}`, borderBottom: 0 }}>
          <span className="ckl-shot-prod">
            <span className="ckl-shot-thumb" style={{ background: c.line }}>{product.image_url && <img src={product.image_url} alt="" loading="lazy" decoding="async" />}</span>
            <span className="ckl-shot-name" style={{ color: c.text }}>{product.name}</span>
          </span>
          <i style={{ background: "transparent", border: `1px solid ${c.line}`, width: "100%", height: 18 }} />
          <i style={{ background: "transparent", border: `1px solid ${c.line}`, width: "100%", height: 18 }} />
        </div>
        <div className="ckl-shot-side" style={{ background: c.card, border: `1px solid ${c.line}`, borderBottom: 0 }}>
          <span className="ckl-shot-price" style={{ color: c.text }}>{formatBRL(Number(product.price || 0))}</span>
          <span className="ckl-shot-btn" style={look}>Pagar</span>
        </div>
      </div>
    </div>
  );
}
