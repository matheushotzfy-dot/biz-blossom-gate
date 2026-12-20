import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Percent, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { AdminButton, SettingGroup, SettingRow, count } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { ReasonDialog } from "./ReasonDialog";
import { SETTINGS_KEY, callRpc } from "./settingsApi";
import { REASON_PRESETS, checkFeeDraft, feeChangeText, feeDraft, feeRows, type FeeLine, type SettingsData } from "./settingsModel";
import "./settings.css";

/** Formas de pagamento que sempre têm percentual e fixo: falta de um deles aparece escrita. */
const PAIRED = new Set(["pix", "card", "boleto"]);

/** Campo de uma taxa: "R$" à esquerda ou "%" à direita, erro embaixo da linha. */
function FeeInput({ fee, row, value, onChange, error, disabled }: { fee: FeeLine; row: string; value: string; onChange: (v: string) => void; error?: string; disabled?: boolean }) {
  const pct = fee.fee_type === "percentage";
  const id = `fee-${fee.id}`;
  return (
    <span className="cfg-num" data-unit={pct ? "pct" : "brl"} data-invalid={error ? "true" : undefined}>
      <b className="cfg-mlabel" aria-hidden>{pct ? "Percentual" : "Valor fixo"}</b>
      {!pct && <span data-side="start" aria-hidden>R$</span>}
      <input id={id} className="au-input" inputMode="decimal" autoComplete="off" value={value} disabled={disabled}
        aria-label={`${row}: ${pct ? "percentual por venda" : fee.name === "Taxa de Saque" ? "valor por saque" : "valor fixo por venda"}`}
        aria-invalid={!!error} aria-describedby={error ? `${id}-msg` : undefined} onChange={(e) => onChange(e.target.value)} />
      {pct && <span data-side="end" aria-hidden>%</span>}
    </span>
  );
}

/**
 * Taxas da plataforma: uma linha por forma de pagamento (percentual e fixo lado a lado) e a taxa de saque.
 * Salva o conjunto de uma vez: UM motivo e uma senha, e uma chamada `admin_set_platform_fee(_id, _value, _reason)` por
 * taxa que mudou, na ordem da tela, todas com o mesmo motivo (vai para a auditoria e o histórico de cada uma).
 */
