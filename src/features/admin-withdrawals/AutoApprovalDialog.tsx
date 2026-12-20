import { useEffect, useState } from "react";
import { Repeat } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, FieldHint, FieldLabel, dialogBox } from "@/components/seller-ui/form";
import { friendlyError } from "@/lib/friendlyError";
import { money } from "@/features/admin-ui";
import { fmtDateTime } from "./withdrawalsModel";

/**
 * Saque automático configurado pelo PRÓPRIO seller (`seller_auto_withdraw`): quando o saldo chega em
 * `target_amount`, `check_auto_withdrawal` cria um pedido na chave escolhida. Não existe aprovação
 * automática de saque; o pedido entra na fila como qualquer outro.
 */
export interface AutoConfig { id: string; user_id: string; enabled: boolean; target_amount: number | null; pix_key_id: string | null; updated_at?: string | null }

export const autoWithdrawLabel = (c?: AutoConfig) =>
  c?.enabled && c.target_amount ? `Saque automático de ${money(Number(c.target_amount))}` : null;

/** Mostra o saque automático do seller e deixa o admin desligá-lo (motivo obrigatório; o seller lê e é avisado). */
export function AutoApprovalDialog({ sellerId, sellerName, config, onClose, onSaved }: {
  sellerId: string | null; sellerName: string; config?: AutoConfig; onClose: () => void; onSaved: () => void;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const on = Boolean(config?.enabled);
  const short = reason.trim().length < 5;

  useEffect(() => { if (sellerId) { setReason(""); setTouched(false); setError(""); } }, [sellerId]);

  const disable = async () => {
    setTouched(true);
    if (short || !sellerId || busy) return;
    setError(""); setBusy(true);
    try {
      const { error: rpcErr } = await supabase.rpc("admin_disable_seller_auto_withdraw", { _seller: sellerId, _reason: reason.trim() });
      if (rpcErr) { setError(friendlyError(rpcErr, "Não foi possível desligar o saque automático. Nada mudou.")); return; }
      toast.success("Saque automático desligado. O seller foi avisado.");
      onSaved(); onClose();
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!sellerId} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={dialogBox("md")}>
        <DialogHead icon={<Repeat className="h-5 w-5" />} title="Saque automático do seller" subtitle={sellerName} />
        <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); if (on) void disable(); }}>
          <DialogBody>
            <div>
              <p className="text-[15px] font-semibold text-foreground">{on ? "Ligado pelo seller" : "Desligado"}</p>
              <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">
                {on
                  ? `Quando o saldo chega em ${config?.target_amount ? money(Number(config.target_amount)) : "o valor escolhido"}, um pedido desse valor entra na fila, na chave Pix que o seller escolheu. Ele espera a sua decisão como os outros.`
                  : "Só o seller liga o saque automático, na tela de Saques do painel dele."}
              </p>
              {on && config?.updated_at && <p className="mt-1 text-[13px] text-muted-foreground">Última mudança em {fmtDateTime(config.updated_at)}.</p>}
            </div>
            {on && (
              <div>
                <FieldLabel htmlFor="auto-reason">Motivo para desligar</FieldLabel>
                <textarea id="auto-reason" className="vp-field resize-none" rows={3} maxLength={300} value={reason} placeholder="Ex.: chave Pix em análise"
                  onChange={(e) => { setReason(e.target.value); if (error) setError(""); }} aria-invalid={touched && short} aria-describedby="auto-reason-hint" />
                {touched && short
                  ? <p id="auto-reason-hint" role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">Escreva pelo menos 5 caracteres. O seller lê este texto.</p>
                  : <FieldHint><span id="auto-reason-hint">O seller recebe um aviso com este motivo e pode ligar de novo.</span></FieldHint>}
              </div>
            )}
          </DialogBody>
          {error && <DialogError>{error}</DialogError>}
          <DialogFoot>
            <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={onClose}>Fechar</button>
            {on && <button type="submit" className="vp-cta vp-cta-danger !h-12 justify-center sm:min-w-[190px]" disabled={busy}>{busy ? "Desligando…" : "Desligar saque automático"}</button>}
          </DialogFoot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
