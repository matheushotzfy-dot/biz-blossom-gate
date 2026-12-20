import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FieldHint, FieldLabel } from "@/components/seller-ui/form";
import { maskBRL, parseBRL, toMaskedBRL } from "@/components/seller-ui/money";
import { money } from "@/features/admin-ui";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import { CREATE_PRESETS, DEFAULT_REWARD, checkCreate, type SellerHit } from "./referralsModel";

/**
 * Registra uma indicação em nome de um seller (o seller ainda não tem tela para indicar). Usa o diálogo de motivo comum:
 * os campos ficam em cima, o motivo embaixo, e a senha é pedida de novo antes de enviar.
 */
export function CreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [email, setEmail] = useState("");
  const [reward, setReward] = useState(toMaskedBRL(DEFAULT_REWARD));
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSeller(null); setEmail(""); setReward(toMaskedBRL(DEFAULT_REWARD)); setTouched(false);
  }, [open]);

  const amount = parseBRL(reward);
  // O motivo é conferido pelo próprio diálogo; aqui ficam os outros campos.
  const { reason: _ignored, ...rest } = checkCreate({ seller, email, reward: amount, reason: "motivo ok" });
  void _ignored;
  const problems = { ...rest, ...(reward.trim() ? {} : { reward: "Informe a recompensa. Pode ser R$ 0,00." }) };
  const firstProblem = problems.seller ?? problems.email ?? problems.reward ?? null;
  const normalized = email.trim().toLowerCase();

  return (
    <ReasonDialog open={open} onClose={onClose} icon={<UserPlus className="h-5 w-5" />}
      title="Registrar indicação" subtitle="Use quando um seller avisar que indicou alguém. Ela entra como pendente e o seller não é avisado agora."
      confirmLabel="Registrar indicação" busyLabel="Registrando…" reason="required" presets={CREATE_PRESETS}
      confirmText={seller ? `Registrar a indicação de ${normalized} em nome de ${seller.name}, com recompensa de ${money(amount)}.` : ""}
      extraProblem={firstProblem} onTouched={() => setTouched(true)}
      onSubmit={async (reason) => {
        if (!seller) return;
        const { error } = await supabase.rpc("admin_create_referral" as never, { _referrer: seller.user_id, _email: normalized, _reward: amount, _reason: reason } as never);
        if (error) throw error;
        toast.success("Indicação registrada como pendente.");
        void qc.invalidateQueries({ queryKey: ["admin-referrals"] });
      }}>
      <div className="cr-fields">
        <div>
          <SellerPicker id="referral-seller" label="Quem indicou" value={seller} onChange={setSeller} error={touched ? problems.seller ?? null : null} />
          {!seller && <FieldHint>Quem indicou: a conta que recebe a recompensa.</FieldHint>}
        </div>

        <div>
          <FieldLabel htmlFor="referral-email" hint="O e-mail que o seller indicou.">E-mail do indicado</FieldLabel>
          <input id="referral-email" type="email" className="vp-field" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={touched && !!problems.email} />
          {touched && problems.email && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{problems.email}</p>}
        </div>

        <div className="cr-reward">
          <FieldLabel htmlFor="referral-reward">Recompensa</FieldLabel>
          <div className="relative">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[14px] text-muted-foreground">R$</span>
            <input id="referral-reward" className="vp-field" inputMode="numeric" style={{ paddingLeft: 44 }} value={reward} onChange={(e) => setReward(maskBRL(e.target.value))} aria-invalid={touched && !!problems.reward} />
          </div>
          {touched && problems.reward ? <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{problems.reward}</p> : <FieldHint>Padrão: {money(DEFAULT_REWARD)}. Só é paga quando você registra o pagamento.</FieldHint>}
        </div>
      </div>
    </ReasonDialog>
  );
}
