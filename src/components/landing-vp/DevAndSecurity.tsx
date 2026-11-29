import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BadgeCheck, FileLock2, KeyRound, LockKeyhole, MonitorSmartphone, ScrollText, type LucideIcon } from "lucide-react";
import { EVENT_GROUPS } from "@/components/integrations/webhookMeta";
import { ProofStrip } from "./ProofAndSteps";
import { SECURITY_POINTS, SPEC_SHEET } from "./landingData";
import { Tight } from "./Tight";

const SAMPLE = [
  "{",
  '  "event": "payment.approved",',
  '  "created_at": "2026-11-24T21:10:32Z",',
  '  "data": {',
  '    "id": "b4b1c1e0-9f6a-4a2c-8f7f-1e2d3c4b5a6d",',
  '    "status": "completed",',
  '    "amount_cents": 19700,',
  '    "payment_method": "pix",',
  '    "customer": { "name": "Maria Souza", "email": "maria@exemplo.com" }',
  "  }",
  "}",
];

/**
 * Como conferir a assinatura (Node.js). É o mesmo código da documentação (`VERIFY_SNIPPET` em
 * `integrations/SignatureGuide.tsx`); o teste da landing confere que os dois continuam iguais.
 */
export const LANDING_VERIFY = `import crypto from "node:crypto";

// rawBody: o corpo exatamente como chegou, antes de virar objeto
export function isFromVemprapay(rawBody, signatureHeader, secret) {
  const parts = Object.fromEntries(signatureHeader.split(",").map((p) => p.split("=")));
  const expected = crypto.createHmac("sha256", secret).update(\`\${parts.t}.\${rawBody}\`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
  const a = Buffer.from(parts.v1 ?? "");
  const b = Buffer.from(expected);
  return fresh && a.length === b.length && crypto.timingSafeEqual(a, b);
}`;

/** Pinta chaves, textos e números de uma linha de JSON. */
function Tint({ line }: { line: string }) {
  const out: ReactNode[] = [];
  const re = /("(?:[^"\\]|\\.)*")(\s*:)?|(\b\d+\b)/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    if (m[3]) out.push(<span key={i++} className="n">{m[3]}</span>);
    else if (m[2]) out.push(<span key={i++}><span className="k">{m[1]}</span>{m[2]}</span>);
    else out.push(<span key={i++} className="s">{m[1]}</span>);
    last = m.index + m[0].length;
  }
  out.push(line.slice(last));
  return <>{out}</>;
}

/** Pinta o exemplo em Node.js: comentários, textos e as palavras da linguagem. */
function TintJs({ code }: { code: string }) {
  const out: ReactNode[] = [];
  const re = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(import|from|export|function|const|return)\b|(\b\d+\b)/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(code.slice(last, m.index));
    if (m[1]) out.push(<span key={i++} className="m">{m[1]}</span>);
    else if (m[2]) out.push(<span key={i++} className="s">{m[2]}</span>);
    else if (m[3]) out.push(<span key={i++} className="k">{m[3]}</span>);
    else out.push(<span key={i++} className="n">{m[4]}</span>);
    last = m.index + m[0].length;
  }
  out.push(code.slice(last));
  return <>{out}</>;
}

const FACTS = [
  "Assinatura HMAC-SHA256 em todo envio",
  "Até 5 tentativas, com espera maior a cada falha",
  "Teste ao vivo e reenvio pelo painel",
  "Cada entrega com a resposta do seu servidor",
];

const CODE_TABS = [
  { id: "evento", label: "O que chega" },
  { id: "assinatura", label: "Como conferir" },
] as const;

function CodePanel() {
  const base = useId();
  const [tab, setTab] = useState(0);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = (tab + (e.key === "ArrowRight" ? 1 : -1) + CODE_TABS.length) % CODE_TABS.length;
    setTab(next);
    document.getElementById(`${base}-t-${CODE_TABS[next].id}`)?.focus();
  };
  return (
    <div className="lp-code">
      <div className="lp-code-bar">
        <div role="tablist" aria-label="Exemplos de webhook" className="lp-codetabs">
          {CODE_TABS.map((t, i) => (
            <button key={t.id} type="button" role="tab" id={`${base}-t-${t.id}`} aria-selected={tab === i} aria-controls={`${base}-p-${t.id}`}
              tabIndex={tab === i ? 0 : -1} className="lp-codetab" onClick={() => setTab(i)} onKeyDown={onKey}>{t.label}</button>
          ))}
        </div>
        <span className="lp-code-tag">Exemplo</span>
      </div>
      <div role="tabpanel" id={`${base}-p-evento`} aria-labelledby={`${base}-t-evento`} hidden={tab !== 0}>
        <pre tabIndex={0} aria-label="Cabeçalhos e corpo do webhook de pagamento aprovado">
          <code>
            <span className="m">POST seu-servidor.com.br/webhooks</span>{"\n"}
            <span className="m">X-Venxpay-Event: </span><span className="s">payment.approved</span>{"\n"}
            <span className="m">X-Venxpay-Signature: </span><span className="s">t=1764019832,v1=9f2c…e41a</span>{"\n"}
            {"\n"}
            {SAMPLE.map((l, i) => <span key={i}><Tint line={l} />{"\n"}</span>)}
          </code>
        </pre>
      </div>
      <div role="tabpanel" id={`${base}-p-assinatura`} aria-labelledby={`${base}-t-assinatura`} hidden={tab !== 1}>
        <pre tabIndex={0} aria-label="Exemplo em Node.js para conferir a assinatura"><code><TintJs code={LANDING_VERIFY} /></code></pre>
      </div>
    </div>
  );
}

