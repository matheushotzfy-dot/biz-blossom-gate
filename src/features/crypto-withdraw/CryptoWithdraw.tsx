import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bitcoin, Check, Copy, ExternalLink, Eye, EyeOff, Loader2, PauseCircle, RefreshCw, Timer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { usePlatformPauses } from "@/hooks/usePlatformPauses";
import { usePrivacyMode } from "@/hooks/usePrivacyMode";
import { Money } from "@/components/home/Money";
import { ReauthenticationDialog } from "@/components/security/ReauthenticationDialog";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { PageHead } from "@/components/seller-ui/PageHead";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { Notice } from "@/components/seller-ui/studio";
import { StatusPill } from "@/components/seller-ui/tx";
import { maskBRL, parseBRL, toMaskedBRL } from "@/components/seller-ui/money";
import { functionErrorMessage } from "@/lib/functionError";
import { openExternal } from "@/lib/safeUrl";
import { cn, formatCurrency } from "@/lib/utils";
import { CRYPTO_KEY, requestQuote, useAvailableBalance, useCryptoWithdrawals, type CryptoWithdrawalRow } from "./cryptoApi";
import {
  CRYPTO_STATUS, addressProblem, amountProblem, clock, fmtPct, fmtRate, fmtUsdt, maxAmount, quotePreview, secondsLeft, shortAddress, tronChecksumOk, txUrl,
  type CryptoQuote, type CryptoTerms,
} from "./cryptoModel";

const fmt = formatCurrency;
const day = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const copy = (value: string, what: string) => {
  navigator.clipboard.writeText(value).then(
    () => toast.success(`${what} copiado`),
    () => toast.error("Não foi possível copiar. Selecione o texto e copie manualmente."),
  );
};

/**
 * Saque em USDT pela rede TRON. Só aparece para conta liberada pelo dono (`SaquesHub` decide).
 *
 * O caminho tem três passos na mesma tela: valor e endereço, cotação (que vale por pouco tempo e mostra exatamente
 * quanto USDT chega) e a confirmação com a senha. O valor sai do saldo quando o pedido é aceito; o envio é feito
 * pela equipe e o hash aparece aqui embaixo.
 */
