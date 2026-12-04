import { useEffect, useRef, useState } from "react";
import { Tight } from "./Tight";

const FACTS = ["Sem mensalidade", "Conta com CPF ou CNPJ", "Pix, cartão e boleto", "Saque por Pix com a sua senha"] as const;

/**
 * O caminho de uma venda, na ordem em que acontece no produto. Os valores são os mesmos exemplos do resto da página
 * (R$ 297,00 pagos, R$ 278,42 líquidos) e a legenda avisa que é exemplo. Nada aqui promete prazo.
 */
export const FLOW = [
  { id: "pix", title: "Pix gerado no checkout", detail: "O cliente recebe o QR Code", value: "R$ 297,00" },
  { id: "paid", title: "Pagamento confirmado", detail: "A venda aparece no painel", value: "Aprovada" },
  { id: "access", title: "Curso liberado", detail: "O aluno entra na área de membros", value: "Acesso enviado" },
  { id: "balance", title: "Valor no seu saldo", detail: "Já com a taxa descontada", value: "+ R$ 278,42" },
  { id: "hook", title: "Seu sistema avisado", detail: "Webhook assinado para o seu endereço", value: "payment.approved" },
] as const;

const STEP_MS = 1500;
const HOLD_STEPS = 2;

/** Em que etapa a linha está. Com movimento reduzido fica parada, com tudo aceso. */
function useFlowStep(count: number): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setStep(count - 1); return; }
    let i = 0;
    const t = window.setInterval(() => { i = (i + 1) % (count + HOLD_STEPS); setStep(Math.min(i, count - 1)); }, STEP_MS);
    return () => window.clearInterval(t);
  }, [count]);
  return step;
}

/** A linha do pagamento: cinco pontos que acendem em ordem, com um sinal correndo pelo trilho. */
function PaymentLine() {
  const step = useFlowStep(FLOW.length);
  return (
    <figure className="lp-flow m-0" aria-label="O caminho de uma venda por Pix, do checkout ao seu saldo">
      <figcaption className="lp-flow-head">
        <span>Uma venda por Pix, passo a passo</span>
        <span className="lp-flow-tag">Exemplo</span>
      </figcaption>
      <ol className="lp-flow-list" style={{ ["--lp-flow-at" as string]: step / (FLOW.length - 1) }}>
        {FLOW.map((f, i) => (
          <li key={f.id} data-on={i <= step ? "true" : undefined} data-now={i === step ? "true" : undefined}>
            <span className="lp-flow-dot" aria-hidden="true" />
            <span className="min-w-0">
              <b>{f.title}</b>
              <small>{f.detail}</small>
            </span>
            <span className="lp-flow-value">{f.value}</span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

/**
 * Topo: palco escuro com a malha de pontos, um facho de luz que acompanha o mouse e, no lugar de capturas de tela,
 * o caminho de uma venda acendendo etapa por etapa. Sem imagem: nada a baixar antes do título aparecer.
 */
export function HeroSection({ onSignup }: { onSignup: () => void }) {
  const ref = useRef<HTMLElement>(null);

  // A luz segue o ponteiro (só mouse; no toque fica onde está). Um quadro por vez, sem re-renderizar nada.
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--lp-mx", `${e.clientX - r.left}px`);
        el.style.setProperty("--lp-my", `${e.clientY - r.top}px`);
      });
    };
    el.addEventListener("pointermove", move);
    return () => { el.removeEventListener("pointermove", move); cancelAnimationFrame(frame); };
  }, []);

  return (
    <section ref={ref} className="lp-hero lp-on-green">
      <div className="lp-hero-fx" aria-hidden="true"><span className="lp-hero-grid-fx" /><span className="lp-hero-spot" /><span className="lp-hero-scan" /></div>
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
              <button type="button" onClick={onSignup} className="lp-btn lp-btn-mint">Abrir minha conta</button>
              <a href="#como-funciona" className="lp-link lp-link-light text-[16px]">Ver como funciona</a>
            </div>
          </div>
          <PaymentLine />
        </div>
        <ul className="lp-facts" aria-label="Condições">
          {FACTS.map((f) => <li key={f}>{f}</li>)}
        </ul>
      </div>
    </section>
  );
}