/** Para devs: o webhook como ele chega, como conferir a assinatura e o catálogo de eventos (lido do produto). */
export function DevSection() {
  const events = EVENT_GROUPS.flatMap((g) => g.events);
  return (
    <section id="devs" className="lp-section">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] lg:gap-16">
          <div>
            <h2 className="lp-h2 max-w-[15ch] text-foreground">
              <Tight>O seu sistema avisado a cada venda.</Tight>
            </h2>
            <p className="mt-6 max-w-[32rem] text-[17px] leading-[1.7] text-muted-foreground">
              Cada venda, reembolso e saque vira um webhook para o endereço que você escolher. Você confere a assinatura, atualiza o pedido e responde 200.
            </p>
            <ul className="m-0 mt-7 grid gap-3 p-0" style={{ listStyle: "none" }}>
              {FACTS.map((f) => (
                <li key={f} className="flex items-start gap-3 text-[15.5px] font-semibold text-foreground">
                  <span aria-hidden className="lp-tick mt-[0.3rem]" />{f}
                </li>
              ))}
            </ul>
            <p className="mt-7 max-w-[32rem] text-[14.5px] leading-relaxed text-muted-foreground">
              A API para criar cobranças pelo seu código ainda não está aberta. Quando abrir, ela entra na documentação.
            </p>
            <Link to="/documentacao" className="lp-link mt-5 inline-block text-[16px]">Ler a documentação</Link>
          </div>
          <CodePanel />
        </div>

        <div className="lp-events">
          <h3>Os {events.length} eventos que o seu sistema pode ouvir</h3>
          <ul>
            {events.map((e) => (
              <li key={e.key}><code>{e.key}</code><span>{e.label}</span></li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** Ficha técnica: os limites e as regras do produto, por escrito. */
export function SpecSection() {
  return (
    <section id="ficha" className="lp-section lp-mist">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-head">
          <h2 className="lp-h2 max-w-[13ch] text-foreground"><Tight>Os limites, por escrito.</Tight></h2>
          <p className="lp-lead">As regras do produto como estão hoje. São as mesmas que o painel aplica na sua conta.</p>
        </div>
        <div className="lp-spec">
          {SPEC_SHEET.map((group) => (
            <div key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.rows.map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const RULE_ICONS: Record<string, LucideIcon> = {
  "Identidade verificada": BadgeCheck,
  "Saque com a senha de novo": KeyRound,
  "Extrato que não se apaga": ScrollText,
  "Segredos guardados com cuidado": LockKeyhole,
  "Aparelhos sob controle": MonitorSmartphone,
  "Documento travado": FileLock2,
};

/** Os lançamentos de uma venda no extrato, com os mesmos valores do exemplo do topo. */
const LEDGER = [
  { label: "Venda aprovada", note: "Método Escala 10x, Pix", value: "+ R$ 297,00", tone: "in" },
  { label: "Taxa da venda", note: "Descontada na aprovação", value: "− R$ 18,58", tone: "out" },
  { label: "Parte do coprodutor", note: "30% do valor líquido", value: "− R$ 83,53", tone: "out" },
] as const;

/** Segurança: uma venda como ela fica no extrato, e os controles com o lugar do painel onde cada um se confere. */
export function SecuritySection() {
  return (
    <section id="seguranca" className="lp-section lp-mist">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-secure">
          <div className="lp-secure-side">
            <h2 className="lp-h2 max-w-[11ch] text-foreground"><Tight>Segurança que dá para conferir.</Tight></h2>
            <p className="lp-lead mt-6 text-muted-foreground">Sem selo inventado nem número bonito. São regras que o painel já aplica hoje, e ao lado de cada uma está onde você a vê funcionando.</p>
            <figure className="lp-ledger m-0" aria-label="Exemplo de uma venda no extrato">
              <figcaption><b>Extrato</b><span>Exemplo</span></figcaption>
              <ul>
                {LEDGER.map((l) => (
                  <li key={l.label}><span><b>{l.label}</b><small>{l.note}</small></span><em data-tone={l.tone}>{l.value}</em></li>
                ))}
              </ul>
              <p><span>Fica no seu saldo</span><b>R$ 194,89</b></p>
            </figure>
          </div>
          <ul className="lp-rules">
            {SECURITY_POINTS.map((s) => {
              const Icon = RULE_ICONS[s.t] ?? BadgeCheck;
              return (
                <li key={s.t}>
                  <span className="lp-icon" aria-hidden="true"><Icon /></span>
                  <div>
                    <h3>{s.t}</h3>
                    <p>{s.d}</p>
                    <p className="lp-where"><span>Confira em</span> {s.where}, {s.tab}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        <ProofStrip />
      </div>
    </section>
  );
}
