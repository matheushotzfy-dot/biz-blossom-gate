import { useMemo, useState } from "react";
import { History } from "lucide-react";
import { DetailSheet, EmptyState, Notice, Segmented, SheetSection, useAdminShell } from "@/features/admin-ui";
import { HISTORY_TOPICS, topicMatches, whenLabel, type HistoryEntry, type HistoryTopic } from "./settingsModel";
import "./settings.css";

type Filter = "all" | HistoryTopic;

/**
 * Histórico das configurações numa ficha lateral: as mudanças de `get_admin_settings` e as de retenção
 * (`get_admin_reserve`) juntas, da mais nova para a mais antiga. Taxa em reembolso/MED e condições do cripto ainda
 * não vêm nessas funções (pedido ao coordenador): a ficha diz e leva para a Auditoria, onde tudo aparece.
 */
export function HistorySheet({ open, onClose, entries, reserveFailed }: { open: boolean; onClose: () => void; entries: HistoryEntry[]; reserveFailed?: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shell = useAdminShell();
  const shown = useMemo(() => entries.filter((e) => topicMatches(filter, e.topic)), [entries, filter]);
  return (
    <DetailSheet open={open} onClose={onClose} title="Histórico" subtitle="As últimas mudanças feitas por esta tela, com o motivo.">
      <SheetSection>
        <Segmented<Filter> label="Assunto" value={filter} onChange={setFilter} options={HISTORY_TOPICS} />
      </SheetSection>
      <SheetSection>
        {reserveFailed && <div style={{ marginBottom: 12 }}><Notice tone="warn">As mudanças de retenção não carregaram e não aparecem aqui.</Notice></div>}
        {shown.length === 0 ? (
          <EmptyState icon={History} title={entries.length === 0 ? "Nenhuma mudança feita por aqui ainda" : "Nenhuma mudança deste assunto"}
            text="As próximas aparecem nesta lista, com o motivo." />
        ) : (
          <ol className="cfg-hist">
            {shown.map((h) => (
              <li key={h.id}>
                <div className="cfg-hist-top"><b>{h.title}</b><span>{whenLabel(h.at)}{h.admin ? `, por ${h.admin}` : ""}</span></div>
                {h.detail && <p>{h.detail}</p>}
                {h.reason && <p data-soft="true">Motivo: {h.reason}</p>}
              </li>
            ))}
          </ol>
        )}
      </SheetSection>
      <SheetSection>
        <Notice tone="info" action={shell.navigate ? { label: "Abrir Auditoria", onClick: () => { onClose(); shell.navigate?.("audit"); } } : undefined}>
          Taxa em reembolso, MED e chargeback e as condições do saque em cripto ficam registradas na Auditoria.
        </Notice>
      </SheetSection>
    </DetailSheet>
  );
}
