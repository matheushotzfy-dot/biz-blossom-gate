import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Pause, Play, RotateCcw } from "lucide-react";
import { usePrefersReducedMotion } from "./motion";

/**
 * "A rota de uma venda": a peça principal do topo. Mostra, parada por parada, o que o sistema faz com um Pix
 * (o mesmo caminho conferido no teste de ponta a ponta: cobrança, confirmação, extrato, divisão, entrega do
 * acesso, webhook e saldo). É um exemplo, e a legenda avisa: R$ 297,00 cobrados, R$ 278,42 líquidos, 30% para
 * o coprodutor (R$ 83,53) e R$ 194,89 no saldo do vendedor.
 *
 * Anda sozinha enquanto está na tela (pausa fora dela, com a aba escondida e para quem prefere menos movimento).
 * Cada parada é um botão: clicar abre aquela parada e pausa.
 */
export interface RouteStop {
  id: string;
  label: string;
  title: string;
  detail: string;
  who: string;
  /** Linha do registro: a etiqueta e o texto (o que está entre chaves fica em destaque). */
  log: [string, string];
}

export const ROUTE: readonly RouteStop[] = [
  { id: "checkout", label: "Checkout", title: "Pix gerado", detail: "O cliente preenche os dados e recebe o QR Code. A cobrança nasce aguardando pagamento.", who: "O cliente vê", log: ["payment.created", "pix  R$ 297,00  {aguardando}"] },
  { id: "confirmacao", label: "Confirmação", title: "Pagamento confirmado", detail: "Com o Pix pago, a venda passa para aprovada. Só o servidor muda esse status.", who: "Você vê no painel", log: ["payment.approved", "pix  R$ 297,00  {aprovado}"] },
  { id: "extrato", label: "Extrato", title: "Lançado no extrato", detail: "A venda e a taxa viram lançamentos no seu extrato. Lançamento feito não se apaga.", who: "Fica no seu extrato", log: ["extrato", "líquido da venda  {+ R$ 278,42}"] },
  { id: "divisao", label: "Divisão", title: "Partes separadas", detail: "Se o produto tem coprodutor ou afiliado, a parte de cada um cai no saldo de cada um.", who: "Cada parceiro vê a sua", log: ["divisão", "coprodutor 30%  {− R$ 83,53}"] },
  { id: "entrega", label: "Entrega", title: "Acesso liberado", detail: "O curso ligado ao produto abre para o e-mail da compra, na área de membros.", who: "O aluno vê", log: ["entrega", "acesso liberado  {ma***@exemplo.com}"] },
  { id: "webhook", label: "Webhook", title: "Seu sistema avisado", detail: "O evento vai assinado para o endereço que você cadastrou, com reenvio se o seu servidor falhar.", who: "O seu servidor recebe", log: ["webhook", "POST /webhooks  {200}"] },
  { id: "saldo", label: "Saldo", title: "Disponível para saque", detail: "O valor entra no saldo. O saque sai por Pix para a sua chave, confirmando a sua senha.", who: "Você saca", log: ["saldo", "disponível  {+ R$ 194,89}"] },
];

const STEP_MS = 1900;
const HOLD_MS = 4200;

/** Padrão fixo só para parecer um QR Code (não codifica nada). */
const QR = "111010111100010001101110101000000000101011101110100011101010001111000101101110011".split("");

function StopVisual({ id }: { id: string }) {
  switch (id) {
    case "checkout":
      return (
        <div className="lp-mini lp-sh" style={{ gridTemplateColumns: "auto minmax(0,1fr)", alignItems: "center", columnGap: ".9rem" }}>
          <span className="lp-qr">{QR.map((b, i) => <i key={i} data-o={b === "0" ? "" : undefined} />)}</span>
          <span className="grid gap-1.5">
            <span className="lp-mini-label">Pague com Pix</span>
            <span className="lp-mini-big">R$ 297,00</span>
            <span className="lp-vig-chip" data-tone="wait" style={{ justifySelf: "start", marginLeft: 0 }}>Aguardando pagamento</span>
          </span>
        </div>
      );
    case "confirmacao":
      return (
        <div className="lp-mini lp-sh" style={{ gridTemplateColumns: "auto minmax(0,1fr) auto", alignItems: "center", columnGap: ".7rem" }}>
          <span className="lp-vig-ok"><Check /></span>
          <span className="min-w-0"><b className="block text-[.9rem] font-extrabold">Pix aprovado</b><span className="lp-mini-label">Método Escala 10x</span></span>
          <span className="lp-vig-chip" data-tone="ok" style={{ marginLeft: 0 }}>Pago</span>
        </div>
      );
    case "extrato":
      return (
        <div className="lp-mini lp-sh">
          <span className="lp-mini-row"><span>Valor cobrado</span><b>R$ 297,00</b></span>
          <span className="lp-mini-row" data-strong=""><span>Líquido da venda</span><b>+ R$ 278,42</b></span>
        </div>
      );
    case "divisao":
      return (
        <div className="lp-mini lp-sh">
          <span className="lp-splitbar"><i style={{ width: "70%" }} /><i style={{ width: "30%" }} /></span>
          <span className="lp-mini-row"><span><i className="lp-mini-dot" />Você, 70%</span><b>R$ 194,89</b></span>
          <span className="lp-mini-row"><span><i className="lp-mini-dot" data-b="" />Coprodutor, 30%</span><b>R$ 83,53</b></span>
        </div>
      );
    case "entrega":
      return (
        <div className="lp-mini lp-sh" style={{ gridTemplateColumns: "auto minmax(0,1fr)", alignItems: "center", columnGap: ".7rem" }}>
          <span className="lp-vig-thumb" />
          <span className="min-w-0"><b className="block truncate text-[.9rem] font-extrabold">Método Escala 10x</b><span className="lp-mini-label">ma***@exemplo.com</span></span>
          <span className="lp-vig-chip" data-tone="ok" style={{ gridColumn: "1 / -1", justifySelf: "start", marginLeft: 0 }}>Acesso liberado</span>
        </div>
      );
    case "webhook":
      return (
        <div className="lp-mini-http">
          <span><b>POST</b> /webhooks</span>
          <span>X-Venxpay-Event: <em>payment.approved</em></span>
          <span>X-Venxpay-Signature: t=…,v1=…</span>
          <span>resposta <em>200</em></span>
        </div>
      );
    default:
      return (
        <div className="lp-mini lp-sh">
          <span className="lp-mini-label">Saldo disponível</span>
          <span className="lp-mini-big">R$ 194,89</span>
          <span className="lp-mini-pill">Sacar por Pix</span>
        </div>
      );
  }
}

