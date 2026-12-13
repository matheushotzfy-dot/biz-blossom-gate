import { Check, GraduationCap, QrCode } from "lucide-react";
import { HERO_FACTS, SALE } from "./landingData";

export const brl = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** O que uma venda aprovada dispara, na ordem em que o produto faz. Nenhuma linha promete prazo. */
export const AFTER_SALE = [
  { what: "Acesso ao curso", result: "Liberado para o e-mail da compra" },
  { what: "Webhook", result: "payment.approved entregue, 200" },
  { what: "UTMify", result: "Venda enviada" },
  { what: "Pixel da Meta", result: "Compra registrada" },
] as const;

/**
 * O registro de uma venda, como o painel guarda: quanto entrou, o que saiu e o que ela disparou.
 * É o mesmo exemplo do resto da página (`SALE`). Desenhado aqui, sem imagem para baixar.
 */
function SaleRecord() {
  return (
    <figure className="lp-record lp-sh m-0" aria-label="Exemplo do registro de uma venda aprovada por Pix">
      <figcaption className="lp-record-top">
        <span className="lp-record-state"><i aria-hidden="true" />Venda aprovada</span>
        <span className="lp-tag">Exemplo</span>
      </figcaption>
      <div className="lp-record-head">
        <p>{SALE.product}</p>
        <p>{SALE.buyer}, Pix</p>
      </div>
      <dl className="lp-money">
        <div style={{ ["--i" as string]: 0 }}><dt>Valor pago</dt><dd>R$ {brl(SALE.price)}</dd></div>
        <div style={{ ["--i" as string]: 1 }}><dt>Taxa da venda</dt><dd data-tone="out">− R$ {brl(SALE.fee)}</dd></div>
        <div style={{ ["--i" as string]: 2 }}><dt>Coprodutor, {SALE.partnerPct}% do líquido</dt><dd data-tone="out">− R$ {brl(SALE.partner)}</dd></div>
        <div className="lp-money-total" style={{ ["--i" as string]: 3 }}><dt>No seu saldo</dt><dd>R$ {brl(SALE.seller)}</dd></div>
      </dl>
      <p className="lp-record-sub">O que esta venda disparou</p>
      <ul className="lp-after">
        {AFTER_SALE.map((a, i) => (
          <li key={a.what} style={{ ["--i" as string]: i + 4 }}>
            <span className="lp-ok" aria-hidden="true"><Check /></span>
            <b>{a.what}</b>
            <span>{a.result}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/**
 * Topo: o que é e, ao lado, o registro da venda em perspectiva, com três cartões flutuando em distâncias diferentes
 * (o Pix gerado, o curso liberado e o webhook entregue). Eles repetem o que o registro já diz, então ficam fora do
 * leitor de tela.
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
          <div className="lp-scene" data-depth>
            <div className="lp-tilt"><SaleRecord /></div>
            <div className="lp-float lp-float-pix lp-sh" aria-hidden="true">
              <span className="lp-float-icon"><QrCode /></span>
              <span><b>Pix gerado</b><small>R$ {brl(SALE.price)}, {SALE.product}</small></span>
            </div>
            <div className="lp-float lp-float-course lp-sh" data-dark aria-hidden="true">
              <span className="lp-float-icon"><GraduationCap /></span>
              <span><b>Curso liberado</b><small>Para o e-mail da compra</small></span>
            </div>
            <div className="lp-float lp-float-hook lp-sh" data-code aria-hidden="true">
              <code>payment.approved</code><em>200</em>
            </div>
          </div>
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
