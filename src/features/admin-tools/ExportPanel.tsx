import { useEffect, useRef, useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { AdminButton, DataTable, Notice, type Column } from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { TitledText } from "@/features/admin-sistema/parts";
import { friendlyError } from "@/lib/friendlyError";
import { ExportTooBig, downloadCsv, runExport, useRefreshTools } from "./toolsApi";
import { EXPORT_COPY, EXPORT_KINDS, fileName, periodProblem, periodText, plural, toCsv, type ExportKind, type Period } from "./toolsModel";

interface Running { kind: ExportKind; done: number; total: number }

/**
 * Exporta pelo servidor, página por página, com o período do cabeçalho da tela.
 * Pede a senha de novo e cada exportação fica na auditoria; sem CPF nem telefone de cliente.
 */
export function ExportPanel({ period, exports30d }: { period: Period; exports30d: number | null }) {
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const refresh = useRefreshTools();
  const [running, setRunning] = useState<Running | null>(null);
  const [error, setError] = useState<{ kind: ExportKind; text: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const problem = periodProblem(period);

  const start = (kind: ExportKind) => {
    setError(null);
    const copy = EXPORT_COPY[kind];
    const what = copy.usesPeriod ? `${copy.plural} de ${periodText(period)}` : copy.plural;
    sensitive.confirm(`Exportar ${what} em CSV. A exportação fica registrada na auditoria.`, async () => {
      setRunning({ kind, done: 0, total: 0 });
      try {
        const { rows, total } = await runExport(kind, copy.usesPeriod ? period : null, (done, tot) => { if (alive.current) setRunning({ kind, done, total: tot }); }, () => !alive.current);
        if (rows.length === 0) { toast.info(`Nenhuma linha para exportar${copy.usesPeriod ? " neste período" : ""}.`); return; }
        downloadCsv(fileName(kind, period.from, period.to), toCsv(kind, rows));
        toast.success(`${plural(rows.length, "linha exportada", "linhas exportadas")}${rows.length !== total ? ` (de ${total.toLocaleString("pt-BR")})` : ""}.`);
      } catch (e) {
        if (alive.current) setError({ kind, text: e instanceof ExportTooBig ? e.message : friendlyError(e, "Não foi possível exportar. Nenhum arquivo foi baixado.") });
      } finally {
        if (alive.current) setRunning(null);
        refresh();
      }
    });
  };

  const columns: Column<ExportKind>[] = [
    { key: "what", header: "Dados", cell: (k) => <TitledText title={EXPORT_COPY[k].title} text={EXPORT_COPY[k].description} /> },
    { key: "range", header: "Período", tabular: true, card: "aside", cell: (k) => (EXPORT_COPY[k].usesPeriod ? periodText(period) : "Todas as contas") },
    {
      key: "act", header: "", align: "end",
      cell: (k) => (
        <AdminButton size="sm" icon={FileDown} busy={running?.kind === k} disabled={!!running || (EXPORT_COPY[k].usesPeriod && !!problem)} onClick={() => start(k)}
          aria-label={`Baixar CSV de ${EXPORT_COPY[k].title.toLowerCase()}`}>
          {running?.kind === k ? "Exportando" : "Baixar CSV"}
        </AdminButton>
      ),
    },
  ];

  return (
    <>
      {!problem && (
        <Notice tone="info">
          Transações e saques saem do período escolhido no alto da tela, {periodText(period)}.{exports30d !== null ? ` ${plural(exports30d, "exportação", "exportações")} nos últimos 30 dias.` : ""}
        </Notice>
      )}
      {problem && <Notice tone="warn">{problem}</Notice>}
      {running && (
        <Notice tone="info">
          <span className="sis-progress">{running.total > 0 ? `Exportando ${EXPORT_COPY[running.kind].plural}: ${running.done.toLocaleString("pt-BR")} de ${running.total.toLocaleString("pt-BR")} linhas.` : "Preparando a exportação."}</span> Não saia desta tela até o arquivo baixar.
        </Notice>
      )}
      {error && <Notice tone="bad">{error.text}</Notice>}
      <DataTable<ExportKind> caption="Exportações disponíveis" columns={columns} rows={EXPORT_KINDS} rowKey={(k) => k} />
      {sensitive.dialog}
    </>
  );
}
