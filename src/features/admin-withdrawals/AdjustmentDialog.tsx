import { useRef, useState } from "react";
import { ArrowUpDown, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceGrid, DialogBody, DialogError, DialogFoot, DialogHead, FormField, dialogBox, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { rpcErrorMessage } from "@/features/admin-finance/types";
import { money } from "@/features/admin-ui";
import { parseAmount, validateAdjustment } from "./withdrawalsModel";

type Kind = "credit" | "debit";

/** Frase da confirmação de senha: diz quanto, para que lado e de quem (nome e e-mail, para não confundir homônimos). */
export function adjustmentPhrase(kind: Kind, value: number, seller: Pick<SellerHit, "name" | "email">): string {
  const who = seller.email ? `${seller.name} (${seller.email})` : seller.name;
  return `${kind === "credit" ? "Creditar" : "Debitar"} ${money(value)} ${kind === "credit" ? "no saldo de" : "do saldo de"} ${who}. Fica registrado na auditoria e não dá para desfazer.`;
}

/**
 * Ajuste manual de saldo. O seller é escolhido por busca no servidor (`admin_search_sellers`, com o e-mail),
 * nunca numa lista já carregada. O banco exige senha confirmada nos últimos 10 minutos (assert_recent_auth).
 */
export function AdjustmentDialog({ open, onOpenChange, onApplied }: { open: boolean; onOpenChange: (open: boolean) => void; onApplied: () => void }) {
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [type, setType] = useState<Kind>("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const { confirm, dialog } = useSensitiveConfirm();

  const reset = () => { setSeller(null); setType("credit"); setAmount(""); setReason(""); setError(""); };
  const close = (next: boolean) => { if (busy) return; if (!next) reset(); onOpenChange(next); };

  const submit = () => {
    if (running.current) return;
    const problem = validateAdjustment({ userId: seller?.user_id ?? "", amount, reason });
    if (problem) { setError(problem); return; }
    setError("");
    const value = parseAmount(amount) ?? 0;
    const target = seller as SellerHit;
    confirm(adjustmentPhrase(type, value, target), async () => {
      if (running.current) return;
      running.current = true; setBusy(true);
      try {
        const { error: rpcError } = await supabase.rpc("admin_request_balance_adjustment", { _user_id: target.user_id, _type: type, _amount: value, _reason: reason.trim() });
        if (rpcError) { setError(rpcErrorMessage(rpcError)); return; }
        toast.success(`${type === "credit" ? "Crédito" : "Débito"} de ${money(value)} aplicado no saldo de ${target.name}.`);
        reset(); onOpenChange(false); onApplied();
      } finally { running.current = false; setBusy(false); }
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className={dialogBox("md")} onOpenAutoFocus={focusWithoutKeyboard}>
          <DialogHead icon={<ArrowUpDown className="h-5 w-5" />} title="Ajuste de saldo" subtitle="Soma ou tira dinheiro do saldo de um seller. Pede a sua senha e fica na auditoria." />
          <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <DialogBody>
              <SellerPicker id="adj-seller" value={seller} onChange={(s) => { setSeller(s); setError(""); }} />
              <ChoiceGrid<Kind> label="Tipo de ajuste" value={type} onChange={setType} options={[
                { value: "credit", label: "Crédito", description: "Soma ao saldo", icon: Plus },
                { value: "debit", label: "Débito", description: "Tira do saldo", icon: Minus },
              ]} />
              <FormField id="adj-amount" label="Valor (R$)" hint="Use vírgula nos centavos: 1.500,00.">
                <input id="adj-amount" className="vp-field" inputMode="decimal" placeholder="0,00" autoComplete="off" value={amount} aria-describedby="adj-amount-msg"
                  onChange={(e) => { setAmount(e.target.value); if (error) setError(""); }} />
              </FormField>
              <FormField id="adj-reason" label="Motivo" hint="Fica na auditoria do ajuste.">
                <textarea id="adj-reason" className="vp-field resize-none" rows={3} maxLength={1000} placeholder="Ex.: compensação de chargeback indevido" value={reason} aria-describedby="adj-reason-msg"
                  onChange={(e) => { setReason(e.target.value); if (error) setError(""); }} />
              </FormField>
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={() => close(false)}>Cancelar</button>
              <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[170px]" disabled={busy}>{busy ? "Aplicando…" : "Continuar"}</button>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