/** Texto do registro: o que está entre chaves fica em destaque. */
function LogText({ text }: { text: string }) {
  const parts = text.split(/\{(.+?)\}/);
  return <>{parts.map((p, i) => (i % 2 ? <em key={i}>{p}</em> : p))}</>;
}

export function RouteBoard() {
  const titleId = useId();
  const reduce = usePrefersReducedMotion();
  const last = ROUTE.length - 1;
  const canObserve = typeof IntersectionObserver !== "undefined";
  // Sem animação (movimento reduzido ou navegador sem observador) a rota aparece inteira, na última parada.
  const [active, setActive] = useState(() => (reduce || !canObserve ? last : 0));
  const [playing, setPlaying] = useState(() => !reduce && canObserve);
  const [inView, setInView] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!canObserve || !ref.current) return undefined;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.25 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [canObserve]);

  useEffect(() => { if (reduce) { setPlaying(false); setActive(last); } }, [reduce, last]);

  // Ao voltar para a aba, retoma de onde parou (com a aba escondida o passo é pulado).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => { if (!document.hidden) setTick((t) => t + 1); };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  useEffect(() => {
    if (!playing || !inView) return undefined;
    const timer = window.setTimeout(() => {
      if (document.hidden) return;
      setActive((a) => (a >= last ? 0 : a + 1));
    }, active >= last ? HOLD_MS : STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, inView, active, last, tick]);

  const open = useCallback((i: number) => { setPlaying(false); setActive(i); }, []);
  const toggle = () => {
    if (playing) { setPlaying(false); return; }
    if (active >= last) setActive(0);
    setPlaying(true);
  };

  const stop = ROUTE[active];
  const atEnd = active >= last;

  return (
    <figure ref={ref} className="lp-board lp-sh" aria-labelledby={titleId}>
      <div className="lp-board-head">
        <div>
          <p id={titleId} className="lp-board-title">A rota de uma venda</p>
          <p className="lp-board-sub">O que o sistema faz com um Pix de R$ 297,00, parada por parada.</p>
        </div>
        <button type="button" className="lp-ctl" onClick={toggle}>
          {playing ? <Pause aria-hidden="true" /> : atEnd ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />}
          {playing ? "Pausar" : atEnd ? "Ver de novo" : "Continuar"}
        </button>
      </div>

      <ol className="lp-rail" style={{ ["--lp-p" as string]: active / last }}>
        {ROUTE.map((s, i) => (
          <li key={s.id} data-state={i < active ? "done" : i === active ? "active" : "todo"}>
            <button type="button" className="lp-stop" aria-current={i === active ? "step" : undefined} onClick={() => open(i)}>
              <span className="lp-node" aria-hidden="true" />
              <span className="lp-stop-text">
                <span className="lp-stop-label">{s.label}</span>
                <span className="lp-stop-title">{s.title}</span>
                <span className="sr-only">. {s.detail}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>

      <div className="lp-board-body">
        <div className="lp-console" aria-hidden="true">
          {ROUTE.map((s, i) => (
            <p key={s.id} data-on={i <= active ? "" : undefined}>
              <i>{i <= active ? "●" : "○"}</i>
              <b>{s.log[0]}</b>
              <span><LogText text={s.log[1]} /></span>
            </p>
          ))}
        </div>
        <div className="lp-detail" aria-hidden="true">
          <div key={`c-${stop.id}`} className="lp-detail-copy">
            <h3>{stop.title}</h3>
            <p>{stop.detail}</p>
            <span className="lp-detail-who">{stop.who}</span>
          </div>
          <div key={`v-${stop.id}`} className="lp-detail-visual"><StopVisual id={stop.id} /></div>
        </div>
      </div>
      <figcaption>Exemplo. Nomes e valores são ilustrativos, e a divisão só acontece em produto com coprodutor ou afiliado.</figcaption>
    </figure>
  );
}
