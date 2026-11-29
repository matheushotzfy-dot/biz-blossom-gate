import { Bell, Lock, QrCode } from "lucide-react";
import painelInicio from "@/assets/landing/painel-inicio.webp";
import checkoutPix from "@/assets/landing/checkout-pix.webp";
import { Tight } from "./Tight";

const FACTS = ["Sem mensalidade", "Conta com CPF ou CNPJ", "Saque por Pix com a sua senha"] as const;

/** O React 18 não conhece `fetchPriority`; o atributo em minúsculas passa direto para o HTML. */
const HIGH_PRIORITY = { fetchpriority: "high" } as Record<string, string>;

/** Janela do painel: barra com o nome da tela (sem endereço inventado) e a captura real. */
export function PanelWindow({ src, alt, eager = false, label = "Painel do vendedor" }: { src: string; alt: string; eager?: boolean; label?: string }) {
  return (
    <div className="lp-window">
      <div className="lp-window-bar" aria-hidden="true">
        <i /><i /><i />
        <span><Lock />{label}</span>
      </div>
      <img src={src} width={1440} height={900} alt={alt} decoding="async" {...(eager ? HIGH_PRIORITY : { loading: "lazy" as const })} />
    </div>
  );
}

/** Os dois avisos que o painel mostra de verdade numa venda por Pix: a cobrança gerada e a venda aprovada. */
function Notices() {
  return (
    <div className="lp-notices">
      <div className="lp-notice">
        <span className="lp-notice-icon" data-tone="wait" aria-hidden="true"><QrCode /></span>
        <span className="min-w-0">
          <b>Pix gerado</b>
          <small>R$ 297,00, aguardando o pagamento.</small>
        </span>
      </div>
      <div className="lp-notice">
        <span className="lp-notice-icon" aria-hidden="true"><Bell /></span>
        <span className="min-w-0">
          <b>Venda aprovada</b>
          <small>Você recebe R$ 278,42.</small>
        </span>
      </div>
    </div>
  );
}

/**
 * Topo: o verde da marca com o que é e para quem, e as duas pontas de uma venda — o cliente pagando o Pix no
 * celular (ao lado do texto no computador), o painel do vendedor logo abaixo e os avisos que o painel mostra
 * ("Pix gerado" e "Venda aprovada", os mesmos títulos do aviso real). As telas são capturas reais com dados de
 * exemplo, e a legenda avisa. Os avisos entram uma vez, na carga da página; com movimento reduzido já estão lá.
 */
export function HeroSection({ onSignup }: { onSignup: () => void }) {
  return (
    <section className="lp-hero lp-on-green" style={{ ["--lp-tail" as string]: "clamp(7rem, 22vw, 17rem)" }}>
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-hero-grid">
          <div className="lp-hero-copy">
            <h1 className="lp-display">
              <Tight>Checkout, área de membros e saque num painel só.</Tight>
            </h1>
            <p className="lp-lead">
              Pix, cartão e boleto no mesmo checkout, o curso liberado quando o pagamento confirma e cada venda
              no seu extrato. Para quem vende curso, mentoria e produto digital.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4">
              <button type="button" onClick={onSignup} className="lp-btn lp-btn-light">Abrir minha conta</button>
              <a href="#painel" className="lp-link lp-link-light text-[16px]">Ver o painel por dentro</a>
            </div>
            <ul className="lp-facts" aria-label="Condições">
              {FACTS.map((f) => (
                <li key={f}><span aria-hidden className="lp-tick" />{f}</li>
              ))}
            </ul>
          </div>

          <figure className="lp-device m-0" aria-label="O cliente paga o Pix no celular e o painel avisa a venda">
            <span className="lp-rings" aria-hidden="true" />
            <div className="lp-phone">
              <img src={checkoutPix} width={780} height={1542} alt="Checkout no celular com o QR Code do Pix aguardando o pagamento" decoding="async" {...HIGH_PRIORITY} />
            </div>
            <Notices />
          </figure>
        </div>

        <figure className="lp-scene m-0" aria-label="O painel do vendedor">
          <div className="lp-stage">
            <PanelWindow eager src={painelInicio} alt="Painel do vendedor: saldo disponível, vendas de hoje e faturamento aprovado" />
          </div>
          <figcaption className="lp-caption">Telas reais do checkout e do painel. Nomes e valores são exemplos.</figcaption>
        </figure>
      </div>
    </section>
  );
}
