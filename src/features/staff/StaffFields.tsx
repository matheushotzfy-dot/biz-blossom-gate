import "./staffAdmin.css";
import { Switch } from "@/components/ui/switch";
import { parseAmount, parsePercent } from "@/features/admin-withdrawals/withdrawalsModel";
import { PERMISSION_REQUIRES, STAFF_LIMIT_MAX, STAFF_PERMISSIONS, staffPermissionGroup, staffPermissionLabel, togglePermission, type StaffFeeLimits } from "./staffPolicy";
import type { StaffRole } from "./staffModel";

export type LimitsDraft = Record<keyof StaffFeeLimits, string>;
const LIMIT_FIELDS: { key: keyof StaffFeeLimits; label: string; unit: string; percent: boolean }[] = [
  { key: "min_transaction_percentage", label: "Percentual mínimo", unit: "%", percent: true },
  { key: "min_transaction_fixed", label: "Valor fixo mínimo", unit: "R$", percent: false },
  { key: "min_withdrawal_fee", label: "Taxa de saque mínima", unit: "R$", percent: false },
];

const decimal = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2, useGrouping: false });
export const limitsDraft = (l: StaffFeeLimits): LimitsDraft => ({
  min_transaction_percentage: decimal(l.min_transaction_percentage), min_transaction_fixed: decimal(l.min_transaction_fixed), min_withdrawal_fee: decimal(l.min_withdrawal_fee),
});

/** Lê os três pisos digitados ("1,50" e "1.50" valem; "1.500" não). */
export function parseLimitsDraft(d: LimitsDraft): { value: StaffFeeLimits; errors: Partial<Record<keyof StaffFeeLimits, string>> } {
  const errors: Partial<Record<keyof StaffFeeLimits, string>> = {};
  const value = {} as StaffFeeLimits;
  for (const f of LIMIT_FIELDS) {
    const n = f.percent ? parsePercent(d[f.key]) : parseAmount(d[f.key]);
    if (n === null || n > STAFF_LIMIT_MAX[f.key]) errors[f.key] = f.percent ? "De 0 a 100%, com até 2 casas." : "Valor em reais, com até 2 casas.";
    value[f.key] = n ?? 0;
  }
  return { value, errors };
}

/** Os três pisos de taxa: o menor valor que a conta pode cobrar ao mudar as taxas de um seller. */
export function LimitsFields({ idPrefix, value, onChange, errors, disabled }: {
  idPrefix: string; value: LimitsDraft; onChange: (v: LimitsDraft) => void; errors: Partial<Record<keyof StaffFeeLimits, string>>; disabled?: boolean;
}) {
  return (
    <fieldset className="ae-stack" style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }} disabled={disabled} aria-labelledby={`${idPrefix}-limits-title`}>
      <div>
        <p className="ae-label" id={`${idPrefix}-limits-title`}>Pisos de taxa por seller</p>
        <p className="ae-hint">O menor valor que esta conta pode cobrar ao mudar as taxas de um seller.</p>
      </div>
      <div className="ae-grid">
        {LIMIT_FIELDS.map((f) => {
          const id = `${idPrefix}-${f.key}`;
          return (
            <div key={f.key} className="ae-field">
              <label htmlFor={id}>{f.label}</label>
              <div className="ae-affix" data-side={f.percent ? "end" : "start"}>
                <input id={id} className="au-input" inputMode="decimal" value={value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })} aria-invalid={!!errors[f.key] || undefined} />
                <span aria-hidden>{f.unit}</span>
              </div>
              {errors[f.key] && <p className="ae-error" role="alert">{errors[f.key]}</p>}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

const GROUPS = [...new Set(STAFF_PERMISSIONS.map((p) => p.group))];

/** As 11 permissões, por grupo, com interruptor. Para funcionário os textos dizem "de qualquer seller". */
export function PermissionsEditor({ role, value, onChange, disabled, heading = true }: { role: "employee" | "manager" | StaffRole; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; heading?: boolean }) {
  const r = role === "manager" ? "manager" : "employee";
  // Responder chamado só vale com "Ver chamados" (regra do servidor): ligar uma liga a outra, desligar "ver" desliga "responder".
  const toggle = (key: string, on: boolean) => onChange(togglePermission(value, key, on));
  return (
    <div className="ae-perms" role="group" aria-label="Permissões">
      {heading && <p className="ae-label">Permissões <span className="ae-hint" style={{ display: "inline", fontWeight: 500 }}>({value.length} de {STAFF_PERMISSIONS.length} ligadas)</span></p>}
      {GROUPS.map((g) => (
        <div key={g} className="ae-perm-group">
          <p>{staffPermissionGroup(g, r)}</p>
          {STAFF_PERMISSIONS.filter((p) => p.group === g).map((p) => {
            const on = value.includes(p.key);
            const label = staffPermissionLabel(p, r);
            const needs = PERMISSION_REQUIRES[p.key];
            const needsLabel = needs ? STAFF_PERMISSIONS.find((x) => x.key === needs)?.label ?? needs : null;
            // Conta salva antes da regra: "responder" ligado sem "ver" não vale no servidor, e a tela diz isso.
            const broken = on && !!needs && !value.includes(needs);
            const hintId = needs ? `perm-hint-${p.key}` : undefined;
            return (
              <label key={p.key} className="ae-perm" data-on={on}>
                <span>
                  <span style={{ display: "block" }}>{label}</span>
                  {needsLabel && (
                    <span id={hintId} className="ae-hint" style={{ display: "block", color: broken ? "var(--au-bad)" : undefined }}>
                      {broken ? `Não vale sem "${needsLabel}". Ligue as duas ou desligue esta.` : `Liga junto "${needsLabel}".`}
                    </span>
                  )}
                </span>
                <Switch checked={on} disabled={disabled} aria-label={label} aria-describedby={hintId} onCheckedChange={(v) => toggle(p.key, v)} />
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}