export function FeesPanel({ data, onOpenExceptions }: { data: SettingsData; onOpenExceptions?: () => void }) {
  const qc = useQueryClient();
  // O que vai ser salvo, guardado ao abrir o popup: a lista não muda enquanto ele fecha (os dados relidos zeram o rascunho).
  const [pending, setPending] = useState<ReturnType<typeof checkFeeDraft>["changes"] | null>(null);
  const [lastPending, setLastPending] = useState<ReturnType<typeof checkFeeDraft>["changes"]>([]);
  const ask = pending ?? lastPending;
  const rows = useMemo(() => feeRows(data.fees), [data.fees]);
  const initial = useMemo(() => feeDraft(data.fees), [data.fees]);
  const [draft, setDraft] = useState(initial);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // valores novos do servidor (depois de salvar, ou de outra sessão) substituem o rascunho
  useEffect(() => { setDraft(initial); setShown(false); }, [initial]);

  const { errors, changes } = checkFeeDraft(data.fees, draft);
  const invalid = Object.keys(errors).length > 0;
  const dirty = changes.length > 0 || Object.keys(draft).some((k) => draft[k].trim() !== initial[k]);
  const set = (id: string, v: string) => { setDraft((d) => ({ ...d, [id]: v })); setFailure(null); };
  const n = data.individualFeeSellers;

  const list = ask.map(feeChangeText).join("; ");
  const withdrawal = ask.some((c) => c.fee.name === "Taxa de Saque");
  const scopeText = `${withdrawal ? "A taxa de saque vale para os próximos saques; as outras" : "Vale"} para os sellers sem taxa própria.`;

  const save = () => {
    setShown(true); setFailure(null);
    if (invalid || changes.length === 0) return;
    setPending(changes); setLastPending(changes);
  };

  /**
   * Uma chamada por taxa. Nada salvo: o erro sobe e o popup mostra a mensagem do servidor (dá para tentar de novo).
   * Parte salva: o popup fecha e o pé do grupo diz o que ficou salvo e o que não mudou.
   */
  const run = async (reason: string) => {
    setBusy(true);
    const done: string[] = [];
    try {
      for (const c of ask) {
        await callRpc("admin_set_platform_fee", { _id: c.fee.id, _value: c.to, _reason: reason });
        done.push(feeChangeText(c));
      }
      toast.success(ask.length === 1 ? "Taxa salva." : `${ask.length} taxas salvas.`);
    } catch (e) {
      if (done.length === 0) throw e;
      setFailure(`${friendlyError(e, "Não foi possível salvar.")} Ficaram salvas: ${done.join("; ")}. As outras não mudaram.`);
    } finally {
      setBusy(false);
      await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
    }
  };

  return (
    <>
      <SettingGroup title="Taxas da plataforma"
        description={<>Valem para quem não tem taxa própria{n > 0 ? <> ({count(n)} {n === 1 ? "seller tem" : "sellers têm"}, veja em <button type="button" className="au-link" onClick={onOpenExceptions}>Exceções</button>)</> : null}. As de venda passam a ser cobradas quando houver adquirente.</>}
        footer={<>
          {failure ? <p role="alert" className="cfg-foot-lead" data-tone="bad">{failure}</p>
            : <p className="cfg-foot-lead">{changes.length > 0 ? `${changes.length} ${changes.length === 1 ? "taxa alterada" : "taxas alteradas"}, ainda não salvas.` : "Nenhuma mudança."}</p>}
          <AdminButton variant="quiet" disabled={!dirty || busy} onClick={() => { setDraft(initial); setShown(false); setFailure(null); }}>Desfazer</AdminButton>
          <AdminButton variant="primary" busy={busy} disabled={!dirty || (shown && invalid)} onClick={save}>{busy ? "Salvando" : "Salvar taxas"}</AdminButton>
        </>}>
        {rows.length > 0 && <div className="cfg-cols" aria-hidden><span>Percentual por venda</span><span>Valor fixo</span></div>}
        {rows.length === 0 ? <SettingRow label="Nenhuma taxa cadastrada" hint="O banco não devolveu nenhuma linha de taxa." control={null} /> : rows.map((r) => {
          const err = shown ? [r.pct, r.fixed].map((f) => (f ? errors[f.id] : undefined)).find(Boolean) : undefined;
          const errId = [r.pct, r.fixed].find((f) => f && errors[f.id])?.id;
          const paired = PAIRED.has(r.id);
          return (
            <SettingRow key={r.id} label={r.title}
              hint={<>{r.hint}{err && <span id={`fee-${errId}-msg`} role="alert" className="cfg-err" style={{ display: "block" }}>{err}</span>}</>}
              control={
                <span className="cfg-pair">
                  {r.pct ? <FeeInput fee={r.pct} row={r.title} value={draft[r.pct.id] ?? ""} onChange={(v) => set(r.pct!.id, v)} error={shown ? errors[r.pct.id] : undefined} disabled={busy} />
                    : paired ? <span className="cfg-none">Sem percentual</span> : null}
                  {r.fixed ? <FeeInput fee={r.fixed} row={r.title} value={draft[r.fixed.id] ?? ""} onChange={(v) => set(r.fixed!.id, v)} error={shown ? errors[r.fixed.id] : undefined} disabled={busy} />
                    : paired ? <span className="cfg-none">Sem valor fixo</span> : <span className="cfg-gap" aria-hidden />}
                </span>
              } />
          );
        })}
      </SettingGroup>
      <ReasonDialog open={!!pending} onClose={() => setPending(null)} icon={<Percent className="h-5 w-5" />}
        title={ask.length === 1 ? "Salvar a taxa?" : `Salvar ${ask.length} taxas?`} subtitle={ask.length === 1 ? undefined : "Um motivo vale para todas as mudanças."}
        confirmLabel={ask.length === 1 ? "Salvar taxa" : "Salvar taxas"} reason="required" presets={REASON_PRESETS.platformFees}
        confirmText={`${list}. ${scopeText}`} onSubmit={run}>
        <ul className="cfg-changes">{ask.map((c) => <li key={c.fee.id}>{feeChangeText(c)}</li>)}</ul>
        <p className="text-[13.5px] leading-relaxed text-muted-foreground">{scopeText}</p>
      </ReasonDialog>
    </>
  );
}

/** "Voltar todos ao padrão": zera as taxas próprias (inclusive as definidas por gerentes) com motivo e senha. */
export function ResetFeesDialog({ open, onClose, count: total }: { open: boolean; onClose: () => void; count: number }) {
  const qc = useQueryClient();
  return (
    <ReasonDialog open={open} onClose={onClose} icon={<RotateCcw className="h-5 w-5" />} title="Voltar todos ao padrão?"
      subtitle={`${total} ${total === 1 ? "seller com taxa própria" : "sellers com taxa própria"}`}
      confirmLabel="Voltar ao padrão" danger reason="required" presets={REASON_PRESETS.fees}
      confirmText={`Zerar as taxas próprias de ${total} ${total === 1 ? "seller" : "sellers"}: todos passam a pagar as taxas da plataforma.`}
      onSubmit={async (reason) => {
        await callRpc("admin_reset_custom_fees", { _reason: reason });
        toast.success(total === 1 ? "Taxa própria removida. O seller foi avisado." : "Taxas próprias removidas. Os sellers foram avisados.");
        await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
      }}>
      <p className="text-[14px] leading-relaxed text-foreground/90">
        {total === 1 ? "O seller" : "Os sellers"} passa{total === 1 ? "" : "m"} a pagar as taxas da plataforma e {total === 1 ? "é avisado" : "são avisados"}. Isso inclui taxas que gerentes definiram. O limite por venda próprio não muda.
      </p>
    </ReasonDialog>
  );
}
