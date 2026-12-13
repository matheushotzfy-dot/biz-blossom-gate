import { useState } from "react";
import { Award, Check, FileDown, Lock, Play } from "lucide-react";
import { SALE } from "./landingData";
import { brl } from "./HeroSection";

/*
 * Peças do painel desenhadas para a página (não são capturas). Todas usam o exemplo `SALE` e levam a etiqueta
 * "Exemplo". As que têm controle (forma de pagamento, oferta) respondem ao clique; nenhuma lê dado de verdade.
 */

const METHODS = [
  { id: "pix", label: "Pix", action: "Pagar com Pix", note: "QR Code e código copia e cola na tela seguinte." },
  { id: "card", label: "Cartão", action: "Pagar com cartão", note: "Crédito, em até 12x." },
  { id: "boleto", label: "Boleto", action: "Gerar boleto", note: "O boleto abre na tela seguinte." },
] as const;

/** A página de pagamento de um produto: resumo com oferta adicional, forma de pagamento e total. */
export function CheckoutPiece() {
  const [method, setMethod] = useState(0);
  const [bump, setBump] = useState(true);
  const total = SALE.price + (bump ? SALE.bump.price : 0);
  return (
    <figure className="lp-piece-card lp-ck lp-sh m-0" aria-label="Exemplo da página de pagamento de um produto">
      <figcaption className="lp-piece-bar"><span>Página de pagamento, /pay/metodo-escala-10x</span><span className="lp-tag">Exemplo</span></figcaption>
      <div className="lp-ck-grid">
        <div className="lp-ck-form">
          <div role="radiogroup" aria-label="Forma de pagamento" className="lp-seg">
            {METHODS.map((m, i) => (
              <button key={m.id} type="button" role="radio" aria-checked={i === method} onClick={() => setMethod(i)}>{m.label}</button>
            ))}
          </div>
          <p className="lp-ck-note" aria-live="polite">{METHODS[method].note}</p>
          <div className="lp-ck-fields" aria-hidden="true">
            <span><small>Nome completo</small>Mariana Costa</span>
            <span><small>E-mail</small>mariana@exemplo.com</span>
            <span><small>CPF</small>•••.•••.•••-42</span>
          </div>
          <span className="lp-ck-pay" aria-hidden="true">{METHODS[method].action}</span>
        </div>
        <div className="lp-ck-sum">
          <p className="lp-ck-title">Resumo do pedido</p>
          <div className="lp-ck-item">
            <span className="lp-thumb" aria-hidden="true" />
            <span><b>{SALE.product}</b><small>R$ {brl(SALE.price)}</small></span>
          </div>
          <button type="button" role="checkbox" aria-checked={bump} className="lp-ck-bump" onClick={() => setBump((v) => !v)}>
            <i aria-hidden="true">{bump && <Check />}</i>
            <span><b>{SALE.bump.name}</b><small>Oferta adicional, + R$ {brl(SALE.bump.price)}</small></span>
          </button>
          <p className="lp-ck-total" aria-live="polite"><span>Total</span><b>R$ {brl(total)}</b></p>
          <p className="lp-ck-guarantee">Garantia de 7 dias</p>
        </div>
      </div>
    </figure>
  );
}

type Lesson = { t: string; done?: boolean; now?: boolean };
const MODULES: { name: string; lessons: Lesson[] }[] = [
  { name: "Comece por aqui", lessons: [{ t: "Boas-vindas", done: true }, { t: "Como usar a área", done: true }] },
  { name: "Oferta", lessons: [{ t: "Promessa e público", done: true }, { t: "Preço e garantia", now: true }, { t: "Quiz do módulo" }] },
  { name: "Tráfego", lessons: [{ t: "Estrutura de campanha" }, { t: "Criativos" }] },
];

