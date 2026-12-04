import { useEffect, useRef, useState } from "react";
import { Tight } from "./Tight";

const FACTS = ["Sem mensalidade", "Conta com CPF ou CNPJ", "Pix, cartão e boleto", "Saque por Pix com a sua senha"] as const;

/**
 * O caminho de uma venda, na ordem em que acontece no produto. Os valores são os mesmos exemplos do resto da página
 * (R$ 297,00 pagos, R$ 278,42 líquidos) e a peça avisa que é exemplo. Nada aqui promete prazo.
 */
export const FLOW = [
  { id: "pix", title: "Pix gerado no checkout", detail: "O cliente recebe o QR Code", value: "R$ 297,00" },
  { id: "paid", title: "Pagamento confirmado", detail: "A venda aparece no painel", value: "Aprovada" },
  { id: "access", title: "Curso liberado", detail: "O aluno entra na área de membros", value: "Acesso enviado" },
  { id: "balance", title: "Valor no seu saldo", detail: "Já com a taxa descontada", value: "+ R$ 278,42" },
  { id: "hook", title: "Seu sistema avisado", detail: "Webhook assinado para o seu endereço", value: "payment.approved" },
] as const;

/** Saldo de exemplo antes da venda e o líquido que ela soma (o mesmo R$ 278,42 da página). */
export const EXAMPLE_BALANCE = 12480.9;
export const EXAMPLE_NET = 278.42;
const BALANCE_STEP = FLOW.findIndex((f) => f.id === "balance");

const STEP_MS = 1500;
const HOLD_STEPS = 2;

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Em que etapa a venda está. Com movimento reduzido fica parada, com tudo aceso. */
function useFlowStep(count: number): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (reduced()) { setStep(count - 1); return; }
    let i = 0;
    const t = window.setInterval(() => { i = (i + 1) % (count + HOLD_STEPS); setStep(Math.min(i, count - 1)); }, STEP_MS);
    return () => window.clearInterval(t);
  }, [count]);
  return step;
}

/** O número anda até o alvo em 600ms (ou pula, com movimento reduzido). */
function useCount(target: number): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reduced() || typeof requestAnimationFrame !== "function") { from.current = target; setValue(target); return; }
    const start = from.current, t0 = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const k = Math.min((now - t0) / 600, 1), eased = 1 - Math.pow(1 - k, 3);
      const v = start + (target - start) * eased;
      from.current = v; setValue(v);
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

const brl = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Um pedaço do painel, desenhado e não fotografado: o cartão de saldo e o extrato de uma venda por Pix.
 * As linhas entram na ordem em que as coisas acontecem e o saldo sobe quando o valor cai.
 */
function LivePanel() {
  const step = useFlowStep(FLOW.length);
  const balance = useCount(EXAMPLE_BALANCE + (step >= BALANCE_STEP ? EXAMPLE_NET : 0));
  const [whole, cents] = brl(balance).split(",");
  return (
    <figure className="lp-live lp-sh m-0" aria-label="Uma venda por Pix chegando no painel, do checkout ao seu saldo">
      <div className="lp-live-bal">
        <div className="lp-live-bal-top"><span>Saldo disponível</span><span className="lp-live-tag">Exemplo</span></div>
        <p className="lp-live-money" aria-hidden="true">R$ <b>{whole}</b>,{cents}</p>
        <p className="lp-live-delta" data-on={step >= BALANCE_STEP ? "true" : undefined}>+ R$ {brl(EXAMPLE_NET)} desta venda</p>
      </div>
      <figcaption className="lp-live-head">Uma venda por Pix, passo a passo</figcaption>
      <ol className="lp-live-feed">
        {FLOW.map((f, i) => (
          <li key={f.id} data-on={i <= step ? "true" : undefined} data-now={i === step ? "true" : undefined}>
            <span className="lp-live-n" aria-hidden="true">{i + 1}</span>
            <span className="min-w-0">
              <b>{f.title}</b>
              <small>{f.detail}</small>
            </span>
            <span className="lp-live-value">{f.value}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

/**
 * Topo claro, na identidade do painel: título grande, o botão verde e, ao lado, um pedaço do painel vivo
 * (saldo + extrato de uma venda). Sem captura de tela e sem imagem: nada a baixar antes do título aparecer.
 */
export function HeroSection({ onSignup }: { onSignup: () => void }) {
  return (
    <section className="lp-hero">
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
            <div className="mt-9 flex flex-wrap items-center gap-x-7 gap-y-4">
              <button type="button" onClick={onSignup} className="lp-btn lp-btn-lg">Abrir minha conta</button>
              <a href="#como-funciona" className="lp-link text-[16px]">Ver como funciona</a>
            </div>
          </div>
          <LivePanel />
        </div>
        <ul className="lp-facts" aria-label="Condições">
          {FACTS.map((f) => <li key={f}>{f}</li>)}
        </ul>
      </div>
    </section>
  );
}
