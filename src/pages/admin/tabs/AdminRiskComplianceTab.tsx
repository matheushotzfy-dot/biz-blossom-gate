import { useCallback, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Ban } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { defaultCheckoutProcessor } from "@/features/public-checkout/processor";
import { AdminButton, AdminPage, Notice, Stat, StatRow, ViewTabs, count, type BadgeSpec } from "@/features/admin-ui";
import { AddBlacklistDialog, type BlacklistPreset } from "@/features/admin-antifraud/AddBlacklistDialog";
import { BlacklistPanel } from "@/features/admin-antifraud/BlacklistPanel";
import { RadarPanel } from "@/features/admin-antifraud/RadarPanel";
import { SecurityFindingsPanel } from "@/features/admin-antifraud/SecurityFindingsPanel";
import { TrailPanel } from "@/features/admin-antifraud/TrailPanel";
import { VelocityPanel } from "@/features/admin-antifraud/VelocityPanel";
import { RADAR_HIGH, parseOverview, pct, plural, riskError, windowLabel, type RadarWindow } from "@/features/admin-antifraud/antifraudModel";

export type RiskView = "blacklist" | "radar" | "regras" | "trilha" | "achados";
const VIEWS: RiskView[] = ["blacklist", "radar", "regras", "trilha", "achados"];
export const asRiskView = (v: string | null): RiskView => (VIEWS.includes(v as RiskView) ? (v as RiskView) : "blacklist");

/**
 * Antifraude: o que o servidor barra antes de cobrar (blacklist e regras de velocidade), quem está com chargeback
 * alto, a trilha do que já foi barrado e os achados de segurança. A visão aberta fica na URL (`?visao=`).
 */
export default function AdminRiskComplianceTab() {
  const [params, setParams] = useSearchParams();
  const view = asRiskView(params.get("visao"));
  const setView = useCallback((v: RiskView) => {
    setParams((prev) => { const next = new URLSearchParams(prev); if (v === "blacklist") next.delete("visao"); else next.set("visao", v); return next; }, { replace: true });
  }, [setParams]);
  const [days, setDays] = useState<RadarWindow>(90);
  const [block, setBlock] = useState<{ open: boolean; preset: BlacklistPreset | null }>({ open: false, preset: null });
  const openBlock = (preset: BlacklistPreset | null) => setBlock({ open: true, preset });

  const ov = useQuery({
    queryKey: ["admin-antifraud-overview", days],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_antifraud_overview" as never, { _days: days } as never);
      if (error) throw error;
      return parseOverview(data);
    },
    // trocar a janela do radar só muda "Sellers em risco": os outros números não piscam
    placeholderData: keepPreviousData,
  });
  const o = ov.data;
  const dash = ov.isError ? "Indisponível" : "Carregando";
  const rulesOff = o ? o.rules_total - o.rules_enabled : 0;

  const badge: BadgeSpec | null = !o ? (ov.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : o.sellers_high > 0 ? { tone: "bad", label: plural(o.sellers_high, "seller em risco", "sellers em risco"), pulse: true }
      : o.rules_total > 0 && rulesOff > 0 ? { tone: "warn", label: `${rulesOff} de ${o.rules_total} ${o.rules_total === 1 ? "regra desligada" : "regras desligadas"}` }
        : { tone: "good", label: "Nenhum seller em risco" };

  return (
    <AdminPage
      title="Antifraude"
      description="O que o servidor barra antes de cobrar e quem está com chargeback alto."
      badge={badge}
      actions={<AdminButton variant="primary" icon={Ban} onClick={() => openBlock(null)}>Bloquear um dado</AdminButton>}
    >
      <StatRow cols={4} label="Resumo do antifraude">
        <Stat label="Dados bloqueados" value={o ? count(o.blacklist_active) : "—"} hint={o ? "CPF, CNPJ, e-mail, IP e BIN" : dash} onClick={() => setView("blacklist")} actionLabel="Abrir a blacklist" />
        <Stat label="Regras ligadas" value={o ? `${o.rules_enabled} de ${o.rules_total}` : "—"} hint={o ? (rulesOff > 0 ? "Tem regra desligada" : "Todas ligadas") : dash}
          tone={o && rulesOff > 0 ? "warn" : "neutral"} onClick={() => setView("regras")} actionLabel="Abrir as regras de velocidade" />
        <Stat label="Barradas hoje" value={o ? count(o.blocked_today) : "—"} hint={o ? "Compras barradas desde 0h" : dash} onClick={() => setView("trilha")} actionLabel="Abrir a trilha de bloqueios" />
        <Stat label="Sellers em risco" value={o ? count(o.sellers_high) : "—"} hint={o ? `Acima de ${pct(RADAR_HIGH)} em ${windowLabel(days)}` : dash}
          tone={o && o.sellers_high > 0 ? "bad" : "neutral"} onClick={() => setView("radar")} actionLabel="Abrir o chargeback por seller" />
      </StatRow>

      {ov.isError && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void ov.refetch(), busy: ov.isFetching }}>Não foi possível carregar o resumo. {riskError(ov.error)}</Notice>}
      {!defaultCheckoutProcessor.available && (
        <Notice tone="info" details="Nenhum adquirente está configurado, então nenhuma compra passa pela blacklist nem pelas regras. Quando a cobrança for ativada, o servidor confere a blacklist e a velocidade antes de cada pagamento e o que for barrado aparece na trilha.">
          O checkout ainda não cobra ninguém: a blacklist e as regras ainda não barram compras.
        </Notice>
      )}

      <ViewTabs<RiskView> label="Partes do antifraude" value={view} onChange={setView} panelId="rk-painel" tabs={[
        { value: "blacklist", label: "Blacklist", count: o?.blacklist_active },
        { value: "radar", label: "Chargeback por seller", count: o && o.sellers_high > 0 ? o.sellers_high : null },
        { value: "regras", label: "Regras de velocidade" },
        { value: "trilha", label: "Trilha de bloqueios" },
        { value: "achados", label: "Achados de segurança" },
      ]} />

      <div id="rk-painel" role="tabpanel" aria-label="Lista" className="au-page-body">
        {view === "blacklist" && <BlacklistPanel onBlock={openBlock} />}
        {view === "radar" && <RadarPanel days={days} onDays={setDays} />}
        {view === "regras" && <VelocityPanel />}
        {view === "trilha" && <TrailPanel onBlock={openBlock} />}
        {view === "achados" && <SecurityFindingsPanel />}
      </div>

      <AddBlacklistDialog open={block.open} preset={block.preset} onClose={() => setBlock((b) => ({ ...b, open: false }))} />
    </AdminPage>
  );
}
