import { useEffect, useMemo, useState } from "react";
import { Loader2, UserCheck, XCircle } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceChip, DialogBody, DialogError, DialogFoot, DialogHead, FieldHint, FieldLabel, dialogBox } from "@/components/seller-ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { useManagers } from "@/features/admin-finance/useSellerRecord";
import { MAX_REASON, reasonProblem } from "@/features/kyc/kycReviewModel";
import { approvalPhrase, decisionError, isStaleDecision, managerOptions, presetTitle, presetsFor, type ManagerOption } from "./kycAdmin";
import { approveKyc, rejectKyc, useCurrentManager, type ApproveResult } from "./kycAdminApi";

const isRecentAuth = (err: unknown) => /reautentica|recent/i.test((err as { message?: string } | null)?.message ?? "");

export interface DecisionTarget { id: string; name: string; status: string; docType: "cpf" | "cnpj" }

/* ───────────── Aprovar ───────────── */

/**
 * Aprovar sempre confirma aqui: diz o nome e com quem a conta fica. Com gerente atual, o padrão é mantê-lo (a escolha
 * nunca volta sozinha para "Gerente padrão"). A senha só é pedida quando o servidor recusa por falta de senha
 * recente; aí a ação se repete depois da senha. Enquanto a chamada corre o popup não fecha.
 */
