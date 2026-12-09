import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, Delete, Link2, LoaderCircle, MessageCircle, QrCode, Share2, TimerOff } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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

  const value = parseBRL(amount);
  /** Teclado na tela, como em maquininha: cada tecla entra pelos centavos, igual a digitar no campo. */
  const press = (key: string) => {
    if (blocked || busy) return;
    const digits = amount.replace(/\D/g, "");
    setAmount(maskBRL(key === "back" ? digits.slice(0, -1) : digits + key));
    setError(null);
  };
  const shareText = charge ? `Pix de ${formatBRL(charge.amount)}${description.trim() ? ` (${description.trim()})` : ""}. Copie o código abaixo e pague no app do seu banco, em Pix Copia e Cola:\n\n${charge.code}` : "";
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = async () => { try { await navigator.share({ text: shareText }); } catch { /* a pessoa fechou a folha de compartilhar */ } };
  const hint = step === "amount" ? "Digite o valor e gere o QR Code para o cliente pagar." : step === "qr" ? "Peça para o cliente ler o código no app do banco." : step === "paid" ? "O valor já entrou nas suas vendas." : "O prazo para pagar este código acabou.";
  const track = step === "paid" ? 3 : step === "qr" ? 1 : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pc-dialog" onOpenAutoFocus={(e) => { e.preventDefault(); amountRef.current?.focus(); }}>
        {/* ── Lado de quem cobra ── */}
        <div className="pc-side">
          <div className="pc-head">
            <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><QrCode className="h-5 w-5" strokeWidth={2.2} /></span>
            <div className="min-w-0 pr-10">
              <DialogTitle className="font-heading text-[21px] font-extrabold tracking-[-0.03em] text-foreground">Cobrar via Pix</DialogTitle>
              <DialogDescription className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">{hint}</DialogDescription>
            </div>
          </div>

          {step === "amount" && (
            <form onSubmit={(e) => { e.preventDefault(); void generate(); }} className="flex min-h-0 flex-1 flex-col">
              <div className="pc-scroll">
                {blocked && !error && (
                  <p role="status" className="mb-5 rounded-[14px] bg-warning/15 px-4 py-3 text-[13.5px] font-medium leading-snug text-foreground">
                    A cobrança por Pix ainda não está disponível na sua conta. Enquanto isso, você pode criar um link de pagamento e enviar para o cliente.
                  </p>
                )}
                <label htmlFor="pix-amount" className="block text-center text-[13.5px] font-semibold text-muted-foreground">Valor da cobrança</label>
                <div className="pc-amount mt-1.5" data-invalid={error ? "true" : undefined}>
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
                <div className="mt-3.5 flex flex-wrap justify-center gap-2">
                  {QUICK.map((q) => (
                    <button key={q} type="button" disabled={blocked || busy} onClick={() => { setAmount(toMaskedBRL(parseBRL(amount) + q)); setError(null); amountRef.current?.focus(); }} className="pc-chip">
                      + R$ {q}
                    </button>
                  ))}
                  <button type="button" disabled={blocked || busy || !amount} onClick={() => { setAmount(""); setError(null); amountRef.current?.focus(); }} className="pc-chip" data-quiet="true">Limpar</button>
                </div>

                <div className="pc-keys" role="group" aria-label="Teclado de valor">
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "back"].map((key) => (
                    <button key={key} type="button" tabIndex={-1} disabled={blocked || busy} onClick={() => press(key)} aria-label={key === "back" ? "Apagar último dígito" : `Digitar ${key}`} className="pc-key">
                      {key === "back" ? <Delete className="h-[22px] w-[22px]" strokeWidth={2} aria-hidden /> : key}
                    </button>
                  ))}
                </div>

                <label htmlFor="pix-desc" className="mt-5 block text-[13.5px] font-semibold text-foreground">Do que é a cobrança <span className="font-normal text-muted-foreground">(opcional)</span></label>
                <input id="pix-desc" className="vp-field mt-2" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={PIX_CHARGE_DESC_MAX} placeholder="Ex.: Corte e barba" autoComplete="off" disabled={blocked || busy} />
                <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">Só você vê. Ajuda a reconhecer a cobrança depois, nas vendas.</p>

                {error && <p id="pix-amount-error" role="alert" className="mt-5 rounded-[14px] bg-destructive/10 px-4 py-3 text-[13.5px] font-medium leading-snug text-destructive">{error}</p>}
              </div>
              <div className="pc-foot">
                {blocked ? (
                  <button type="button" onClick={() => { onOpenChange(false); onCreateLink(); }} className="vp-cta !h-[54px] w-full justify-center text-[16px]">
                    <Link2 className="h-[18px] w-[18px]" strokeWidth={2.2} />
                    Criar link de pagamento
                  </button>
                ) : (
                  <button type="submit" disabled={busy} className="vp-cta !h-[54px] w-full justify-center text-[16px]">
                    {busy ? <LoaderCircle className="h-[18px] w-[18px] animate-spin" /> : <QrCode className="h-[18px] w-[18px]" strokeWidth={2.2} />}
                    {busy ? "Gerando" : "Gerar QR Code"}
                  </button>
                )}
              </div>
            </form>
          )}

          {step !== "amount" && charge && (
            <>
              <div className="pc-scroll">
                {step === "qr" && (
                  <div className="grid gap-2.5">
                    <button type="button" onClick={copy} className="vp-cta !h-[54px] w-full justify-center text-[16px]">
                      {copied ? <Check className="h-[18px] w-[18px]" strokeWidth={2.6} /> : <Copy className="h-[18px] w-[18px]" strokeWidth={2.2} />}
                      {copied ? "Copiado" : "Copiar código"}
                    </button>
                    <a className="vp-ghost !h-[50px] w-full justify-center" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer">
                      <MessageCircle className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden /> Enviar pelo WhatsApp
                    </a>
                    {canShare && <button type="button" onClick={() => void share()} className="vp-ghost !h-[50px] w-full justify-center"><Share2 className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden /> Compartilhar</button>}
                    <p aria-live="polite" className="sr-only">{copied ? "Código Pix copiado" : ""}</p>
                    <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">Pode deixar esta tela aberta: ela avisa sozinha quando o Pix cair.</p>
                  </div>
                )}
                <ol className="pc-track" data-after={step === "qr"} aria-label="Andamento da cobrança">
                  {["Cobrança criada", "Cliente paga no app do banco", "Valor entra no seu saldo"].map((label, index) => (
                    <li key={label} data-state={step === "expired" && index > 0 ? "off" : index < track ? "done" : index === track ? "now" : "off"}>
                      <span aria-hidden>{index < track ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : index + 1}</span>
                      {label}
                    </li>
                  ))}
                </ol>
              </div>
              <div className="pc-foot flex gap-2.5">
                <button type="button" onClick={() => onOpenChange(false)} className="vp-ghost !h-[50px] flex-1 justify-center">Fechar</button>
                <button type="button" onClick={again} className={step === "qr" ? "vp-ghost !h-[50px] flex-1 justify-center" : "vp-cta !h-[50px] flex-1 justify-center"}>{step === "paid" ? "Nova cobrança" : step === "expired" ? "Gerar de novo" : "Outra cobrança"}</button>
              </div>
            </>
          )}
        </div>

        {/* ── O que o cliente vê ── */}
        <div className="pc-stage" data-step={step}>
          <div className="pc-ticket" data-step={step}>
            {step === "amount" && (
              <div aria-hidden className="grid justify-items-center text-center">
                <p className="pc-ticket-label">O cliente vai pagar</p>
                <p className="pc-ticket-amount" data-empty={value <= 0}>{formatBRL(value)}</p>
                <p className="mt-1 min-h-[20px] max-w-full truncate text-[13.5px] text-muted-foreground">{description.trim()}</p>
                <div className="pc-qr pc-qr-ghost mt-5"><QrCode className="h-14 w-14" strokeWidth={1.4} /></div>
                <p className="mt-4 text-[13px] text-muted-foreground">O QR Code aparece aqui.</p>
              </div>
            )}
            {step === "qr" && charge && (
              <div className="grid justify-items-center text-center">
                <p className="pc-ticket-label">Pague com Pix</p>
                <p className="pc-ticket-amount">{formatBRL(charge.amount)}</p>
                <div className="pc-qr mt-4"><QRCodeSVG value={charge.code} size={204} title="QR Code do Pix" /></div>
                <p role="status" className="mt-4 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[14px] font-semibold text-foreground">
                  <span aria-hidden className="pc-wait" />
                  Aguardando o pagamento
                  {left && <span className="font-normal tabular-nums text-muted-foreground">vence em {left}</span>}
                </p>
                <p className="pc-code" title="Pix copia e cola">{charge.code}</p>
              </div>
            )}
            {(step === "paid" || step === "expired") && charge && (
              <div className="grid justify-items-center py-6 text-center" role="status">
                <span aria-hidden className={step === "paid" ? "pc-done" : "grid h-[72px] w-[72px] place-items-center rounded-full bg-muted text-muted-foreground"}>
                  {step === "paid" ? <Check className="h-9 w-9" strokeWidth={2.6} /> : <TimerOff className="h-8 w-8" strokeWidth={2} />}
                </span>
                <p className="mt-5 font-heading text-[24px] font-extrabold tracking-[-0.03em] text-foreground">{step === "paid" ? "Pix recebido" : "Este Pix venceu"}</p>
                <p className="mt-1.5 text-[15px] text-muted-foreground">{step === "paid" ? `${formatBRL(charge.amount)} pagos pelo cliente.` : `Ninguém pagou os ${formatBRL(charge.amount)} dentro do prazo.`}</p>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