/** A área do aluno (sempre escura no produto): aula aberta, módulos com o que já foi visto e o certificado. */
export function MembersPiece() {
  const all = MODULES.flatMap((m) => m.lessons);
  const done = all.filter((l) => l.done).length;
  return (
    <figure className="lp-piece-card lp-mb lp-sh m-0" aria-label="Exemplo da área do aluno, com a aula aberta e os módulos do curso">
      <figcaption className="lp-piece-bar" data-dark><span>{SALE.product}</span><span className="lp-tag" data-dark>Exemplo</span></figcaption>
      <div className="lp-mb-grid">
        <div className="lp-mb-main">
          <div className="lp-mb-player" aria-hidden="true"><span><Play /></span></div>
          <p className="lp-mb-lesson">Preço e garantia</p>
          <p className="lp-mb-meta">Módulo 2, aula 2</p>
          <ul className="lp-mb-files">
            <li><FileDown aria-hidden="true" />planilha-de-precos.xlsx</li>
            <li><FileDown aria-hidden="true" />roteiro-da-oferta.pdf</li>
          </ul>
          <div className="lp-mb-talk">
            <span aria-hidden="true">RS</span>
            <p><b>Rafael S.</b>A planilha já calcula a margem com a taxa do cartão?</p>
          </div>
        </div>
        <div className="lp-mb-side">
          <p className="lp-mb-progress"><span>{done} de {all.length} aulas</span><i aria-hidden="true"><b style={{ width: `${(done / all.length) * 100}%` }} /></i></p>
          <ol>
            {MODULES.map((m) => (
              <li key={m.name}>
                <p>{m.name}</p>
                <ul>
                  {m.lessons.map((l) => (
                    <li key={l.t} data-now={l.now ? "" : undefined} data-done={l.done ? "" : undefined}>
                      <i aria-hidden="true">{l.done ? <Check /> : null}</i>{l.t}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          <p className="lp-mb-cert"><Award aria-hidden="true" />Certificado ao concluir</p>
        </div>
      </div>
    </figure>
  );
}

/** Uma venda dividida: o líquido, a parte de cada conta e o lançamento que cada uma recebe. */
export function SplitPiece() {
  const sellerPct = 100 - SALE.partnerPct;
  return (
    <figure className="lp-piece-card lp-sp lp-sh m-0" aria-label="Exemplo de uma venda dividida entre produtor e coprodutor">
      <figcaption className="lp-piece-bar"><span>Venda aprovada, {SALE.product}</span><span className="lp-tag">Exemplo</span></figcaption>
      <div className="lp-sp-body">
        <dl className="lp-sp-top">
          <div><dt>Valor pago</dt><dd>R$ {brl(SALE.price)}</dd></div>
          <div><dt>Taxa da venda</dt><dd>− R$ {brl(SALE.fee)}</dd></div>
          <div><dt>Valor líquido</dt><dd>R$ {brl(SALE.net)}</dd></div>
        </dl>
        <div className="lp-sp-bar" aria-hidden="true"><i style={{ width: `${sellerPct}%` }} /><i /></div>
        <ul className="lp-sp-accounts">
          <li>
            <p><b>Produtor</b><span>{sellerPct}% do líquido</span></p>
            <p className="lp-sp-entry"><span>Lançamento no saldo</span><b>+ R$ {brl(SALE.seller)}</b></p>
          </li>
          <li>
            <p><b>Coprodutor</b><span>{SALE.partnerPct}% do líquido</span></p>
            <p className="lp-sp-entry"><span>Lançamento no saldo</span><b>+ R$ {brl(SALE.partner)}</b></p>
          </li>
        </ul>
      </div>
    </figure>
  );
}

const ENTRIES = [
  { what: "Venda aprovada", note: `${SALE.product}, Pix`, value: `+ R$ ${brl(SALE.price)}`, tone: "in" },
  { what: "Taxa da venda", note: "Descontada na aprovação", value: `− R$ ${brl(SALE.fee)}`, tone: "out" },
  { what: "Parte do coprodutor", note: `${SALE.partnerPct}% do valor líquido`, value: `− R$ ${brl(SALE.partner)}`, tone: "out" },
  { what: "Saque por Pix", note: "Chave terminada em 4417", value: "− R$ 5.000,00", tone: "out" },
] as const;

/** Saldo e saques como o painel mostra: disponível, o que ainda vai liberar (com o dia) e o extrato. */
export function PayoutPiece() {
  return (
    <figure className="lp-piece-card lp-po lp-sh m-0" aria-label="Exemplo da tela de saldo e saques, com o extrato">
      <figcaption className="lp-piece-bar"><span>Financeiro, Saldo e saques</span><span className="lp-tag">Exemplo</span></figcaption>
      <div className="lp-po-top">
        <div>
          <p className="lp-po-label">Disponível para saque</p>
          <p className="lp-po-money">R$ <b>7.954</b>,21</p>
          <span className="lp-po-cta" aria-hidden="true">Solicitar saque</span>
        </div>
        <div className="lp-po-hold">
          <p className="lp-po-label">A liberar</p>
          <p className="lp-po-held">R$ 1.840,00</p>
          <ul>
            <li><span>R$ 920,00</span>em 18/12</li>
            <li><span>R$ 920,00</span>em 02/01</li>
          </ul>
        </div>
      </div>
      <p className="lp-po-confirm"><Lock aria-hidden="true" />O pedido de saque só é enviado depois de você digitar a senha da conta.</p>
      <ul className="lp-po-ledger">
        {ENTRIES.map((e) => (
          <li key={e.what}><span><b>{e.what}</b><small>{e.note}</small></span><em data-tone={e.tone}>{e.value}</em></li>
        ))}
      </ul>
    </figure>
  );
}
