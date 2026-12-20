import "./staffAdmin.css";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, RefreshCw, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import { AdminButton, Segmented } from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { parsePercent } from "@/features/admin-withdrawals/withdrawalsModel";
import { generateStaffPassword } from "@/pages/admin/tabs/StaffPasswordDialog";
import { logAdminAction } from "@/lib/auditLog";
import { functionErrorMessage } from "@/lib/functionError";
import { DEFAULT_STAFF_LIMITS, STAFF_COMMISSION_MAX } from "./staffPolicy";
import { EMAIL_RE, ROLE_LABEL, staffServerError, type StaffRole } from "./staffModel";
import { LimitsFields, PermissionsEditor, limitsDraft, parseLimitsDraft, type LimitsDraft } from "./StaffFields";
import { staffTeamKey } from "./useStaffTeam";

const TITLE: Record<StaffRole, string> = { employee: "Novo funcionário", manager: "Novo gerente", partner: "Novo sócio" };
const SUB: Record<StaffRole, string> = {
  employee: "Atende todos os sellers, só com as permissões que você ligar.",
  manager: "Cuida dos sellers da carteira e ganha uma parte da taxa de cada venda deles.",
  partner: "Vê os números e manda pedidos; recebe um convite por e-mail e cria a própria senha.",
};

/**
 * Criar conta da equipe (edge `admin-create-staff`). Funcionário e gerente nascem com senha definida aqui;
 * sócio recebe convite por e-mail. Pede a senha do admin antes de criar e, no fim, mostra o acesso para copiar.
 */
