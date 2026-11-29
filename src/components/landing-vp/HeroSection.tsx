import { Lock } from "lucide-react";
import { RouteBoard } from "./RouteBoard";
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

/**
 * Topo: o palco escuro com o que a plataforma é e, embaixo, a rota de uma venda (`RouteBoard`), que mostra o
 * sistema trabalhando em vez de prometer. As telas reais do painel vêm logo depois, em "O painel por dentro".
 */
export function HeroSection({ onSignup }: { onSignup: () => void }) {
  return (
    <section className="lp-hero lp-dark lp-fx">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-hero-top">
          <h1 className="lp-display">
            <Tight>Do Pix ao saque, cada centavo registrado.</Tight>
          </h1>
          <div>
            <p className="lp-lead">
              Checkout com Pix, cartão e boleto, área de membros, divisão com coprodutor e afiliado e saque por Pix
              num painel só. Cada venda vira um lançamento no seu extrato, e lançamento feito não se apaga.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-7 gap-y-4">
              <button type="button" onClick={onSignup} className="lp-btn lp-btn-light">Abrir minha conta</button>
              <a href="#painel" className="lp-link lp-link-light text-[16px]">Ver o painel por dentro</a>
            </div>
          </div>
        </div>

        <RouteBoard />

        <ul className="lp-facts" aria-label="Condições">
          {FACTS.map((f) => (
            <li key={f}><span aria-hidden className="lp-tick" />{f}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
