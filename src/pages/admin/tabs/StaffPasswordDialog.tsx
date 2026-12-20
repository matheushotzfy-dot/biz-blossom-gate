import "@/features/staff/staffAdmin.css";
import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import { supabase } from "@/integrations/supabase/client";
import { AdminButton } from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { staffServerError } from "@/features/staff/staffModel";
import { logAdminAction } from "@/lib/auditLog";
import { functionErrorMessage } from "@/lib/functionError";

export function generateStaffPassword(len = 14) {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789@#$%";
  const arr = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(arr).map((b) => chars[b % chars.length]).join("");
}

export interface StaffPasswordTarget { user_id: string; name: string }

/**
 * Redefine a senha de uma conta da equipe ou de sócio: sugere uma senha forte e, antes de trocar, pede a senha do
 * admin (`admin-manage-staff` passa a exigir senha recente). Depois de salvar mostra a senha para copiar.
 */
export function StaffPasswordDialog({ target, onClose }: { target: StaffPasswordTarget | null; onClose: () => void }) {
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (target) { setPassword(generateStaffPassword()); setVisible(true); setError(null); setDone(false); setBusy(false); }
  }, [target]);

  const tooShort = password.length < 8;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || busy) return;
    if (tooShort) { setError("A senha precisa ter pelo menos 8 caracteres."); return; }
    setError(null);
    sensitive.confirm(`Trocar a senha de ${target.name}. A pessoa sai de todos os aparelhos e entra de novo com a senha nova.`, async () => {
      setBusy(true);
      const { data, error: fnError } = await supabase.functions.invoke("admin-manage-staff", {
        body: { action: "reset_password", target_user_id: target.user_id, password },
      });
      if (fnError || (data as { error?: string } | null)?.error) {
        setError(staffServerError(await functionErrorMessage(fnError, data, "Não foi possível redefinir a senha.")));
        setBusy(false);
        return;
      }
      await logAdminAction("reset_staff_password", "staff", target.user_id);
      setBusy(false);
      setDone(true);
    });
  };

  const copy = () => navigator.clipboard.writeText(password).then(() => toast.success("Senha copiada."), () => toast.error("Não foi possível copiar. Selecione a senha e copie."));
  const name = target?.name ?? "esta conta";

  return (
    <>
      <Dialog open={!!target} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
        <DialogContent className={dialogBox("md")}>
          <DialogHead icon={<KeyRound className="h-5 w-5" />} title={done ? "Senha trocada" : "Trocar senha"} subtitle={done ? `Entregue a senha nova a ${name} por um canal seguro.` : `Nova senha de acesso de ${name}.`} />
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
            <DialogBody>
              {done ? (
                <div className="ae-stack">
                  <div className="ae-creds"><span>Senha nova: <b>{password}</b></span></div>
                  <p className="ae-hint">Depois de fechar, a senha não aparece em nenhum outro lugar.</p>
                </div>
              ) : (
                <div className="ae-field">
                  <label htmlFor="staff-reset-password">Nova senha</label>
                  <div className="ae-pass">
                    <input id="staff-reset-password" className="au-input" type={visible ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
                      maxLength={128} autoComplete="new-password" spellCheck={false} aria-invalid={tooShort || undefined} aria-describedby="staff-reset-hint" />
                    <AdminButton square icon={visible ? EyeOff : Eye} aria-label={visible ? "Ocultar senha" : "Mostrar senha"} aria-pressed={visible} onClick={() => setVisible((v) => !v)} />
                    <AdminButton square icon={RefreshCw} aria-label="Gerar outra senha" onClick={() => { setPassword(generateStaffPassword()); setVisible(true); }} />
                  </div>
                  <p id="staff-reset-hint" className="ae-hint">Mínimo de 8 caracteres. A pessoa sai de todos os aparelhos.</p>
                </div>
              )}
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              {done ? (
                <>
                  <AdminButton onClick={() => void copy()}>Copiar senha</AdminButton>
                  <AdminButton variant="primary" onClick={onClose}>Concluir</AdminButton>
                </>
              ) : (
                <>
                  <AdminButton disabled={busy} onClick={onClose}>Cancelar</AdminButton>
                  <AdminButton type="submit" variant="primary" busy={busy} disabled={tooShort}>Trocar senha</AdminButton>
                </>
              )}
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {sensitive.dialog}
    </>
  );
}