export function StaffCreateDialog({ open, onClose, roles }: { open: boolean; onClose: () => void; roles: StaffRole[] }) {
  const qc = useQueryClient();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [role, setRole] = useState<StaffRole>(roles[0]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [pct, setPct] = useState("20");
  const [limits, setLimits] = useState<LimitsDraft>(limitsDraft(DEFAULT_STAFF_LIMITS));
  const [perms, setPerms] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ email: string; password: string | null; name: string } | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setRole(roles[0]); setName(""); setEmail(""); setPassword(generateStaffPassword()); setShowPw(false); setPct("20");
      setLimits(limitsDraft(DEFAULT_STAFF_LIMITS)); setPerms([]); setTouched(false); setBusy(false); setError(null); setCreated(null);
    }
  }

  const partner = role === "partner";
  const pctValue = role === "manager" ? parsePercent(pct) : 0;
  const parsedLimits = parseLimitsDraft(limits);
  const errs = {
    name: name.trim().length < 2 ? "Escreva o nome completo." : null,
    email: !EMAIL_RE.test(email.trim()) ? "Escreva um e-mail válido." : null,
    password: partner ? null : password.length < 8 ? "A senha precisa ter pelo menos 8 caracteres." : password.length > 128 ? "Use no máximo 128 caracteres." : null,
    pct: role !== "manager" ? null : pctValue === null || pctValue > STAFF_COMMISSION_MAX ? `A comissão vai de 0 a ${STAFF_COMMISSION_MAX}%, com até 2 casas.` : null,
    limits: partner ? {} : parsedLimits.errors,
  };
  const invalid = !!(errs.name || errs.email || errs.password || errs.pct || Object.values(errs.limits).some(Boolean));
  const show = (v: string | null | undefined) => (touched ? v ?? null : null);

  const submit = () => {
    setTouched(true);
    if (busy || invalid) return;
    const cleanEmail = email.trim().toLowerCase();
    const label = ROLE_LABEL[role].toLowerCase();
    sensitive.confirm(partner ? `Convidar ${name.trim()} (${cleanEmail}) como sócio.` : `Criar a conta de ${label} de ${name.trim()} (${cleanEmail}) com ${perms.length} ${perms.length === 1 ? "permissão" : "permissões"}.`, async () => {
      setBusy(true); setError(null);
      const body = partner
        ? { full_name: name.trim(), email: cleanEmail, role: "partner", send_invite: true }
        : { email: cleanEmail, password, full_name: name.trim(), role, permissions: perms, commission_pct: pctValue ?? 0, fee_limits: parsedLimits.value };
      const { data, error: fnError } = await supabase.functions.invoke("admin-create-staff", { body });
      setBusy(false);
      if (fnError || (data as { error?: string } | null)?.error) {
        setError(staffServerError(await functionErrorMessage(fnError, data, "Não foi possível criar a conta.")));
        return;
      }
      if (!partner) await logAdminAction("create_staff", "staff", (data as { user_id?: string })?.user_id ?? cleanEmail, { email: cleanEmail, role, permissions: perms, commission_pct: pctValue ?? 0 });
      void qc.invalidateQueries({ queryKey: staffTeamKey(role) });
      setCreated({ email: cleanEmail, password: partner ? null : password, name: name.trim() });
    });
  };

  const copy = () => {
    if (!created) return;
    const text = created.password ? `E-mail: ${created.email}\nSenha: ${created.password}` : created.email;
    void navigator.clipboard.writeText(text).then(() => toast.success("Acesso copiado."), () => toast.error("Não foi possível copiar. Selecione o texto e copie."));
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
        <DialogContent className={dialogBox(partner || created ? "md" : "lg")}>
          <DialogHead icon={<UserPlus className="h-5 w-5" />} title={created ? (partner ? "Convite enviado" : "Conta criada") : TITLE[role]}
            subtitle={created ? (partner ? `${created.name} entra por /socio e cria a própria senha.` : `Entregue o acesso a ${created.name} por um canal seguro.`) : SUB[role]} />
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <DialogBody>
              {created ? (
                <div className="ae-stack">
                  <div className="ae-creds">
                    <span>E-mail: <b>{created.email}</b></span>
                    {created.password && <span>Senha: <b>{created.password}</b></span>}
                  </div>
                  {created.password && <p className="ae-hint">Depois de fechar, a senha não aparece em nenhum outro lugar. A entrada da equipe é /gerentes.</p>}
                </div>
              ) : (
                <div className="ae-stack">
                  {roles.length > 1 && (
                    <div className="ae-field">
                      <span className="ae-label">Tipo de conta</span>
                      <Segmented<StaffRole> label="Tipo de conta" value={role} onChange={(r) => { setRole(r); setTouched(false); }} options={roles.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
                    </div>
                  )}
                  <div className="ae-grid" data-cols="2">
                    <div className="ae-field">
                      <label htmlFor="staff-new-name">Nome completo</label>
                      <input id="staff-new-name" className="au-input" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} aria-invalid={!!show(errs.name) || undefined} />
                      {show(errs.name) && <p className="ae-error" role="alert">{show(errs.name)}</p>}
                    </div>
                    <div className="ae-field">
                      <label htmlFor="staff-new-email">E-mail</label>
                      <input id="staff-new-email" className="au-input" type="email" value={email} maxLength={254} autoComplete="off" onChange={(e) => setEmail(e.target.value)} aria-invalid={!!show(errs.email) || undefined} />
                      {show(errs.email) && <p className="ae-error" role="alert">{show(errs.email)}</p>}
                    </div>
                  </div>
                  {!partner && (
                    <div className="ae-grid" data-cols="2">
                      <div className="ae-field">
                        <label htmlFor="staff-new-password">Senha inicial</label>
                        <div className="ae-pass">
                          <input id="staff-new-password" className="au-input" type={showPw ? "text" : "password"} value={password} maxLength={128} autoComplete="new-password" spellCheck={false}
                            onChange={(e) => setPassword(e.target.value)} aria-invalid={!!show(errs.password) || undefined} />
                          <AdminButton square icon={showPw ? EyeOff : Eye} aria-label={showPw ? "Esconder senha" : "Mostrar senha"} aria-pressed={showPw} onClick={() => setShowPw((v) => !v)} />
                          <AdminButton square icon={RefreshCw} aria-label="Gerar outra senha" onClick={() => setPassword(generateStaffPassword())} />
                        </div>
                        {show(errs.password) ? <p className="ae-error" role="alert">{show(errs.password)}</p> : <p className="ae-hint">Mínimo de 8 caracteres. Você vê a senha de novo no fim.</p>}
                      </div>
                      {role === "manager" && (
                        <div className="ae-field">
                          <label htmlFor="staff-new-pct">Comissão (% da taxa de cada venda)</label>
                          <div className="ae-affix" data-side="end">
                            <input id="staff-new-pct" className="au-input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} aria-invalid={!!show(errs.pct) || undefined} />
                            <span aria-hidden>%</span>
                          </div>
                          {show(errs.pct) ? <p className="ae-error" role="alert">{show(errs.pct)}</p> : <p className="ae-hint">Com 20%, uma venda que gerou R$ 6,99 de taxa paga R$ 1,40 ao gerente.</p>}
                        </div>
                      )}
                    </div>
                  )}
                  {!partner && <LimitsFields idPrefix="new" value={limits} onChange={setLimits} errors={touched ? parsedLimits.errors : {}} />}
                  {!partner && <PermissionsEditor role={role} value={perms} onChange={setPerms} />}
                </div>
              )}
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              {created ? (
                <>
                  <AdminButton onClick={copy}>{created.password ? "Copiar acesso" : "Copiar e-mail"}</AdminButton>
                  <AdminButton variant="primary" onClick={onClose}>Concluir</AdminButton>
                </>
              ) : (
                <>
                  <AdminButton disabled={busy} onClick={onClose}>Cancelar</AdminButton>
                  <AdminButton type="submit" variant="primary" busy={busy}>{partner ? "Enviar convite" : "Criar conta"}</AdminButton>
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
