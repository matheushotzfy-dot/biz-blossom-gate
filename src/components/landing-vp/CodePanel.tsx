import { useId, useState, type KeyboardEvent, type ReactNode } from "react";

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

const CODE_TABS = [
  { id: "evento", label: "O que chega" },
  { id: "assinatura", label: "Como conferir" },
] as const;

/** O webhook como ele chega e o código para conferir a assinatura, em duas abas. */
export function CodePanel() {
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
    <div className="lp-code lp-sh">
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
