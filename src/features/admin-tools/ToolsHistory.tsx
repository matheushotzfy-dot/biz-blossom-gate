import { History } from "lucide-react";
import { AdminButton, DataTable, EmptyState, useAdminShell, type Column } from "@/features/admin-ui";
import { TitledText } from "@/features/admin-sistema/parts";
import { dateLabel, historyEntry, type HistoryItem } from "./toolsModel";

const columns: Column<HistoryItem>[] = [
  { key: "what", header: "O quê", cell: (h) => { const e = historyEntry(h); return <TitledText title={e.title} text={e.text ?? ""} />; } },
  { key: "who", header: "Quem", card: "hide", cell: (h) => h.by ?? "Equipe" },
  { key: "at", header: "Quando", align: "end", tabular: true, card: "aside", cell: (h) => dateLabel(h.at) },
];

/** As últimas 25 pausas, notas e exportações, da mais recente para a mais antiga. O resto fica na Auditoria. */
export function ToolsHistory({ history }: { history: HistoryItem[] }) {
  const { navigate } = useAdminShell();
  return (
    <DataTable<HistoryItem>
      caption="Histórico das ferramentas"
      columns={columns}
      rows={history}
      rowKey={(h) => `${h.at}-${h.action}-${h.by ?? ""}`}
      cardMeta={(h) => <span>{h.by ?? "Equipe"}</span>}
      empty={<EmptyState icon={History} title="Nada registrado ainda" text="Pausar, liberar, exportar ou anotar aparece aqui." />}
      footer={<>
        <span className="au-pager-text">As últimas {history.length.toLocaleString("pt-BR")} ações das ferramentas</span>
        {navigate && <AdminButton size="sm" onClick={() => navigate("audit")}>Ver tudo na Auditoria</AdminButton>}
      </>}
    />
  );
}
