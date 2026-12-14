import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bitcoin, Edit, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorBlock } from "@/features/admin-antifraud/BlacklistPanel";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { quotePreview } from "@/features/crypto-withdraw/cryptoModel";
import { PremiumPanel } from "@/pages/admin/tabs/AdminPremium";
import { ADMIN_CRYPTO_KEY, useAdminCryptoTerms } from "./cryptoAdminApi";
import { cents, checkTermsDraft, pct, sameTerms, termsSummary, toTermsDraft, validity, type CryptoAdminState, type CryptoAdminTerms, type TermsDraft, type TermsErrors, type TermsKey } from "./cryptoAdminModel";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const usdt = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PRESETS = ["Ajuste de mercado", "Ajuste de risco", "Acordo comercial"] as const;
/** Preço de mercado usado só no exemplo da tela. */
const SAMPLE_PRICE = 5.45;

/** O que um saque de R$ 1.000 vira com estas condições, com o USDT a R$ 5,45 no mercado. */
function Example({ t }: { t: CryptoAdminTerms }) {
  const rate = Math.round((SAMPLE_PRICE + t.spread) * 10000) / 10000;
  const p = quotePreview(1000, t.fee_pct, rate);
  return (
    <p className="text-[13px] leading-relaxed text-muted-foreground">
      Exemplo com o USDT a {cents(SAMPLE_PRICE)} na Binance: num saque de {brl(1000)}, a taxa é {brl(p.fee)}, a cotação mostrada ao seller é {cents(rate)} e ele recebe <span className="font-semibold text-foreground">{usdt(p.usdt)} USDT</span>.
    </p>
  );
}

/** Configurações, saque em cripto: as condições que valem para todas as contas liberadas. */
export function CryptoTermsPanel() {
  const q = useAdminCryptoTerms();
  const [editing, setEditing] = useState(false);
  const d = q.data;
  const rows: [string, string, string][] = d ? [
    ["Taxa de saque", pct(d.fee_pct), "Sobre o valor pedido. É a única taxa que o seller vê."],
    ["Acréscimo na cotação", cents(d.spread), "Somado ao preço do USDT na Binance. O seller vê só a cotação final."],
    ["Validade da cotação", validity(d.quote_seconds), "Depois disso o seller precisa pedir uma cotação nova."],
    ["Mínimo por saque", `${usdt(d.min_usdt)} USDT`, "Pedido que renderia menos que isso é recusado."],
    ["Primeiro saque", brl(d.first_limit), "Teto do primeiro saque em cripto de cada conta."],
    ["Limite por dia", brl(d.daily_limit), "Soma dos pedidos pendentes e enviados no dia, por conta."],
  ] : [];

  return (
    <PremiumPanel title="Saque em cripto (USDT, rede TRON)" icon={Bitcoin}
      action={d ? <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing(true)}><Edit className="h-3.5 w-3.5" /> Alterar condições</Button> : undefined}>
      <p className="mb-4 max-w-3xl text-[13px] leading-relaxed text-muted-foreground">
        Vem desligado para todo mundo: você liga conta por conta, na ficha do seller. Estas condições valem para todas as contas liberadas e para os pedidos feitos depois da mudança; pedido já feito fica com a cotação que travou.
      </p>
      {!d ? (
        q.isError ? <ErrorBlock title="Não foi possível carregar as condições do saque em cripto." error={q.error} onRetry={() => void q.refetch()} />
          : <p className="flex items-center gap-2 py-4 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
      ) : (
        <>
          <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-8 md:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]">
            {rows.map(([label, value, hint]) => (
              <div key={label} className="border-t border-border/50 py-3.5">
                <dt className="text-[13px] text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 text-[20px] font-bold tabular-nums text-foreground">{value}</dd>
                <dd className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{hint}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-2 border-t border-border/50 pt-4"><Example t={d} /></div>
          <p className="mt-3 text-[12.5px] text-muted-foreground">
            {d.enabled_sellers === 0 ? "Nenhuma conta liberada." : d.enabled_sellers === 1 ? "1 conta liberada." : `${d.enabled_sellers} contas liberadas.`}
            {d.pending > 0 ? ` ${d.pending === 1 ? "1 pedido esperando" : `${d.pending} pedidos esperando`} o envio, na aba Saques.` : ""}
            {d.updated_by ? ` Última mudança por ${d.updated_by}${d.updated_at ? `, em ${new Date(d.updated_at).toLocaleDateString("pt-BR")}` : ""}.` : ""}
          </p>
          <TermsDialog open={editing} current={d} onClose={() => setEditing(false)} />
        </>
      )}
    </PremiumPanel>
  );
}

const FIELDS: { key: TermsKey; label: string; decimal: boolean }[] = [
  { key: "fee_pct", label: "Taxa de saque (%)", decimal: true },
  { key: "spread", label: "Acréscimo na cotação (R$)", decimal: true },
  { key: "quote_seconds", label: "Validade da cotação (segundos)", decimal: false },
  { key: "min_usdt", label: "Mínimo por saque (USDT)", decimal: true },
  { key: "first_limit", label: "Limite do primeiro saque (R$)", decimal: true },
  { key: "daily_limit", label: "Limite por dia (R$)", decimal: true },
];

function TermsDialog({ open, current, onClose }: { open: boolean; current: CryptoAdminState; onClose: () => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<TermsDraft>(() => toTermsDraft(current));
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (open) { setDraft(toTermsDraft(current)); setTouched(false); } }, [open, current]);

  const checked = checkTermsDraft(draft);
  const errors: TermsErrors = "errors" in checked ? checked.errors : {};
  const terms = "terms" in checked ? checked.terms : null;
  const problem = !terms ? "Corrija os campos marcados." : sameTerms(terms, current) ? "Nada mudou nas condições." : null;

  return (
    <ReasonDialog open={open} onClose={onClose} icon={<Bitcoin className="h-5 w-5" />}
      title="Condições do saque em cripto" subtitle="Valem para todas as contas liberadas, nos pedidos feitos daqui para frente."
      confirmLabel="Salvar condições" reason="required" presets={PRESETS} extraProblem={problem} onTouched={() => setTouched(true)}
      confirmText={`Saque em cripto: ${terms ? termsSummary(terms) : ""}.`}
      onSubmit={async (reason) => {
        await callRpc("admin_set_crypto_terms", { _terms: terms, _reason: reason });
        toast.success("Condições do saque em cripto salvas.");
        await qc.invalidateQueries({ queryKey: ADMIN_CRYPTO_KEY });
      }}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
        {FIELDS.map((f) => {
          const error = touched ? errors[f.key] : undefined;
          return (
            <div key={f.key}>
              <label htmlFor={`crypto-${f.key}`} className="mb-1.5 block text-[13px] font-medium text-muted-foreground">{f.label}</label>
              <input id={`crypto-${f.key}`} className="vp-field tabular-nums" inputMode={f.decimal ? "decimal" : "numeric"} autoComplete="off" maxLength={10} value={draft[f.key]}
                onChange={(e) => setDraft((d) => ({ ...d, [f.key]: f.decimal ? e.target.value.replace(/[^\d.,]/g, "") : e.target.value.replace(/\D/g, "") }))}
                aria-invalid={!!error} aria-describedby={error ? `crypto-${f.key}-error` : undefined} />
              {error && <p id={`crypto-${f.key}-error`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{error}</p>}
            </div>
          );
        })}
      </div>
      {terms && <Example t={terms} />}
      {touched && problem && terms && <p role="alert" className="text-[13px] font-medium text-destructive">{problem}</p>}
    </ReasonDialog>
  );
}
