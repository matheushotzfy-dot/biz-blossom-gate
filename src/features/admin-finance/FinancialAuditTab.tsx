import { useState } from "react";
import { Download } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { AdminButton, AdminPage, ViewTabs } from "@/features/admin-ui";
import { FinancialHistoryPanel, useFinancialHistory } from "./FinancialHistoryPanel";
import { SellerRiskAnalysis } from "./SellerRiskAnalysis";
import { FinancialPermissionsCard } from "./FinancialPermissionsCard";

type View = "history" | "ai" | "perms";

/**
 * Auditoria financeira: o histórico das ações que mexem no dinheiro dos sellers (padrão), a análise de risco por IA
 * e as permissões financeiras por cargo. As três ficam aqui como abas porque o menu do admin é um só.
 * `profiles` não é mais usado (a busca de seller vai ao servidor); a prop fica para a casca não mudar.
 */
export default function FinancialAuditTab(_props: { profiles?: Tables<"profiles">[] }) {
  const [view, setView] = useState<View>("history");
  const h = useFinancialHistory();

  return (
    <AdminPage
      title="Auditoria financeira"
      description="Ajustes de saldo, reembolsos, chargebacks e disputas: quem fez, quando e por quê."
      actions={view === "history"
        ? <AdminButton variant="primary" icon={Download} busy={h.exporting} disabled={!!h.range.error || h.q.isError || !h.q.data || h.total === 0} onClick={() => void h.exportCsv()}>{h.exporting ? "Exportando" : "Exportar CSV"}</AdminButton>
        : null}
    >
      <ViewTabs<View> label="Partes da auditoria" value={view} onChange={setView} panelId="fa-painel" tabs={[
        { value: "history", label: "Histórico" },
        { value: "ai", label: "Análise de risco por IA" },
        { value: "perms", label: "Permissões por cargo" },
      ]} />
      <div id="fa-painel" role="tabpanel" aria-label={view === "history" ? "Histórico" : view === "ai" ? "Análise de risco por IA" : "Permissões por cargo"} style={{ display: "grid", gap: 20, gridTemplateColumns: "minmax(0, 1fr)" }}>
        {view === "history" && <FinancialHistoryPanel h={h} />}
        {view === "ai" && <SellerRiskAnalysis />}
        {view === "perms" && <FinancialPermissionsCard />}
      </div>
    </AdminPage>
  );
}
