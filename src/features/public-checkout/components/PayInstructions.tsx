import { Check, Copy, FileText } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState, type ReactNode } from "react";
import { copyText } from "../copyText";
import { parsePaymentPayload } from "../status";
import type { CheckoutMethod } from "../types";

/* ── Pagamento aberto (Pix ou boleto) ── */
function useSecondsLeft(expiresAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  return expiresAt ? Math.max(0, Math.round((expiresAt - now) / 1000)) : null;
}
const clock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
/** No celular a pessoa copia o código (não dá para ler o QR da própria tela), então o QR começa recolhido. */
const startsWithQr = () => typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(min-width: 640px)").matches;

export interface OpenPayment { method: CheckoutMethod; payload: Record<string, unknown>; savedAt: number }

/** Contagem do vencimento do Pix: tempo que falta e a barra que esvazia. */
export function ExpiryCountdown({ payment }: { payment: OpenPayment }) {
  const display = parsePaymentPayload(payment.method, payment.payload);
  const left = useSecondsLeft(payment.method === "pix" ? display.expiresAt : null);
  const span = display.expiresAt ? Math.max(1, Math.round((display.expiresAt - payment.savedAt) / 1000)) : null;
  if (left === null || left <= 0 || span === null) return null;
  return (
    <div className="ck-expire">
      <p>O código vence em <strong className="ck-num" role="timer" aria-label="Tempo para pagar">{left >= 3600 ? `${Math.floor(left / 3600)} h ${Math.floor((left % 3600) / 60)} min` : clock(left)}</strong></p>
      <span className="ck-expire-track" aria-hidden="true"><span style={{ width: `${Math.min(100, (left / span) * 100)}%` }} /></span>
    </div>
  );
}

/**
 * Como pagar a cobrança aberta: copiar o código Pix (o QR fica recolhido no celular) ou abrir o boleto.
 * Usado pela tela de espera do checkout e pela oferta de depois da compra.
 */
export function PayInstructions({ payment, heading }: { payment: OpenPayment; heading?: ReactNode }) {
  const display = parsePaymentPayload(payment.method, payment.payload);
  const [copied, setCopied] = useState<"pix" | "boleto" | "failed" | null>(null);
  const [showQr, setShowQr] = useState(startsWithQr);
  const copy = async (text: string, kind: "pix" | "boleto") => {
    const ok = await copyText(text);
    setCopied(ok ? kind : "failed");
    if (ok) window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 3000);
  };
  const until = display.expiresAt ? new Date(display.expiresAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : null;
  const copyFailed = copied === "failed" && <p className="ck-msg" data-tone="error" role="alert">Não deu para copiar sozinho. Toque no código acima e copie.</p>;

  if (payment.method === "boleto") {
    return (
      <>
        {heading}
        <div className="ck-code-row">
          {display.boletoUrl && <a className="ck-cta" href={display.boletoUrl} target="_blank" rel="noopener noreferrer"><FileText size={18} aria-hidden="true" /> Abrir boleto</a>}
          {display.boletoCode && (
            <>
              <input className="ck-input ck-input-mono" readOnly value={display.boletoCode} aria-label="Código de barras do boleto" onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="ck-btn" data-wide="true" onClick={() => void copy(display.boletoCode!, "boleto")}>
                {copied === "boleto" ? <><Check size={16} aria-hidden="true" /> Código copiado</> : <><Copy size={16} aria-hidden="true" /> Copiar código de barras</>}
              </button>
            </>
          )}
        </div>
        {copyFailed}
        {display.boletoUrl && <p className="ck-msg ck-center-msg">O boleto abre em outra aba.</p>}
        <p className="ck-msg ck-center-msg" style={{ marginTop: 14 }}>
          O banco leva até 3 dias úteis para confirmar. Seu acesso é liberado assim que a confirmação chegar, e esta página atualiza sozinha enquanto estiver aberta.{until ? ` Vencimento: ${until}.` : ""}
        </p>
      </>
    );
  }

  return (
    <>
      {heading}
      {display.pixCode ? (
        <>
          <div className="ck-code-row">
            <button type="button" className="ck-cta" data-done={copied === "pix"} onClick={() => void copy(display.pixCode!, "pix")}>
              {copied === "pix" ? <><Check size={20} aria-hidden="true" /> Código copiado</> : <><Copy size={18} aria-hidden="true" /> Copiar código Pix</>}
            </button>
            <input className="ck-input ck-input-mono" readOnly value={display.pixCode} aria-label="Código Pix copia e cola" onFocus={(event) => event.currentTarget.select()} />
          </div>
          {copyFailed}
          {showQr ? (
            <div className="ck-qr"><div className="ck-qr-tile"><QRCodeSVG value={display.pixCode} size={196} title="QR Code do Pix" /></div><p className="ck-msg">Ou leia o QR Code com o app do banco.</p></div>
          ) : (
            <p className="ck-qr-toggle"><button type="button" className="ck-link-btn" onClick={() => setShowQr(true)}>Mostrar o QR Code</button></p>
          )}
          <ol className="ck-steps">
            <li><span>1</span>Abra o app do seu banco e escolha pagar com Pix.</li>
            <li><span>2</span>Escolha Pix Copia e Cola e cole o código (ou leia o QR Code).</li>
            <li><span>3</span>Confirme o pagamento. Esta página atualiza sozinha.</li>
          </ol>
          {until && <p className="ck-msg ck-center-msg" style={{ marginTop: 14 }}>O código vale até {until}.</p>}
        </>
      ) : (
        <p className="ck-msg ck-center-msg">O código Pix ainda não chegou. Aguarde alguns segundos: esta página atualiza sozinha.</p>
      )}
    </>
  );
}
