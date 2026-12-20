import { useEffect, useState } from "react";
import { Bitcoin } from "lucide-react";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { fmtUsdt, hashProblem, normalizeHash } from "@/features/crypto-withdraw/cryptoModel";
import { serverMessage } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals">;

/**
 * Corrige o hash de um saque em cripto já enviado (`admin_fix_crypto_withdrawal_hash`): motivo, senha recente e
 * auditoria com o hash antigo e o novo. O seller passa a ver o hash novo. Não envia nada nem mexe no valor.
 */
export function HashFixDialog({ withdrawal, sellerName, onClose, onDone }: {
  withdrawal: Withdrawal | null; sellerName: string; onClose: () => void; onDone: () => void;
}) {
  const [hash, setHash] = useState("");
  const [touched, setTouched] = useState(false);
  const [last, setLast] = useState<Withdrawal | null>(null);
  useEffect(() => { if (withdrawal) { setLast(withdrawal); setHash(""); setTouched(false); } }, [withdrawal]);
  const w = withdrawal ?? last;
  const current = w?.crypto_tx_hash ?? "";
  const problem = hashProblem(hash) ?? (normalizeHash(hash) === current ? "É o mesmo hash que já está no pedido." : null);
  const usdt = Number(w?.crypto_amount ?? 0);

  return (
    <ReasonDialog open={!!withdrawal} onClose={onClose} icon={<Bitcoin className="h-5 w-5" />}
      title="Corrigir o hash do envio" subtitle={`Saque de ${sellerName}, ${fmtUsdt(usdt)} USDT. Use quando o hash colado no envio estava errado.`}
      confirmLabel="Trocar hash" reason="required" extraProblem={problem} onTouched={() => setTouched(true)}
      confirmText={`Trocar o hash do envio de ${fmtUsdt(usdt)} USDT do saque de ${sellerName}. O seller passa a ver o hash novo e o antigo fica na auditoria.`}
      onSubmit={async (reason) => {
        try {
          await callRpc("admin_fix_crypto_withdrawal_hash", { _id: w!.id, _tx_hash: normalizeHash(hash), _reason: reason });
        } catch (e) {
          throw new Error(serverMessage(e, "Não foi possível trocar o hash. Nada mudou."));
        }
        toast.success("Hash corrigido. O seller já vê o novo.");
        onDone();
      }}>
      <div className="rounded-[16px] border border-border px-4 py-3">
        <p className="text-[12.5px] text-muted-foreground">Hash de agora</p>
        <p className="break-all font-mono text-[13px] font-semibold text-foreground">{current || "Nenhum"}</p>
      </div>
      <div>
        <label htmlFor="crypto-fix-hash" className="mb-1.5 block text-[14px] font-semibold text-foreground">Hash certo</label>
        <input id="crypto-fix-hash" className="vp-field font-mono text-[13px]" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="64 caracteres" maxLength={80}
          value={hash} onChange={(e) => setHash(e.target.value.replace(/\s/g, ""))} aria-invalid={touched && !!problem} aria-describedby="crypto-fix-hash-hint" />
        <p id="crypto-fix-hash-hint" role={touched && problem ? "alert" : undefined} className={touched && problem ? "mt-1.5 text-[12.5px] font-medium text-destructive" : "mt-1.5 text-[12.5px] text-muted-foreground"}>
          {touched && problem ? problem : "Confira na carteira ou na corretora antes de trocar: o hash precisa ser deste envio."}
        </p>
      </div>
    </ReasonDialog>
  );
}
