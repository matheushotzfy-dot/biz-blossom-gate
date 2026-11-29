import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Download, FileSpreadsheet, Link2, Search } from "lucide-react";
import { SELL_FEATURES } from "./landingData";
import { Tight } from "./Tight";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/* Valores do mesmo exemplo do topo: venda de R$ 297,00, R$ 278,42 líquidos, coprodutor com 30%. */
const PRICE = 297;
const NET = 278.42;
const PARTNER = Math.round(NET * 30) / 100;
const COUPON_PCT = 20;

function LinkDemo() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = () => { setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 1800); };
  return (
    <div className="lp-demo-stack">
      <div className="lp-field">
        <Link2 aria-hidden="true" />
        <span>/pl/consultoria-premium</span>
        <button type="button" className="lp-mini-btn" onClick={copy} aria-live="polite">
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "Copiado" : "Copiar link"}
        </button>
      </div>
      <dl className="lp-kv">
        <div><dt>Cliques</dt><dd>41</dd></div>
        <div><dt>Pagamentos</dt><dd>6</dd></div>
        <div><dt>Recebido</dt><dd>{brl(2700)}</dd></div>
      </dl>
    </div>
  );
}

const SWATCHES = [
  { name: "Verde", color: "hsl(156 100% 33%)" },
  { name: "Azul", color: "hsl(221 83% 53%)" },
  { name: "Roxo", color: "hsl(262 72% 54%)" },
  { name: "Laranja", color: "hsl(22 92% 50%)" },
] as const;

function CheckoutDemo() {
  const [i, setI] = useState(0);
  return (
    <div className="lp-demo-stack">
      <div className="lp-ckcard">
        <span className="lp-ckthumb" style={{ background: SWATCHES[i].color }} aria-hidden="true" />
        <span className="min-w-0 flex-1"><b>Método Escala 10x</b><small>{brl(PRICE)}</small></span>
        <span className="lp-ckbtn" style={{ background: SWATCHES[i].color }}>Pagar com Pix</span>
      </div>
      <div role="radiogroup" aria-label="Cor do botão do checkout" className="lp-swatches">
        <span aria-hidden="true">Cor do botão</span>
        {SWATCHES.map((s, n) => (
          <button key={s.name} type="button" role="radio" aria-checked={n === i} aria-label={s.name} title={s.name} className="lp-swatch" style={{ ["--sw" as string]: s.color }} onClick={() => setI(n)} />
        ))}
      </div>
    </div>
  );
}

function CouponDemo() {
  const [on, setOn] = useState(true);
  const off = Math.round(PRICE * COUPON_PCT) / 100;
  return (
    <div className="lp-demo-stack">
      <div className="lp-field">
        <span className="lp-code-chip">BLACK20</span>
        <span className="lp-field-note">{on ? `${COUPON_PCT}% de desconto` : "Cupom fora"}</span>
        <button type="button" className="lp-mini-btn" aria-pressed={on} onClick={() => setOn((v) => !v)}>{on ? "Tirar" : "Aplicar"}</button>
      </div>
      <p className="lp-total" aria-live="polite">
        <span>Total</span>
        {on && <s>{brl(PRICE)}</s>}
        <b>{brl(on ? PRICE - off : PRICE)}</b>
      </p>
    </div>
  );
}

function SplitDemo() {
  return (
    <div className="lp-demo-stack">
      <p className="lp-split-head"><span>Venda aprovada</span><b>{brl(NET)} líquidos</b></p>
      <div className="lp-split-bar" aria-hidden="true"><i style={{ width: "70%" }} /><i /></div>
      <dl className="lp-kv" data-cols="2">
        <div><dt>Você, 70%</dt><dd>{brl(NET - PARTNER)}</dd></div>
        <div><dt>Coprodutor, 30%</dt><dd>{brl(PARTNER)}</dd></div>
      </dl>
    </div>
  );
}

