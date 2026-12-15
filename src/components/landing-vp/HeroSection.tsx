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
            <p className="lp-eyebrow">Vemprapay / Pagamentos digitais</p>
            <h1 className="lp-h1">Gateway de pagamentos para <span>produtos digitais</span></h1>
            <p className="lp-lead">
              Checkout, entrega do conteúdo e gestão das vendas. Receba com Pix, cartão e boleto,
              acompanhe o saldo e divida a venda com seus parceiros.
            </p>
            <div className="lp-actions">
              <button type="button" onClick={onSignup} className="lp-btn lp-btn-lg">Abrir conta</button>
              <button type="button" onClick={onLogin} className="lp-btn lp-btn-ghost lp-btn-lg">Entrar</button>
            </div>
            <p className="lp-hero-note">Sem mensalidade. Cobrança por venda aprovada e por saque.</p>
          </div>
          <div className="lp-hero-object">
            <LogoStage />
            <span className="lp-object-note" aria-hidden="true">A marca da sua operação</span>
          </div>
        </div>
        <dl className="lp-facts" aria-label="Condições da conta">
          {HERO_FACTS.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
        <a href="#checkout" className="lp-explore">Conheça os recursos <span aria-hidden="true">↓</span></a>
      </div>
    </section>
  );
}
