import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, Link2, LoaderCircle, QrCode, TimerOff } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { dialogBox } from "@/components/seller-ui/form";
import { maskBRL, parseBRL, toMaskedBRL } from "@/components/seller-ui/money";
import { copyText } from "@/features/public-checkout/copyText";
import { formatBRL } from "@/features/public-checkout/pricing";
import { PIX_CHARGE_DESC_MAX, amountError, countdown, getPixChargeProcessor, pollDelay, type PixCharge } from "./pixCharge";

type Step = "amount" | "qr" | "paid" | "expired";
const QUICK = [10, 50, 100];

/** Cobrança avulsa por Pix: valor → QR Code e copia e cola → confirmação quando o pagamento cai. */
export function PixChargeDialog({ open, onOpenChange, onCreateLink }: { open: boolean; onOpenChange: (open: boolean) => void; onCreateLink: () => void }) {
  const processor = getPixChargeProcessor();
  const [step, setStep] = useState<Step>("amount");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [charge, setCharge] = useState<PixCharge | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const amountRef = useRef<HTMLInputElement>(null);

  // Cada abertura começa do zero: uma cobrança antiga não pode reaparecer como se fosse a de agora.
  useEffect(() => {
    if (open) return;
    setStep("amount"); setAmount(""); setDescription(""); setError(null); setBusy(false); setCharge(null); setCopied(false);
  }, [open]);

  const generate = useCallback(async () => {
    const value = parseBRL(amount);
    const problem = amountError(value);
    if (problem) { setError(problem); amountRef.current?.focus(); return; }
    setError(null); setBusy(true);
    try {
      const result = await processor.create({ amount: value, description: description.trim() || undefined });
      if (result.status === "created") { setCharge(result.charge); setCopied(false); setNow(Date.now()); setStep("qr"); }
      else if (result.status === "unavailable") setError("A cobrança por Pix ainda não está disponível na sua conta.");
      else setError(result.message || "Não foi possível gerar o Pix. Tente de novo.");
    } catch {
      setError("Não foi possível gerar o Pix. Confira a conexão e tente de novo.");
    } finally {
      setBusy(false);
    }
  }, [amount, description, processor]);

  // Relógio da validade.
  useEffect(() => {
    if (step !== "qr" || !charge?.expiresAt) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [step, charge]);
  useEffect(() => {
    if (step === "qr" && charge?.expiresAt && Date.parse(charge.expiresAt) <= now) setStep("expired");
  }, [step, charge, now]);

  // Confere o pagamento enquanto o QR Code está na tela. Resposta desconhecida ou falha de rede só tenta de novo.
  useEffect(() => {
    if (step !== "qr" || !charge) return;
    let alive = true;
    let timer: number | undefined;
    const started = Date.now();
    const tick = async () => {
      let status = "unknown";
      try { status = await processor.status(charge.id); } catch { /* tenta de novo na próxima */ }
      if (!alive) return;
      if (status === "paid") { setStep("paid"); return; }
      if (status === "expired") { setStep("expired"); return; }
      timer = window.setTimeout(tick, pollDelay(Date.now() - started));
    };
    timer = window.setTimeout(tick, pollDelay(0));
    return () => { alive = false; window.clearTimeout(timer); };
  }, [step, charge, processor]);

  const copy = async () => {
    if (!charge) return;
    setCopied(await copyText(charge.code));
  };
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2400);
    return () => window.clearTimeout(t);
  }, [copied]);

  const again = () => { setStep("amount"); setCharge(null); setError(null); window.setTimeout(() => amountRef.current?.focus(), 0); };
  const left = countdown(charge?.expiresAt, now);
  const blocked = !processor.available;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={dialogBox("sm")} onOpenAutoFocus={(e) => { e.preventDefault(); amountRef.current?.focus(); }}>
        <div className="flex items-center gap-3.5 px-6 pb-1 pt-6 sm:px-8 sm:pt-7">
          <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><QrCode className="h-5 w-5" strokeWidth={2.2} /></span>
          <div className="min-w-0 pr-8">
            <DialogTitle className="text-[19px] font-bold tracking-[-0.02em] text-foreground">Cobrar via Pix</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">
              {step === "amount" ? "Digite o valor e mostre o QR Code para o cliente." : step === "qr" ? "Peça para o cliente ler o código no app do banco." : step === "paid" ? "O valor já entrou nas suas vendas." : "O prazo para pagar este código acabou."}
            </DialogDescription>
          </div>
        </div>

        {step === "amount" && (
          <form onSubmit={(e) => { e.preventDefault(); void generate(); }} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-6 sm:px-8">
              <label htmlFor="pix-amount" className="block text-center text-[13.5px] font-semibold text-muted-foreground">Valor da cobrança</label>
              <div className="pc-amount mt-2" data-invalid={error ? "true" : undefined}>
                <span aria-hidden className="pc-amount-cur">R$</span>
                <input
                  ref={amountRef}
                  id="pix-amount"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0,00"
                  value={amount}
                  onChange={(e) => { setAmount(maskBRL(e.target.value)); setError(null); }}
                  aria-invalid={!!error}
                  aria-describedby={error ? "pix-amount-error" : undefined}
                  disabled={blocked || busy}
                  className="pc-amount-input"
                  style={{ width: `${Math.max(amount.length, 4)}ch` }}
                />
              </div>
              <div className="mt-4 flex justify-center gap-2">
                {QUICK.map((q) => (
                  <button key={q} type="button" disabled={blocked || busy} onClick={() => { setAmount(toMaskedBRL(parseBRL(amount) + q)); setError(null); amountRef.current?.focus(); }} className="vp-pill !h-9 border border-border px-3.5 text-[13.5px] font-semibold text-foreground">
                    + R$ {q}
                  </button>
                ))}
              </div>

              <label htmlFor="pix-desc" className="mt-7 block text-[13.5px] font-semibold text-foreground">Do que é a cobrança <span className="font-normal text-muted-foreground">(opcional)</span></label>
              <input id="pix-desc" className="vp-field mt-2" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={PIX_CHARGE_DESC_MAX} placeholder="Ex.: Corte e barba" autoComplete="off" disabled={blocked || busy} />
              <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">Só você vê. Ajuda a reconhecer a cobrança depois, nas vendas.</p>

              {blocked && !error && (
                <p role="status" className="mt-5 rounded-[14px] bg-warning/15 px-4 py-3 text-[13.5px] font-medium leading-snug text-foreground">
                  A cobrança por Pix ainda não está disponível na sua conta. Enquanto isso, você pode criar um link de pagamento e enviar para o cliente.
                </p>
              )}
              {error && <p id="pix-amount-error" role="alert" className="mt-5 rounded-[14px] bg-destructive/10 px-4 py-3 text-[13.5px] font-medium leading-snug text-destructive">{error}</p>}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-border px-6 py-4 sm:px-8">
              <button type="button" onClick={() => onOpenChange(false)} className="vp-ghost">{blocked ? "Fechar" : "Cancelar"}</button>
              {blocked ? (
                <button type="button" onClick={() => { onOpenChange(false); onCreateLink(); }} className="vp-cta">
                  <Link2 className="h-[18px] w-[18px]" strokeWidth={2.2} />
                  Criar link de pagamento
                </button>
              ) : (
                <button type="submit" disabled={busy} className="vp-cta">
                  {busy ? <LoaderCircle className="h-[18px] w-[18px] animate-spin" /> : <QrCode className="h-[18px] w-[18px]" strokeWidth={2.2} />}
                  {busy ? "Gerando" : "Gerar QR Code"}
                </button>
              )}
            </div>
          </form>
        )}

        {step === "qr" && charge && (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-5 sm:px-8">
              <p className="text-center text-[34px] font-extrabold leading-none tracking-[-0.035em] text-foreground">{formatBRL(charge.amount)}</p>
              <div className="pc-qr mx-auto mt-5"><QRCodeSVG value={charge.code} size={212} title="QR Code do Pix" /></div>
              <p role="status" className="mt-5 flex items-center justify-center gap-2.5 text-[14px] font-semibold text-foreground">
                <span aria-hidden className="pc-wait" />
                Aguardando o pagamento
                {left && <span className="font-normal tabular-nums text-muted-foreground">vence em {left}</span>}
              </p>
              <div className="mt-5 flex items-center gap-2 rounded-[16px] bg-muted p-1.5 pl-4">
                <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground" title="Pix copia e cola">{charge.code}</span>
                <button type="button" onClick={copy} className="vp-cta !h-10 shrink-0 !px-4 text-[13.5px]">
                  {copied ? <Check className="h-4 w-4" strokeWidth={2.6} /> : <Copy className="h-4 w-4" strokeWidth={2.2} />}
                  {copied ? "Copiado" : "Copiar código"}
                </button>
              </div>
              <p aria-live="polite" className="sr-only">{copied ? "Código Pix copiado" : ""}</p>
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-border px-6 py-4 sm:px-8">
              <button type="button" onClick={again} className="vp-ghost">Outra cobrança</button>
              <button type="button" onClick={() => onOpenChange(false)} className="vp-ghost">Fechar</button>
            </div>
          </>
        )}

        {(step === "paid" || step === "expired") && charge && (
          <>
            <div className="px-6 pb-8 pt-8 text-center sm:px-8" role="status">
              <span aria-hidden className={step === "paid" ? "pc-done mx-auto" : "mx-auto grid h-[72px] w-[72px] place-items-center rounded-full bg-muted text-muted-foreground"}>
                {step === "paid" ? <Check className="h-9 w-9" strokeWidth={2.6} /> : <TimerOff className="h-8 w-8" strokeWidth={2} />}
              </span>
              <p className="mt-5 text-[21px] font-bold tracking-[-0.02em] text-foreground">{step === "paid" ? "Pix recebido" : "Este Pix venceu"}</p>
              <p className="mt-1.5 text-[15px] text-muted-foreground">{step === "paid" ? `${formatBRL(charge.amount)} pagos pelo cliente.` : `Ninguém pagou os ${formatBRL(charge.amount)} dentro do prazo.`}</p>
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-border px-6 py-4 sm:px-8">
              <button type="button" onClick={() => onOpenChange(false)} className="vp-ghost">Fechar</button>
              <button type="button" onClick={again} className="vp-cta">{step === "paid" ? "Nova cobrança" : "Gerar de novo"}</button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
