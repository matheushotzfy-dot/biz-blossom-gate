import { useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AdminButton, Notice, PeriodControl, Section, StatusBadge, type Tone } from "@/features/admin-ui";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import "@/features/admin-payment-links/adminLinks.css";
import { resolveRange } from "./FinancialMetricsPanel";
import { dayLabel, ymd } from "./financialMetricsModel";
import { useAuditPeriod } from "./auditPeriod";

export interface Analysis {
  risk_level: "low" | "medium" | "high" | "critical";
  summary: string;
  risks: { title: string; detail: string; severity: "low" | "medium" | "high" }[];
  next_actions: { priority: number; action: string; reason: string }[];
}
/** A função de IA recusa períodos maiores que um ano. */
export const MAX_AI_DAYS = 366;

const LEVEL: Record<Analysis["risk_level"], { label: string; tone: Tone }> = {
  low: { label: "Risco baixo", tone: "good" },
  medium: { label: "Risco médio", tone: "warn" },
  high: { label: "Risco alto", tone: "bad" },
  critical: { label: "Risco crítico", tone: "bad" },
};
const SEVERITY: Record<string, { label: string; tone: Tone }> = { high: { label: "Gravidade alta", tone: "bad" }, medium: { label: "Gravidade média", tone: "warn" }, low: { label: "Gravidade baixa", tone: "neutral" } };

/** Valida seller e período antes de gastar uma chamada de IA. */
export function validateAnalysis(seller: string, from: string, to: string): { error: string | null; s: string; e: string } {
  if (!seller) return { error: "Escolha um seller para analisar.", s: "", e: "" };
  const r = resolveRange(from, to);
  // O limite da IA (1 ano) é menor que o das métricas; vale a mensagem dele mesmo quando o período passa dos dois.
  const days = (Date.parse(`${to}T00:00:00-03:00`) - Date.parse(`${from}T00:00:00-03:00`)) / 86_400_000 + 1;
  if (days > MAX_AI_DAYS) return { error: "A análise por IA aceita no máximo 1 ano de período.", s: "", e: "" };
  return r;
}

/** Quem pede a análise escolhe seller e período; o servidor soma os fatos e a IA aponta riscos e próximas ações. */
export function SellerRiskAnalysis() {
  const period = useAuditPeriod("90d");
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<{ analysis: Analysis; seller: string; from: string; to: string } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const from = ymd(period.range.from);
  const to = ymd(period.range.to);
  const check = useMemo(() => validateAnalysis(seller?.user_id ?? "", from, to), [seller, from, to]);

  const run = async () => {
    setTouched(true);
    if (check.error || !seller) return;
    setLoading(true); setResult(null); setFailure(null);
    const { data, error } = await supabase.functions.invoke("analyze-seller-risk", { body: { sellerId: seller.user_id, from: check.s, to: check.e } });
    setLoading(false);
    if (error || !data?.success) {
      let msg = (data as { error?: string } | null)?.error;
      if (!msg && error && "context" in error) {
        try { msg = (await (error as { context: Response }).context.json())?.error; } catch { /* sem corpo */ }
      }
      setFailure(msg || "Não foi possível concluir a análise. Tente de novo em instantes.");
      toast.error("A análise não foi concluída.");
      return;
    }
    setResult({ analysis: data.analysis as Analysis, seller: seller.name, from, to });
  };

  const a = result?.analysis;
  return (
    <>
      <Notice tone="info" details={<>
        O servidor soma as vendas do período (até 2.000), os reembolsos e os chargebacks e manda para a IA junto com as disputas e os movimentos de saldo,
        cada um com o motivo escrito pela equipe ou pelo comprador (até 200 letras). Nome, e-mail e documento dos compradores não vão. Cada análise fica registrada na auditoria.
      </>}>Vão para a IA os números do período e os motivos escritos em disputas e ajustes.</Notice>

      <Section boxed title="Analisar um seller" description="Escolha o seller e o período (até 1 ano).">
        <div style={{ display: "grid", gap: 16 }}>
          <div style={{ maxWidth: 520 }}>
            <SellerPicker id="ai-seller" value={seller} onChange={(s) => { setSeller(s); setFailure(null); }} error={touched && !seller ? "Escolha um seller para analisar." : null} />
          </div>
          <div className="al-form">
            <PeriodControl range={period.range} onChange={period.onChange} compact />
            <AdminButton variant="primary" icon={Sparkles} busy={loading} onClick={() => void run()}>{loading ? "Analisando" : "Analisar com IA"}</AdminButton>
          </div>
          {touched && seller && check.error && <Notice tone="bad">{check.error}</Notice>}
          {loading && <p role="status" className="al-none">Isso pode levar até meio minuto. Não feche esta tela.</p>}
          {failure && <Notice tone="bad">{failure}</Notice>}
        </div>
      </Section>

      {result && a && (
        <Section boxed title={`Análise de ${result.seller}`} description={`De ${dayLabel(result.from)} a ${dayLabel(result.to)}`}
          action={<StatusBadge tone={(LEVEL[a.risk_level] ?? LEVEL.medium).tone}>{(LEVEL[a.risk_level] ?? LEVEL.medium).label}</StatusBadge>}>
          <div className="al-ai-result">
            <p className="al-ai-summary">{a.summary}</p>
            {a.risks.length > 0 && (
              <div>
                <h3>Riscos encontrados</h3>
                <ul className="al-risks">
                  {a.risks.map((r, i) => (
                    <li key={`${r.title}-${i}`}>
                      <span className="al-risk-head">{r.title}<StatusBadge tone={(SEVERITY[r.severity] ?? SEVERITY.medium).tone}>{(SEVERITY[r.severity] ?? SEVERITY.medium).label}</StatusBadge></span>
                      <p>{r.detail}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {a.next_actions.length > 0 && (
              <div>
                <h3>Próximas ações, em ordem de prioridade</h3>
                <ol className="al-steps">
                  {[...a.next_actions].sort((x, y) => x.priority - y.priority).map((n, i) => (
                    <li key={`${n.priority}-${i}`}><i aria-hidden>{i + 1}</i><div><b>{n.action}</b><p>{n.reason}</p></div></li>
                  ))}
                </ol>
              </div>
            )}
            <p className="al-none">A IA pode errar. Confira os números no histórico e nas métricas do seller antes de agir.</p>
          </div>
        </Section>
      )}
    </>
  );
}