function SearchDemo() {
  return (
    <div className="lp-demo-stack">
      <div className="lp-field">
        <Search aria-hidden="true" />
        <span className="lp-typed">mari<i aria-hidden="true" /></span>
        <kbd>Ctrl K</kbd>
      </div>
      <ul className="lp-results">
        <li><span>Mariana Costa</span><small>Venda paga, {brl(47.9)}</small></li>
        <li><span>Marketing</span><small>Página do painel</small></li>
      </ul>
    </div>
  );
}

function PixelDemo() {
  return (
    <ul className="lp-rows">
      <li><span><b>Meta</b><small>Compra aprovada</small></span><i className="lp-switch" data-on aria-hidden="true" /></li>
      <li><span><b>Google Ads</b><small>Compra aprovada</small></span><i className="lp-switch" data-on aria-hidden="true" /></li>
      <li><span><b>TikTok</b><small>Desligado neste produto</small></span><i className="lp-switch" aria-hidden="true" /></li>
    </ul>
  );
}

function AppsDemo() {
  return (
    <ul className="lp-rows">
      <li><span><b>UTMify</b><small>Todos os produtos</small></span><em className="lp-state">Conectado</em></li>
      <li><span><b>Venda enviada</b><small>O app respondeu 200</small></span><em className="lp-state" data-plain>Entregue</em></li>
    </ul>
  );
}

function ReportDemo() {
  return (
    <ul className="lp-rows">
      <li><span className="lp-file"><FileSpreadsheet aria-hidden="true" /><b>vendas_2026-11-01_a_2026-11-30.csv</b></span><Download aria-hidden="true" /></li>
      <li><span className="lp-file"><FileSpreadsheet aria-hidden="true" /><b>vendas_2026-11-01_a_2026-11-30.xlsx</b></span><Download aria-hidden="true" /></li>
    </ul>
  );
}

const DEMOS: Record<string, { demo: ReactNode; size: "wide" | "mid" | "third" }> = {
  "Links de pagamento": { demo: <LinkDemo />, size: "wide" },
  "Checkout com a sua cara": { demo: <CheckoutDemo />, size: "mid" },
  "Cupons de desconto": { demo: <CouponDemo />, size: "third" },
  "Afiliados e coprodução": { demo: <SplitDemo />, size: "third" },
  "Busca em qualquer tela": { demo: <SearchDemo />, size: "third" },
  "Pixels por produto": { demo: <PixelDemo />, size: "third" },
  "Apps conectados": { demo: <AppsDemo />, size: "third" },
  "Relatórios que saem do painel": { demo: <ReportDemo />, size: "third" },
};
/** A ordem dos quadros na página (a lista de `landingData` continua sendo a fonte do texto). */
const ORDER = ["Links de pagamento", "Checkout com a sua cara", "Cupons de desconto", "Afiliados e coprodução", "Busca em qualquer tela", "Pixels por produto", "Apps conectados", "Relatórios que saem do painel"];

/**
 * Ferramentas que já vêm na conta, cada uma com uma peça pequena do painel para mexer (copiar o link, trocar a cor
 * do botão, aplicar o cupom). As peças são exemplos desenhados aqui, com os mesmos valores do topo; não leem nada.
 */
export function FeaturesSection() {
  const items = ORDER.map((t) => SELL_FEATURES.find((f) => f.t === t)).filter((f): f is (typeof SELL_FEATURES)[number] => Boolean(f));
  return (
    <section id="recursos" className="lp-section">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-head">
          <h2 className="lp-h2 max-w-[13ch] text-foreground"><Tight>Tudo o que vem na conta.</Tight></h2>
          <p className="lp-lead">Nada para instalar: estas ferramentas já estão no painel no dia em que você abre a conta. Pode mexer nas peças.</p>
        </div>
        <ul className="lp-bento">
          {items.map((f) => (
            <li key={f.t} data-size={DEMOS[f.t]?.size ?? "third"}>
              <div className="lp-demo">{DEMOS[f.t]?.demo}</div>
              <h3>{f.t}</h3>
              <p>{f.d}</p>
            </li>
          ))}
        </ul>
        <p className="lp-caption !mt-6 !text-left">As peças são exemplos: nomes e valores não são de clientes.</p>
      </div>
    </section>
  );
}
