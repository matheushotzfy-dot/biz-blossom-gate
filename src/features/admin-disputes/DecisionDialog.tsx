import { useEffect, useRef, useState } from "react";
import { Scale } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceGrid, DialogBody, DialogError, DialogFoot, DialogHead, FieldLabel, FormField, dialogBox, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { maskBRL, parseBRL } from "@/components/seller-ui/money";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { money } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { checkDecision, decisionPlan, disputeError, shortId, typeLabel, type DisputeItem } from "./disputesModel";
import "./disputes.css";

export type Outcome = "seller" | "buyer";

interface Props {
  /** Disputa a decidir; `null` fecha. */
  dispute: DisputeItem | null;
  /** A regra de Configurações para o tipo desta disputa (`null` = não deu para ler). */
  returned: boolean | null;
  /** Parte da taxa da venda que sai a mais se a regra não devolve (`null` = venda não lida). */
  keptFee: number | null;
  onClose: () => void;
  onDone: (outcome: Outcome, d: DisputeItem) => void;
}

/** Números da venda que a lista manda por item: o líquido real que o seller recebeu. `null` = o servidor não mandou. */
function saleLines(d: DisputeItem): { label: string; value: string; strong?: boolean }[] | null {
  if (d.tx_net_amount === null && d.tx_fee_amount === null) return null;
  const out: { label: string; value: string; strong?: boolean }[] = [{ label: "Valor da venda", value: money(d.tx_amount) }];
  if (d.tx_fee_amount !== null) {
    const back = d.tx_fee_refunded_amount ?? 0;
    out.push({ label: "Taxa da venda", value: back > 0 ? `${money(d.tx_fee_amount)}, ${money(back)} já devolvidos` : money(d.tx_fee_amount) });
  }
  if ((d.tx_refunded_amount ?? 0) > 0) out.push({ label: "Já reembolsado", value: money(d.tx_refunded_amount ?? 0) });
  if (d.tx_net_amount !== null) out.push({ label: "Líquido do seller na venda", value: money(d.tx_net_amount), strong: true });
  return out;
}

/**
 * Registrar a decisão: quem ganha, taxa (só quando o seller perde), justificativa e, antes de enviar, o que sai do
 * saldo com os números do servidor. Senha de novo; um envio por vez; nada fecha enquanto envia.
 */
export function DecisionDialog({ dispute, returned, keptFee, onClose, onDone }: Props) {
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [fee, setFee] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const { confirm, dialog } = useSensitiveConfirm();
  const [last, setLast] = useState<DisputeItem | null>(dispute);
  useEffect(() => { if (dispute) setLast(dispute); }, [dispute]);
  useEffect(() => { if (dispute) { setOutcome(""); setFee(""); setNote(""); setTouched(false); setError(""); } }, [dispute?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = dispute ?? last;
  if (!d) return dialog;

  const feeValue = outcome === "buyer" ? parseBRL(fee) : 0;
  const noteShort = note.trim().length < 5;
  const feeTooHigh = outcome === "buyer" && feeValue > d.amount;
  const plan = outcome ? decisionPlan(outcome, d, feeValue, { returned, keptFee }, money) : null;
  const sale = saleLines(d);

  const submit = () => {
    setTouched(true);
    if (!outcome || running.current) return;
    if (checkDecision(outcome, note, feeValue, d.amount)) return;
    setError("");
    const who = outcome === "seller" ? "a favor do seller" : "contra o seller";
    confirm(`Decidir ${typeLabel(d.type)} ${who} na venda ${shortId(d.transaction_id)}. ${plan?.summary ?? ""} A decisão é definitiva.`, async () => {
      if (running.current) return;
      running.current = true; setBusy(true);
      try {
        const { error: e } = await supabase.rpc("admin_resolve_dispute" as never, { _dispute_id: d.id, _outcome: outcome, _fee: feeValue, _note: note.trim() } as never);
        if (e) { setError(disputeError(e, "Não foi possível registrar a decisão. Nada mudou.", friendlyError)); return; }
        onDone(outcome, d);
      } finally { running.current = false; setBusy(false); }
    });
  };

  return (
    <>
      <Dialog open={!!dispute} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
        <DialogContent className={dialogBox("md")} onOpenAutoFocus={focusWithoutKeyboard}
          onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }} onPointerDownOutside={(e) => { if (busy) e.preventDefault(); }}>
          <DialogHead icon={<Scale className="h-5 w-5" />} title="Registrar decisão" subtitle={`${typeLabel(d.type)} de ${money(d.amount)}, ${d.seller_name}`} />
          <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <DialogBody>
              {sale && (
                <dl className="dsp-nums" aria-label="Números da venda">
                  {sale.map((l) => <div key={l.label} data-strong={l.strong ? "true" : undefined}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}
                </dl>
              )}
              <div>
                <FieldLabel>Quem ganha</FieldLabel>
                <ChoiceGrid<Outcome | ""> label="Quem ganha a disputa" value={outcome} onChange={(v) => { setOutcome(v); setError(""); }}
                  options={[{ value: "seller", label: "Seller ganhou", description: "O valor volta para o saldo dele" }, { value: "buyer", label: "Seller perdeu", description: "O valor sai do saldo dele" }]} />
                {touched && !outcome && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">Escolha quem ganha a disputa.</p>}
              </div>
              {outcome === "buyer" && (
                <FormField id="dsp-fee" label="Taxa da disputa" optional hint="Cobrada do seller além do valor da venda."
                  error={touched && feeTooHigh ? "A taxa não pode passar do valor da disputa." : null}>
                  <div className="relative max-w-[260px]">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-semibold text-muted-foreground">R$</span>
                    <input id="dsp-fee" className="vp-field tabular-nums" style={{ paddingLeft: 48 }} inputMode="numeric" autoComplete="off" placeholder="0,00" value={fee}
                      aria-invalid={touched && feeTooHigh ? true : undefined} aria-describedby="dsp-fee-msg" onChange={(e) => setFee(maskBRL(e.target.value))} />
                  </div>
                </FormField>
              )}
              <FormField id="dsp-note" label="Justificativa" hint="Fica no histórico da disputa e na auditoria."
                error={touched && noteShort ? "Escreva a justificativa (mínimo 5 caracteres)." : null}>
                <textarea id="dsp-note" className="vp-field resize-none" rows={3} maxLength={1000} value={note} aria-invalid={touched && noteShort ? true : undefined}
                  aria-describedby="dsp-note-msg" onChange={(e) => { setNote(e.target.value); if (error) setError(""); }} />
              </FormField>
              {plan && (
                <div className="dsp-plan" data-tone={outcome === "buyer" ? "bad" : undefined} aria-live="polite">
                  <b>{plan.debit === null ? plan.summary : outcome === "seller" ? `Volta para o seller: ${money(d.held_amount)}` : `Sai do saldo do seller: ${money(plan.debit)}`}</b>
                  <ul>{plan.lines.map((l) => <li key={l}>{l}</li>)}</ul>
                </div>
              )}
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={onClose}>Voltar</button>
              <button type="submit" className={`vp-cta ${outcome === "buyer" ? "vp-cta-danger" : ""} !h-12 justify-center sm:min-w-[190px]`} disabled={busy}>
                {busy ? "Registrando…" : outcome === "buyer" ? "Decidir contra o seller" : outcome === "seller" ? "Decidir a favor do seller" : "Registrar decisão"}
              </button>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
