import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { FieldLabel } from "@/components/seller-ui/form";
import { Switch } from "@/components/ui/switch";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { Chip } from "@/features/admin-settings/Chip";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { RESERVE_KEY } from "./reserveApi";
import { RESERVE_METHODS, checkDraft, ruleSummary, sameRule, toDraft, type DraftErrors, type ReserveDraft, type ReserveMethod, type ReserveRule, type ReserveScope, type ReserveSeller } from "./reserveModel";

const PRESETS = ["Ajuste de risco", "Conta nova", "Histórico de disputas", "Acordo comercial"] as const;

export interface ReserveDialogState {
  /** "global" = regra da plataforma; "seller" = regra própria (com `seller` nulo o diálogo pede para escolher um). */
  target: "global" | "seller";
  seller: SellerHit | null;
  /** A regra que está valendo hoje para o alvo: preenche o formulário. */
  rule: ReserveRule;
  /** Se o seller já tem regra própria definida pela equipe (aí salvar a mesma regra não muda nada). */
  own?: boolean;
}

/** Editor da retenção de saldo: a regra geral e, se quiser, uma própria por forma de pagamento. */
export function ReserveDialog({ state, onClose, keptCount = 0, onSaved, existing }: {
  state: ReserveDialogState | null; onClose: () => void; keptCount?: number; onSaved?: () => void;
  /** Regras próprias já conhecidas: escolher um seller que já tem regra preenche o formulário com a dele, em vez de sobrescrever às cegas. */
  existing?: ReserveSeller[];
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<ReserveDraft>(() => toDraft({ general_pct: 0, general_days: 30, pix_pct: null, pix_days: null, card_pct: null, card_days: null, boleto_pct: null, boleto_days: null }));
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [scope, setScope] = useState<ReserveScope>("all");
  const [touched, setTouched] = useState(false);
  // guarda o último alvo para o texto não sumir durante a animação de fechar
  const [last, setLast] = useState<ReserveDialogState | null>(null);
  useEffect(() => { if (state) { setLast(state); setDraft(toDraft(state.rule)); setSeller(state.seller); setScope("all"); setTouched(false); } }, [state]);

  const s = state ?? last;
  const global = s?.target === "global";
  // seller escolhido na busca que já tem regra própria: o formulário passa a mostrar a regra dele
  const picked = !global && !s?.seller && seller ? existing?.find((x) => x.user_id === seller.user_id) ?? null : null;
  useEffect(() => { if (picked) setDraft(toDraft(picked)); }, [picked?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const checked = checkDraft(draft);
  const errors: DraftErrors = "errors" in checked ? checked.errors : {};
  const rule = "rule" in checked ? checked.rule : null;
  const unchanged = !!rule && !!s && (picked ? sameRule(rule, picked) : sameRule(rule, s.rule) && (global ? scope === "new" || keptCount === 0 : s.own === true));
  const problem = !global && !seller ? "Escolha o seller." : !rule ? "Corrija os campos marcados." : unchanged ? "Nada mudou na regra." : null;
  const who = global ? "da plataforma" : `de ${seller?.name ?? "seller"}`;

  const setGeneral = (k: "pct" | "days", v: string) => setDraft((d) => ({ ...d, general: { ...d.general, [k]: v } }));
  const setMethod = (m: ReserveMethod, patch: Partial<ReserveDraft["methods"][ReserveMethod]>) => setDraft((d) => ({ ...d, methods: { ...d.methods, [m]: { ...d.methods[m], ...patch } } }));

  return (
    <ReasonDialog open={!!state} onClose={onClose} icon={<ShieldCheck className="h-5 w-5" />}
      title={global ? "Retenção de saldo da plataforma" : s?.seller ? "Retenção de saldo do seller" : "Regra própria de retenção"}
      subtitle={global ? "Vale para quem não tem regra própria." : "Vale só para ele, no lugar da regra da plataforma."}
      confirmLabel="Salvar regra" reason="required" presets={PRESETS} extraProblem={problem} onTouched={() => setTouched(true)}
      confirmText={`Retenção de saldo ${who}: ${rule ? ruleSummary(rule) : ""}. Vale para as vendas feitas daqui para frente.`}
      onSubmit={async (reason) => {
        await callRpc("admin_set_reserve", { _user_id: global ? null : seller!.user_id, _rule: rule, _scope: global ? scope : null, _reason: reason });
        toast.success(global ? "Regra de retenção da plataforma salva." : `Regra de retenção de ${seller!.name} salva. O seller foi avisado.`);
        await qc.invalidateQueries({ queryKey: RESERVE_KEY });
        onSaved?.();
      }}>
      {!global && (s?.seller ? (
        <div>
          <FieldLabel>Seller</FieldLabel>
          <p className="text-[14.5px] font-bold text-foreground">{seller?.name}</p>
          {seller?.email && seller.email !== seller.name && <p className="text-[13px] text-muted-foreground">{seller.email}</p>}
        </div>
      ) : (
        <div>
          <SellerPicker id="reserve-seller" value={seller} onChange={setSeller} error={touched && !seller ? "Escolha o seller." : null} />
          {picked && <p className="mt-2 text-[13px] text-muted-foreground">Este seller já tem regra própria ({ruleSummary(picked)}). Ela aparece abaixo para você alterar.</p>}
        </div>
      ))}

      <fieldset>
        <legend className="text-[14px] font-semibold text-foreground">Regra geral</legend>
        <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">Quanto de cada venda fica retido, e por quantos dias, antes de cair no saldo. Com 0% nada fica retido.</p>
        <div className="mt-3 grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3">
          <Num id="reserve-general-pct" label="Retido (%)" value={draft.general.pct} onChange={(v) => setGeneral("pct", v)} error={touched ? errors.general_pct : undefined} decimal />
          <Num id="reserve-general-days" label="Dias" value={draft.general.days} onChange={(v) => setGeneral("days", v)} error={touched ? errors.general_days : undefined} />
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-[14px] font-semibold text-foreground">Por forma de pagamento</legend>
        <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">Cada uma segue a regra geral, a não ser que tenha a própria.</p>
        <div className="mt-3 divide-y divide-border rounded-[16px] border border-border">
          {RESERVE_METHODS.map((m) => {
            const f = draft.methods[m.id];
            return (
              <div key={m.id} className="px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold text-foreground">{m.label}</span>
                  <span className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
                    {f.own ? "Regra própria" : "Segue a geral"}
                    <Switch aria-label={`Regra própria para ${m.label}`} checked={f.own}
                      onCheckedChange={(on) => setMethod(m.id, on ? { own: true, pct: draft.general.pct, days: draft.general.days } : { own: false })} />
                  </span>
                </div>
                {f.own && (
                  <div className="mt-3 grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3">
                    <Num id={`reserve-${m.id}-pct`} label={`${m.label}: retido (%)`} value={f.pct} onChange={(v) => setMethod(m.id, { pct: v })} error={touched ? errors[`${m.id}_pct`] : undefined} decimal />
                    <Num id={`reserve-${m.id}-days`} label={`${m.label}: dias`} value={f.days} onChange={(v) => setMethod(m.id, { days: v })} error={touched ? errors[`${m.id}_days`] : undefined} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-2.5 text-[12.5px] leading-snug text-muted-foreground">No cartão a venda inteira já espera o prazo de liberação (D+N). A retenção só acrescenta algo se durar mais que esse prazo: aí, no D+N, sai o que passa da retenção.</p>
      </fieldset>

      {global && (
        <div>
          <FieldLabel>Vale para quem</FieldLabel>
          <div role="group" aria-label="Vale para quem" className="flex flex-wrap gap-2">
            <Chip active={scope === "all"} onClick={() => setScope("all")}>Todos os sellers</Chip>
            <Chip active={scope === "new"} onClick={() => setScope("new")}>Só contas novas</Chip>
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">
            {scope === "all"
              ? `Todo mundo que não tem regra própria definida pela equipe passa a seguir esta.${keptCount > 0 ? ` ${keptCount} ${keptCount === 1 ? "conta que tinha ficado" : "contas que tinham ficado"} com a regra antiga também.` : ""}`
              : "Quem já tem conta fica com a regra de hoje, guardada na conta dele. Só quem se cadastrar daqui para frente segue a nova."}
          </p>
        </div>
      )}
      {/* "Escolha o seller." já aparece embaixo da busca: aqui só o que não tem outro lugar */}
      {touched && problem && rule && (global || seller) && <p role="alert" className="text-[13px] font-medium text-destructive">{problem}</p>}
    </ReasonDialog>
  );
}

function Num({ id, label, value, onChange, error, decimal }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; decimal?: boolean }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-muted-foreground">{label}</label>
      <input id={id} className="vp-field tabular-nums" inputMode={decimal ? "decimal" : "numeric"} autoComplete="off" value={value} maxLength={6}
        onChange={(e) => onChange(decimal ? e.target.value.replace(/[^\d.,]/g, "") : e.target.value.replace(/\D/g, ""))}
        aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} />
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{error}</p>}
    </div>
  );
}
