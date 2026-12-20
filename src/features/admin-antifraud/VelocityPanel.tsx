import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Zap } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Switch } from "@/components/ui/switch";
import { ChoiceGrid, FormField } from "@/components/seller-ui/form";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { AdminButton, DataTable, DetailSheet, EmptyState, Notice, SheetSection, StatusBadge, useLastValue, type Column } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import {
  draftDirty, draftFromRule, fmtWindow, hasThreshold, parseRules, riskError, ruleLimit, ruleSentence, ruleTitle, validateDraft,
  type RuleAction, type RuleDraft, type RuleValue, type VelocityRule,
} from "./antifraudModel";
import "./risk.css";

const ACTIONS: { value: RuleAction; label: string; hint: string }[] = [
  { value: "block", label: "Barrar a compra", hint: "O comprador não consegue pagar." },
  { value: "flag", label: "Só registrar", hint: "A compra passa e fica na trilha." },
];

/** Regras de velocidade: uma linha por regra; os campos e o interruptor ficam na ficha, que salva com a senha. */
export function VelocityPanel() {
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["admin-velocity-rules"],
    queryFn: async () => {
      // leitura direta continua permitida ao admin; a escrita só por `admin_update_velocity_rule`
      const { data, error } = await supabase.from("velocity_rules").select("*").order("created_at", { ascending: true });
      if (error) throw error;
      return parseRules(data);
    },
  });
  const rules = q.data ?? [];
  const open = openId ? rules.find((r) => r.id === openId) ?? null : null;

  const columns: Column<VelocityRule>[] = [
    { key: "rule", header: "Regra", cell: (r) => <span className="rk-two"><b>{ruleTitle(r)}</b><span>{ruleSentence(r)}</span></span> },
    { key: "state", header: "Situação", card: "hide", cell: (r) => <StatusBadge tone={r.is_enabled ? "good" : "neutral"}>{r.is_enabled ? "Ligada" : "Desligada"}</StatusBadge> },
    { key: "action", header: "Quando dispara", cell: (r) => (r.action === "block" ? "Barra a compra" : "Só registra") },
    { key: "limit", header: "Limite", align: "end", tabular: true, card: "aside", cell: (r) => ruleLimit(r) },
    { key: "act", header: "", align: "end", cell: (r) => <AdminButton size="sm" onClick={() => setOpenId(r.id)} aria-label={`Editar a regra ${ruleTitle(r)}`}>Editar</AdminButton> },
  ];

  return (
    <>
      <DataTable<VelocityRule>
        caption="Regras de velocidade"
        columns={columns}
        rows={rules}
        rowKey={(r) => r.id}
        onRowClick={(r) => setOpenId(r.id)}
        rowLabel={(r) => `Abrir a regra ${ruleTitle(r)}`}
        cardMeta={(r) => <StatusBadge tone={r.is_enabled ? "good" : "neutral"}>{r.is_enabled ? "Ligada" : "Desligada"}</StatusBadge>}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar as regras.", text: riskError(q.error), onRetry: () => void q.refetch() } : null}
        empty={<EmptyState icon={Zap} title="Nenhuma regra cadastrada" text="As regras de velocidade são criadas pelo banco de dados; hoje não há nenhuma." />}
      />
      <RuleSheet rule={open} onClose={() => setOpenId(null)} />
    </>
  );
}

