import { HERO_FACTS } from "./landingData";
import { LogoStage } from "./LogoStage";

export const brl = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Topo: o que é e, ao lado, a logo. Ela é a peça da página: em 3D, debaixo de um facho de luz, e responde ao mouse
 * (LogoStage.tsx e logoScene.ts). Nenhum número e nenhuma promessa aqui; as peças do painel ficam nos capítulos.
 */
export function HeroSection({ onSignup, onLogin }: { onSignup: () => void; onLogin: () => void }) {
  return (
    <section className="lp-hero">
      <div className="lp-wrap">
        <div className="lp-hero-grid">
          <div className="lp-hero-copy">
            <h1 className="lp-h1">Gateway de pagamentos para produtos digitais</h1>
            <p className="lp-lead">
              Checkout com Pix, cartão e boleto, área de membros liberada pelo pagamento, divisão com coprodutor e
              afiliado e saque por Pix. A cobrança é por venda aprovada e por saque, sem mensalidade.
            </p>
            <div className="lp-actions">
              <button type="button" onClick={onSignup} className="lp-btn lp-btn-lg">Abrir conta</button>
              <button type="button" onClick={onLogin} className="lp-btn lp-btn-ghost lp-btn-lg">Entrar</button>
            </div>
          </div>
          <LogoStage />
        </div>
        <dl className="lp-facts" aria-label="Condições da conta">
          {HERO_FACTS.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </div>
    </section>
  );
}
