import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { ago } from "./intMeta";
import type { PulseMap } from "./useWebhookFeed";
import { endpointHealth, eventsSummary, hostOf, pathOf, type WebhookRow } from "./webhookMeta";

/** Os endpoints, um cartão por endpoint: endereço, situação numa etiqueta, quantas entregas deram certo e os eventos. */
export function EndpointList({ rows, pulses, selectedId, onSelect }: {
  rows: WebhookRow[]; pulses: PulseMap | undefined; selectedId: string | null; onSelect: (id: string) => void;
}) {
  return (
    <ul aria-label="Seus endpoints" className="space-y-2">
      {rows.map((w) => {
        const list = pulses?.[w.id];
        const h = endpointHealth(list, w.is_active);
        const last = list?.[0];
        return (
          <li key={w.id}>
            <button type="button" className="wh-card" aria-current={w.id === selectedId} onClick={() => onSelect(w.id)}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-foreground">{hostOf(w.url)}</span>
                  <span className="wh-tag" data-kind={h.kind}><i aria-hidden />{h.label}</span>
                </span>
                <span className="mt-0.5 block truncate font-mono text-[12.5px] text-muted-foreground" title={w.url}>{pathOf(w.url) || "/"}</span>
                <span className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-muted-foreground">
                  <span className={cn(h.kind === "failing" && "font-semibold text-destructive")}>{list ? h.detail : "Carregando entregas"}</span>
                  <span>{eventsSummary(w.events)}</span>
                  {last && <span>Última {ago(last.created_at)}</span>}
                </span>
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground xl:hidden" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