function RuleSheet({ rule: live, onClose }: { rule: VelocityRule | null; onClose: () => void }) {
  const rule = useLastValue(live);
  const qc = useQueryClient();
  const sensitive = useSensitiveConfirm();
  const [draft, setDraft] = useState<RuleDraft | null>(rule ? draftFromRule(rule) : null);
  const [touched, setTouched] = useState(false);
  // abre limpo a cada regra e volta ao salvo quando o servidor devolve a regra nova
  useEffect(() => { if (live) { setDraft(draftFromRule(live)); setTouched(false); } }, [live?.id, live?.is_enabled, live?.max_attempts, live?.time_window_minutes, live?.threshold_amount, live?.action]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: async ({ r, v }: { r: VelocityRule; v: RuleValue }) => {
      const { error } = await supabase.rpc("admin_update_velocity_rule" as never, { _id: r.id, _enabled: v.enabled, _max_attempts: v.max, _window_minutes: v.window, _threshold: v.threshold, _action: v.action } as never);
      if (error) throw error;
    },
    onSuccess: (_d, { v }) => {
      // a auditoria (antes e depois) é gravada pela própria RPC
      toast.success(v.enabled ? "Regra salva e ligada." : "Regra salva e desligada.");
      void qc.invalidateQueries({ queryKey: ["admin-velocity-rules"] });
      void qc.invalidateQueries({ queryKey: ["admin-antifraud-overview"] });
    },
    onError: (e) => toast.error("Não foi possível salvar. A regra continua como estava.", { description: friendlyError(e, "Tente de novo em instantes.") }),
  });

  if (!rule || !draft) return null;
  const set = (patch: Partial<RuleDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const dirty = draftDirty(rule, draft);
  const check = validateDraft(rule, draft);
  const preview = check.value
    ? ruleSentence({ rule_type: rule.rule_type, max_attempts: check.value.max, time_window_minutes: check.value.window, threshold_amount: check.value.threshold, action: check.value.action })
    : ruleSentence(rule);
  const error = touched ? check.error : null;
  const title = ruleTitle(rule);

  const onSave = () => {
    setTouched(true);
    if (!check.value) return;
    const v = check.value;
    const lines = [`${title}: ${v.enabled ? "ligada" : "desligada"}.`, ruleSentence({ rule_type: rule.rule_type, max_attempts: v.max, time_window_minutes: v.window, threshold_amount: v.threshold, action: v.action })];
    sensitive.confirm(lines.join(" "), async () => { await save.mutateAsync({ r: rule, v }).catch(() => undefined); });
  };

  return (
    <DetailSheet open={!!live} onClose={onClose} title={title} subtitle={`Salva hoje: ${ruleLimit(rule)}, ${rule.action === "block" ? "barra a compra" : "só registra"}`}
      badge={{ tone: rule.is_enabled ? "good" : "neutral", label: rule.is_enabled ? "Ligada" : "Desligada" }}
      footer={<>
        {dirty && <AdminButton variant="quiet" disabled={save.isPending} onClick={() => { setDraft(draftFromRule(rule)); setTouched(false); }}>Descartar</AdminButton>}
        <AdminButton variant="primary" busy={save.isPending} disabled={!dirty} onClick={onSave}>{save.isPending ? "Salvando" : "Salvar alterações"}</AdminButton>
      </>}>
      {dirty && <div className="rk-gap"><Notice tone="info">Alterações não salvas. A regra só muda depois de salvar com a sua senha.</Notice></div>}
      <SheetSection title="Situação">
        <label className="rk-switch">
          <span><b>{draft.enabled ? "Ligada" : "Desligada"}</b><span>{draft.enabled === rule.is_enabled ? "Como está salva hoje." : draft.enabled ? "Vai ligar ao salvar." : "Vai desligar ao salvar."}</span></span>
          <Switch checked={draft.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label={`${title}: ligar ou desligar`} />
        </label>
      </SheetSection>
      <SheetSection title="Limite">
        <div className="rk-fields">
          <FormField id={`${rule.id}-max`} label="Tentativas permitidas" hint="A tentativa seguinte é a que cai na regra.">
            <input id={`${rule.id}-max`} className="vp-field" inputMode="numeric" autoComplete="off" value={draft.max} onChange={(e) => set({ max: e.target.value })} aria-describedby={`${rule.id}-max-msg`} />
          </FormField>
          <FormField id={`${rule.id}-win`} label="Janela, em minutos" hint={/^\d+$/.test(draft.window.trim()) ? `Igual a ${fmtWindow(Number(draft.window))}.` : "Só números."}>
            <input id={`${rule.id}-win`} className="vp-field" inputMode="numeric" autoComplete="off" value={draft.window} onChange={(e) => set({ window: e.target.value })} aria-describedby={`${rule.id}-win-msg`} />
          </FormField>
          {hasThreshold(rule) && (
            <div className="rk-full">
              <FormField id={`${rule.id}-thr`} label="Valor mínimo por compra (R$)" hint="Vazio conta todas as compras, de qualquer valor.">
                <input id={`${rule.id}-thr`} className="vp-field" inputMode="decimal" autoComplete="off" value={draft.threshold} onChange={(e) => set({ threshold: e.target.value })} aria-describedby={`${rule.id}-thr-msg`} />
              </FormField>
            </div>
          )}
        </div>
      </SheetSection>
      <SheetSection title="Quando a regra dispara">
        <ChoiceGrid<RuleAction> label="Quando a regra dispara" columns={2} value={draft.action} onChange={(v) => set({ action: v })}
          options={ACTIONS.map((a) => ({ value: a.value, label: a.label, description: a.hint }))} />
        <p className="rk-preview"><small>Como vai ficar</small>{preview}</p>
        {error && <p role="alert" className="rk-meta" style={{ color: "var(--au-bad)", fontWeight: 600 }}>{error}</p>}
      </SheetSection>
      {sensitive.dialog}
    </DetailSheet>
  );
}
