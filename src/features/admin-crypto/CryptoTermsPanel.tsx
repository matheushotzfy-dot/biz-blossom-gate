import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bitcoin } from "lucide-react";
import { toast } from "sonner";
import { AdminButton, Notice, SettingGroup, SettingRow, SkeletonRows, count, money } from "@/features/admin-ui";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { changedBy } from "@/features/admin-settings/settingsModel";
import { quotePreview } from "@/features/crypto-withdraw/cryptoModel";
import { friendlyError } from "@/lib/friendlyError";
import { ADMIN_CRYPTO_KEY, useAdminCryptoTerms } from "./cryptoAdminApi";
import { cents, checkTermsDraft, pct, sameTerms, termsSummary, toTermsDraft, validity, type CryptoAdminState, type CryptoAdminTerms, type TermsDraft, type TermsErrors, type TermsKey } from "./cryptoAdminModel";
import "@/features/admin-settings/settings.css";

const brl = money;
const usdt = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PRESETS = ["Ajuste de mercado", "Ajuste de risco", "Acordo comercial"] as const;
/** Preço de mercado usado só no exemplo da tela. */
const SAMPLE_PRICE = 5.45;

/** O que um saque de R$ 1.000 vira com estas condições, com o USDT a R$ 5,45 no mercado. */
function Example({ t }: { t: CryptoAdminTerms }) {
  const rate = Math.round((SAMPLE_PRICE + t.spread) * 10000) / 10000;
  const p = quotePreview(1000, t.fee_pct, rate);
  return (
    <span>
      Com o USDT a {cents(SAMPLE_PRICE)} na Binance, num saque de {brl(1000)} a taxa é {brl(p.fee)}, a cotação mostrada ao seller é {cents(rate)} e ele recebe <strong className="font-semibold text-foreground">{usdt(p.usdt)} USDT</strong>.
    </span>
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
  const accounts = d ? (d.enabled_sellers === 0 ? "Nenhuma conta liberada." : d.enabled_sellers === 1 ? "1 conta liberada." : `${count(d.enabled_sellers)} contas liberadas.`) : "";

  return (
    <SettingGroup title="Saque em cripto (USDT, rede TRON)"
      description="Vem desligado: você libera conta por conta, na ficha do seller. Vale para os pedidos feitos depois da mudança; pedido já feito fica com a cotação que travou."
      footer={d ? <>
        <p className="cfg-foot-lead">{accounts}{d.pending > 0 ? ` ${d.pending === 1 ? "1 pedido esperando" : `${count(d.pending)} pedidos esperando`} o envio, em Saques.` : ""}{d.updated_at ? ` ${changedBy("Última mudança", d.updated_at, d.updated_by)}` : ""}</p>
        <AdminButton onClick={() => setEditing(true)}>Alterar condições</AdminButton>
      </> : undefined}>
      {!d ? (
        q.isError
          ? <div className="cfg-box-pad"><Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível carregar as condições do saque em cripto. {friendlyError(q.error, "")}</Notice></div>
          : <SkeletonRows rows={3} label="Carregando as condições" />
      ) : (
        <>
          {rows.map(([label, value, hint]) => <SettingRow key={label} label={label} hint={hint} control={<span className="cfg-value">{value}</span>} />)}
          <SettingRow label="Exemplo" hint={<Example t={d} />} control={null} />
          <TermsDialog open={editing} current={d} onClose={() => setEditing(false)} />
        </>
      )}
    </SettingGroup>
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
      {terms && <p className="text-[13px] leading-relaxed text-muted-foreground"><Example t={terms} /></p>}
      {touched && problem && terms && <p role="alert" className="text-[13px] font-medium text-destructive">{problem}</p>}
    </ReasonDialog>
  );
}