export default function CryptoWithdraw({ terms, tabs }: { terms: CryptoTerms; tabs: ReactNode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const pauses = usePlatformPauses();
  const { hidden, toggle } = usePrivacyMode();
  const balanceQ = useAvailableBalance(user?.id);
  const historyQ = useCryptoWithdrawals(user?.id);
  const balance = balanceQ.data ?? null;

  const [amount, setAmount] = useState("");
  const [address, setAddress] = useState("");
  const [touched, setTouched] = useState(false);
  const [checksumBad, setChecksumBad] = useState(false);
  const [quote, setQuote] = useState<CryptoQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // O relógio só anda enquanto existe uma cotação aberta.
  useEffect(() => {
    if (!quote) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [quote]);

  const value = parseBRL(amount);
  const left = quote ? secondsLeft(quote.expiresAt, now) : 0;
  const expired = !!quote && left <= 0;
  const preview = useMemo(() => quotePreview(value, quote?.feePct ?? terms.feePct, quote?.rate ?? 0), [value, quote, terms.feePct]);
  const max = balance === null ? 0 : maxAmount(balance, terms);

  const amountError = amountProblem(value, balance, terms);
  const addressError = addressProblem(address) ?? (checksumBad ? "Esse endereço não confere: alguma letra está trocada. Copie e cole de novo." : null);
  const tooSmall = !!quote && !expired && !amountError && preview.usdt < terms.minUsdt ? `Com esse valor chegam menos de ${fmtUsdt(terms.minUsdt)} USDT, que é o mínimo.` : null;
  const paused = pauses.withdrawals;

  /** Confere os dois campos (o dígito verificador do endereço é assíncrono). */
  const validate = async (): Promise<boolean> => {
    setTouched(true); setFormError(null);
    if (amountError || addressProblem(address)) return false;
    const ok = await tronChecksumOk(address).catch(() => true); // sem a conta no navegador, quem decide é o servidor
    setChecksumBad(!ok);
    return ok;
  };

  const getQuote = async () => {
    if (quoting || paused) return;
    if (!(await validate())) return;
    setQuoting(true);
    try { setQuote(await requestQuote()); }
    catch (err) { setQuote(null); setFormError(err instanceof Error ? err.message : "Não foi possível obter a cotação agora."); }
    finally { setQuoting(false); }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quote || expired) { await getQuote(); return; }
    if (!(await validate()) || tooSmall) return;
    setReauthOpen(true);
  };

  const confirm = async (password: string) => {
    if (!quote) return;
    setSubmitting(true);
    const { data, error } = await supabase.functions.invoke("sensitive-financial-action", {
      body: {
        action: "request_withdrawal", password,
        payload: { amount: value, withdrawal_type: "crypto", crypto_currency: "USDT", crypto_network: "TRC20", crypto_address: address.trim(), crypto_quote_id: quote.id },
      },
    });
    setSubmitting(false);
    if (error || !(data as { success?: boolean } | null)?.success) {
      const message = await functionErrorMessage(error, data, "Não foi possível enviar o pedido. Nada saiu do seu saldo.");
      // Senha errada: a pessoa tenta de novo no mesmo diálogo. Qualquer outro motivo volta para o formulário.
      if (/senha/i.test(message)) { toast.error(message); return; }
      setReauthOpen(false);
      setFormError(message);
      if (/cota[cç][aã]o|condi[cç][oõ]es/i.test(message)) setQuote(null);
      return;
    }
    toast.success(`Pedido enviado: ${fmtUsdt(preview.usdt)} USDT`);
    setReauthOpen(false); setQuote(null); setAmount(""); setAddress(""); setTouched(false); setFormError(null);
    void qc.invalidateQueries({ queryKey: CRYPTO_KEY });
    void qc.invalidateQueries({ queryKey: ["withdrawals"] });
  };

  const live = !!quote && !expired;
  const rows = historyQ.data ?? [];

  return (
    <div className="space-y-6 pb-10">
      <ReauthenticationDialog
        open={reauthOpen} busy={submitting}
        title="Confirme o saque em USDT"
        description={quote ? `${fmt(value)} saem do seu saldo e ${fmtUsdt(preview.usdt)} USDT vão para ${shortAddress(address.trim())}. Envio em cripto não tem como desfazer.` : undefined}
        onOpenChange={setReauthOpen} onConfirm={confirm}
      />
      <SectionTabs section="money" />
      <PageHead title="Saque em USDT" subtitle="Receba o seu saldo em USDT, na rede TRON (TRC20)." />
      {tabs}
      {paused && (
        <Notice tone="warn" icon={<PauseCircle className="h-5 w-5" aria-hidden />} title="Os saques estão pausados no momento">
          Não dá para pedir novos saques agora. Seu saldo continua seguro e os pedidos que já estão na fila seguem o fluxo normal.
        </Notice>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <form onSubmit={onSubmit} noValidate className="vp-sheet p-6 sm:p-8" aria-label="Pedir saque em USDT">
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-warning/15 text-warning"><Bitcoin className="h-6 w-6" strokeWidth={2} aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-bold text-foreground">USDT na rede TRON</h2>
              <p className="text-[13.5px] text-muted-foreground">Taxa de saque de {fmtPct(terms.feePct)}, já mostrada na cotação.</p>
            </div>
            <div className="flex items-center gap-2 text-[14px] text-muted-foreground">
              <span>Disponível</span>
              {balance === null
                ? <span aria-label="Carregando saldo" className="vp-skel block h-6 w-24" />
                : <Money value={Math.max(balance, 0)} hidden={hidden} className="text-[17px] font-bold text-foreground" centsClassName="text-muted-foreground" />}
              <button type="button" onClick={toggle} aria-label={hidden ? "Mostrar valores" : "Ocultar valores"} aria-pressed={hidden} className="vp-orb !h-9 !w-9 shrink-0">
                {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="mt-7 grid grid-cols-[minmax(0,1fr)] gap-5">
            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <label htmlFor="cw-amount" className="text-[14px] font-semibold text-foreground">Quanto sacar</label>
                {max >= 10 && (
                  <button type="button" onClick={() => setAmount(toMaskedBRL(max))} className="text-[13px] font-semibold text-primary underline-offset-2 hover:underline" style={{ minHeight: 0, padding: 0 }}>
                    Usar {fmt(max)}
                  </button>
                )}
              </div>
              <div className="relative">
                <span aria-hidden className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-[20px] font-bold text-muted-foreground">R$</span>
                <input id="cw-amount" type="text" className="vp-field vp-field-lg tabular-nums" inputMode="numeric" autoComplete="off" placeholder="0,00"
                  value={amount} onChange={(e) => setAmount(maskBRL(e.target.value))}
                  aria-invalid={touched && !!amountError} aria-describedby="cw-amount-hint" />
              </div>
              <p id="cw-amount-hint" role={touched && amountError ? "alert" : undefined} className={cn("mt-1.5 text-[13px]", touched && amountError ? "font-medium text-destructive" : "text-muted-foreground")}>
                {touched && amountError ? amountError : terms.first ? `No primeiro saque em cripto o limite é ${fmt(terms.firstLimit)}. Depois, ${fmt(terms.dailyLimit)} por dia.` : `Limite de ${fmt(terms.dailyLimit)} por dia em cripto. Hoje você já pediu ${fmt(terms.usedToday)}.`}
              </p>
            </div>

            <div>
              <label htmlFor="cw-address" className="mb-1.5 block text-[14px] font-semibold text-foreground">Endereço da carteira (TRC20)</label>
              <input id="cw-address" className="vp-field font-mono !text-[12.5px] sm:!text-[14px]" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="T…" maxLength={40}
                value={address} onChange={(e) => { setAddress(e.target.value.replace(/\s/g, "")); setChecksumBad(false); }}
                aria-invalid={touched && !!addressError} aria-describedby="cw-address-hint" />
              <p id="cw-address-hint" role={touched && addressError ? "alert" : undefined} className={cn("mt-1.5 text-[13px]", touched && addressError ? "font-medium text-destructive" : "text-muted-foreground")}>
                {touched && addressError ? addressError : "Use o endereço de depósito de USDT na rede TRON da sua carteira ou corretora. Começa com T e tem 34 caracteres."}
              </p>
            </div>
          </div>

          {quote && (
            <section aria-label="Cotação" aria-live="polite" className={cn("mt-6 rounded-[20px] border border-border p-5 transition-opacity sm:p-6", expired && "opacity-55")}>
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-2.5 text-[14.5px]">
                <dt className="text-muted-foreground">Valor do saque</dt><dd className="text-right font-semibold tabular-nums text-foreground">{fmt(value)}</dd>
                <dt className="text-muted-foreground">Taxa de saque ({fmtPct(quote.feePct)})</dt><dd className="text-right font-semibold tabular-nums text-foreground">{fmt(-preview.fee)}</dd>
                <dt className="text-muted-foreground">Cotação</dt><dd className="text-right font-semibold tabular-nums text-foreground">{fmtRate(quote.rate)} por USDT</dd>
              </dl>
              <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-border pt-4">
                <span className="text-[14.5px] font-semibold text-foreground">Você recebe</span>
                <span className="text-[34px] font-extrabold leading-none tracking-[-0.035em] tabular-nums text-foreground">{fmtUsdt(preview.usdt)} <span className="text-[18px] font-bold text-muted-foreground">USDT</span></span>
              </div>
              <p className={cn("mt-4 flex items-center gap-2 text-[13.5px]", expired ? "font-semibold text-foreground" : left <= 15 ? "font-semibold text-warning" : "text-muted-foreground")}>
                <Timer className="h-4 w-4 shrink-0" aria-hidden />
                {expired ? "A cotação venceu. Atualize para ver o valor de agora." : `Cotação válida por ${clock(left)}. Confirmando dentro desse tempo, é esse o valor que você recebe.`}
              </p>
              {tooSmall && <p role="alert" className="mt-2 text-[13.5px] font-medium text-destructive">{tooSmall}</p>}
            </section>
          )}

          {formError && <p role="alert" className="mt-5 rounded-[14px] bg-destructive/10 px-4 py-3 text-[14px] font-medium text-destructive">{formError}</p>}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button type="submit" disabled={quoting || paused || balance === null} className="vp-cta !h-12 w-full justify-center px-7 sm:w-auto sm:min-w-[220px]">
              {quoting ? <><Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden />Buscando a cotação</>
                : live ? <><Check className="h-[18px] w-[18px]" strokeWidth={2.4} aria-hidden />Confirmar saque</>
                : quote ? <><RefreshCw className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />Atualizar cotação</>
                : "Ver cotação"}
            </button>
            {live && (
              <button type="button" onClick={() => void getQuote()} disabled={quoting} className="vp-ghost !h-12 w-full justify-center px-5 sm:w-auto">
                <RefreshCw className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden />Atualizar cotação
              </button>
            )}
          </div>
        </form>

        <aside className="vp-sheet p-6" aria-label="Como funciona o saque em USDT">
          <h2 className="text-[15px] font-bold text-foreground">Como funciona</h2>
          <ol className="mt-4 space-y-4 text-[14px] leading-relaxed text-muted-foreground">
            <li><span className="font-semibold text-foreground">Cotação travada.</span> A quantidade de USDT é a da cotação que você confirmar, mesmo que o preço mude depois.</li>
            <li><span className="font-semibold text-foreground">Saldo reservado.</span> O valor sai do seu saldo quando o pedido é aceito. Se a equipe recusar, ele volta inteiro.</li>
            <li><span className="font-semibold text-foreground">Envio pela equipe.</span> A equipe confere o pedido e envia. Você recebe um aviso e o hash da transação fica aqui.</li>
            <li><span className="font-semibold text-foreground">Sem volta.</span> Envio em cripto não tem como desfazer. Confira o endereço e a rede antes de confirmar.</li>
          </ol>
        </aside>
      </div>

      <section className="vp-sheet overflow-hidden" aria-label="Saques em USDT">
        <div className="px-6 pb-2 pt-6 sm:px-8"><h2 className="text-[17px] font-bold text-foreground">Seus saques em USDT</h2></div>
        {historyQ.isError ? (
          <div className="px-6 pb-6 sm:px-8">
            <p role="alert" className="text-[14px] text-destructive">Não foi possível carregar os pedidos.</p>
            <button type="button" onClick={() => void historyQ.refetch()} className="vp-ghost mt-3">Tentar de novo</button>
          </div>
        ) : historyQ.isPending ? (
          <div className="space-y-3 px-6 pb-6 sm:px-8"><span className="vp-skel block h-14 w-full" /><span className="vp-skel block h-14 w-full" /></div>
        ) : rows.length === 0 ? (
          <div className="px-6 pb-6 sm:px-8"><EmptyPanel icon={<Bitcoin className="h-6 w-6" />} title="Nenhum saque em USDT ainda" text="Os pedidos aparecem aqui, com a situação e o hash da transação quando forem enviados." /></div>
        ) : (
          <ul className="divide-y divide-border">{rows.map((w) => <HistoryRow key={w.id} w={w} hidden={hidden} />)}</ul>
        )}
      </section>
    </div>
  );
}

function HistoryRow({ w, hidden }: { w: CryptoWithdrawalRow; hidden: boolean }) {
  const st = CRYPTO_STATUS[w.status] ?? CRYPTO_STATUS.pending;
  const url = txUrl(w.crypto_tx_hash);
  return (
    <li className="flex flex-col gap-3 px-6 py-4 sm:px-8 lg:flex-row lg:items-center lg:gap-6">
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-bold tabular-nums text-foreground">
          {w.crypto_amount != null ? `${fmtUsdt(Number(w.crypto_amount))} USDT` : "USDT"}
          <span className="ml-2 text-[13.5px] font-medium text-muted-foreground">{hidden ? "R$ ••••" : fmt(Number(w.amount))}{w.crypto_rate != null ? `, cotação ${fmtRate(Number(w.crypto_rate))}` : ""}</span>
        </p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          {day(w.created_at)}{w.crypto_address ? <>, para <span className="font-mono text-[12.5px] text-foreground/80">{shortAddress(w.crypto_address)}</span></> : null}
        </p>
        {w.status === "rejected" && w.rejection_reason && <p className="mt-1 text-[13px] text-foreground/80">Motivo: {w.rejection_reason}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {w.crypto_tx_hash && (
          <>
            <button type="button" onClick={() => copy(w.crypto_tx_hash as string, "Hash")} className="vp-ghost !h-9 gap-1.5 px-3.5 text-[13px]" aria-label="Copiar o hash da transação">
              <Copy className="h-3.5 w-3.5" aria-hidden /><span className="font-mono">{shortAddress(w.crypto_tx_hash)}</span>
            </button>
            {url && (
              <button type="button" onClick={() => openExternal(url)} className="vp-ghost !h-9 gap-1.5 px-3.5 text-[13px]">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />Ver na rede
              </button>
            )}
          </>
        )}
        <StatusPill label={st.label} tone={st.tone} />
      </div>
    </li>
  );
}
