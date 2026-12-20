import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AdminPage, ErrorState, Notice, SkeletonRows, ViewTabs } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { ExportPanel } from "./ExportPanel";
import { NotesPanel } from "./NotesPanel";
import { PausePanel } from "./PausePanel";
import { ToolsHistory } from "./ToolsHistory";
import { OVERVIEW_KEY, callRpc, useRefreshTools } from "./toolsApi";
import { heroStatus, parseTools, type Period } from "./toolsModel";

type View = "export" | "notes" | "history";

/** Ferramentas de emergência e de apoio da equipe: pausar pagamentos e saques, exportar dados e anotar sobre sellers. Só administrador. */
export default function ToolsCenter({ dateRange }: { isAdmin?: boolean; dateRange: Period }) {
  const refresh = useRefreshTools();
  const [view, setView] = useState<View>("export");
  const q = useQuery({
    queryKey: [...OVERVIEW_KEY],
    queryFn: async () => parseTools(await callRpc("get_admin_tools")),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  // outra pessoa da equipe pausou ou liberou: atualiza, mas espera a rajada passar
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(timer); timer = setTimeout(refresh, 800); };
    const ch = supabase.channel(uniqueChannelName("admin-tools-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "platform_settings" }, bump)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "seller_notes" }, bump)
      .subscribe();
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data = q.data;
  // dado antigo na tela com a leitura nova falhando: a tela diz, e não afirma "Tudo liberado"
  const failed = q.isError && !q.isFetching;
  const stale = !!data && failed;

  return (
    <AdminPage
      title="Ferramentas"
      description="Pausas de emergência, exportação de dados e notas internas sobre sellers."
      badge={heroStatus(data, failed)}
    >
      {!data ? (
        failed
          ? <ErrorState title="Não foi possível carregar as ferramentas." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
          : <SkeletonRows rows={3} label="Carregando as ferramentas" />
      ) : (
        <>
          {stale && (
            <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>
              Não foi possível atualizar. O que aparece aqui é de {fmtDateTime(new Date(q.dataUpdatedAt).toISOString())} e pode ter mudado.
            </Notice>
          )}
          <PausePanel data={data} onChanged={refresh} />

          <ViewTabs<View> label="Ferramentas" value={view} onChange={setView} panelId="tools-painel"
            tabs={[{ value: "export", label: "Exportar" }, { value: "notes", label: "Notas", count: data.program.notes }, { value: "history", label: "Histórico", count: data.history.length }]} />

          <div id="tools-painel" role="tabpanel" aria-label={view === "export" ? "Exportar" : view === "notes" ? "Notas" : "Histórico"} style={{ display: "grid", gap: 20 }}>
            {view === "export" && <ExportPanel period={dateRange} exports30d={data.program.exports30d} />}
            {view === "notes" && <NotesPanel />}
            {view === "history" && <ToolsHistory history={data.history} />}
          </div>
        </>
      )}
    </AdminPage>
  );
}