export function ApproveDialog({ target, onClose, onApproved, onStale }: {
  target: DecisionTarget | null;
  onClose: () => void;
  onApproved: (result: ApproveResult & { option: ManagerOption | undefined }) => void;
  /** O servidor recusou porque a conta saiu de "em análise": quem abriu relê a fila. */
  onStale?: () => void;
}) {
  const open = !!target;
  const managers = useManagers(open);
  const current = useCurrentManager(target?.id ?? null, open);
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (open) { setValue(null); setError(null); setBusy(false); } }, [open, target?.id]);

  const options = useMemo(() => managerOptions({
    current: current.isError ? false : current.isPending ? undefined : current.data ?? null,
    list: managers.isError ? null : managers.data?.list ?? [],
    defaultId: managers.data?.defaultId ?? null,
    defaultName: managers.isError ? null : managers.data?.defaultName ?? null,
  }), [current.isError, current.isPending, current.data, managers.isError, managers.data]);
  const loading = current.isPending || (managers.isPending && !managers.isError);
  const chosen = options.find((o) => o.value === value) ?? options[0];
  const fail = (err: unknown) => { setError(decisionError(err)); if (isStaleDecision(err)) onStale?.(); };

  const run = async () => {
    if (!target || !chosen) return;
    setBusy(true); setError(null);
    try {
      const r = await approveKyc(target.id, chosen.mode, chosen.manager, target.status);
      onApproved({ ...r, option: chosen });
    } catch (err) {
      if (!isRecentAuth(err)) { fail(err); return; }
      sensitive.confirm(approvalPhrase(target.name, chosen), async () => {
        setBusy(true);
        try {
          const r = await approveKyc(target.id, chosen.mode, chosen.manager, target.status);
          onApproved({ ...r, option: chosen });
        } catch (again) {
          fail(again);
        } finally { setBusy(false); }
      }, () => setError("A verificação não foi aprovada: a senha não foi confirmada."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
        <DialogContent className={dialogBox("md")}>
          <DialogHead icon={<UserCheck className="h-5 w-5" />} title={target ? `Aprovar a verificação de ${target.name}?` : "Aprovar a verificação?"}
            subtitle="O seller recebe o aviso de cadastro aprovado e passa a poder criar produtos e pedir saques." />
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void run(); }}>
            <DialogBody>
              <div>
                <FieldLabel htmlFor="ak-manager">Gerente da carteira</FieldLabel>
                {loading ? (
                  <p className="flex h-12 items-center gap-2 text-[13.5px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Conferindo o gerente da conta</p>
                ) : (
                  <Select value={chosen?.value} onValueChange={setValue}>
                    <SelectTrigger id="ak-manager" className="vp-r16 h-12" aria-label="Gerente da carteira"><SelectValue /></SelectTrigger>
                    <SelectContent collisionPadding={16}>
                      {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                {!loading && chosen && <FieldHint>{chosen.hint}</FieldHint>}
                {current.isError && <FieldHint className="text-warning">Não deu para conferir se a conta já tem gerente.</FieldHint>}
                {managers.isError && <FieldHint className="text-warning">A lista de gerentes não carregou: só dá para manter o atual ou usar o padrão.</FieldHint>}
              </div>
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose} disabled={busy}>Voltar</button>
              <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[200px]" disabled={busy || loading || !chosen}>
                {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Aprovando</> : "Aprovar verificação"}
              </button>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {sensitive.dialog}
    </>
  );
}

/* ───────────── Reprovar ───────────── */

/**
 * Reprovar com motivo (5 a 500 caracteres). Os motivos prontos são só os que valem para o tipo de conta e preenchem o
 * campo inteiro. O servidor não pede senha para reprovar (igual a antes) e confere a situação mostrada
 * (`_expected_status`): se outra pessoa decidiu antes, recusa e a fila é relida.
 */
export function RejectDialog({ target, onClose, onRejected, onStale }: { target: DecisionTarget | null; onClose: () => void; onRejected: () => void; onStale?: () => void }) {
  const open = !!target;
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setReason(""); setTouched(false); setError(null); setBusy(false); } }, [open, target?.id]);

  const presets = presetsFor(target?.docType ?? "cpf");
  const problem = reasonProblem(reason);
  const showProblem = touched && !!problem;

  const run = async () => {
    setTouched(true);
    if (!target || problem || busy) return;
    setBusy(true); setError(null);
    try {
      await rejectKyc(target.id, reason.trim(), target.status);
      onRejected();
    } catch (err) {
      setError(decisionError(err));
      if (isStaleDecision(err)) onStale?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={dialogBox("lg")}>
        <DialogHead tone="danger" icon={<XCircle className="h-5 w-5" />} title={target ? `Reprovar a verificação de ${target.name}?` : "Reprovar a verificação?"}
          subtitle="O seller recebe o motivo na notificação e pode trocar os documentos e enviar de novo." />
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <DialogBody>
            <div className="space-y-4">
              <div>
                <p className="mb-2 text-[13.5px] font-semibold text-foreground">Motivos prontos</p>
                <div className="flex flex-wrap gap-2">
                  {presets.map((p) => (
                    <ChoiceChip key={p} active={reason === p} onClick={() => { setReason(p); setError(null); }} className="!h-auto min-h-10 px-3.5 py-2 text-left text-[13px] font-medium">
                      {presetTitle(p)}
                    </ChoiceChip>
                  ))}
                </div>
              </div>
              <div>
                <FieldLabel htmlFor="ak-reason" hint={'O seller lê assim: "Seu cadastro foi recusado. Motivo: <seu texto>. Ajuste e reenvie a documentação." Quebras de linha viram espaço.'}>
                  Motivo
                </FieldLabel>
                <textarea id="ak-reason" className="vp-field ak-reason resize-none" rows={4} maxLength={MAX_REASON} value={reason}
                  placeholder="Diga o que está errado e o que enviar"
                  onChange={(e) => { setReason(e.target.value); setError(null); }} onBlur={() => setTouched(true)}
                  aria-invalid={showProblem || undefined} aria-describedby={showProblem ? "ak-reason-err" : "ak-reason-count"} />
                <div className="mt-1.5 flex items-start justify-between gap-3">
                  {showProblem ? <p id="ak-reason-err" role="alert" className="text-[12.5px] font-medium text-destructive">{problem}</p> : <span />}
                  <span id="ak-reason-count" className="shrink-0 text-[12.5px] tabular-nums text-muted-foreground">{reason.trim().length} de {MAX_REASON}</span>
                </div>
              </div>
            </div>
          </DialogBody>
          {error && <DialogError>{error}</DialogError>}
          <DialogFoot>
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose} disabled={busy}>Voltar</button>
            <button type="submit" className="vp-cta vp-cta-danger !h-12 justify-center sm:min-w-[220px]" disabled={busy}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Reprovando</> : "Reprovar e avisar o seller"}
            </button>
          </DialogFoot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
