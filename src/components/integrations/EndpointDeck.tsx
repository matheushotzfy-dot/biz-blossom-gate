import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { ago } from "./intMeta";
import type { PulseMap } from "./useWebhookFeed";
import { hostOf, pathOf, pulseSummary, type DeliveryRow, type WebhookRow } from "./webhookMeta";

/** Situação das últimas entregas num ponto só: vermelho se a mais recente falhou de vez, amarelo se ainda tenta, verde se entregou. */
function health(list: Array<Pick<DeliveryRow, "status" | "attempt">> | undefined, active: boolean): { dot: string; label: string } {
  if (!active) return { dot: "bg-muted-foreground/40", label: "Pausado" };
  const last = list?.[0];
  if (!last) return { dot: "bg-muted-foreground/40", label: "Sem entregas ainda" };
  if (last.status === "success") return { dot: "bg-primary", label: "Entregando" };
  if (last.status === "exhausted") return { dot: "bg-destructive", label: "Última entrega falhou" };
  return { dot: "bg-warning", label: "Tentando entregar" };
}

/** Lista dos endpoints: uma linha por endpoint, com a situação e o botão de criar outro. */
export function EndpointDeck({ rows, pulses, selectedId, onSelect, onCreate }: {
  rows: WebhookRow[]; pulses: PulseMap | undefined; selectedId: string | null; onSelect: (id: string) => void;
  /** Sem ele o botão de criar não aparece (limite de endpoints atingido). */
  onCreate?: () => void;
}) {
  return (
    <section className="vp-sheet overflow-hidden" aria-label="Seus endpoints">
      <div className="flex items-center justify-between gap-3 px-5 py-4">
        <h2 className="text-[16px] font-extrabold tracking-[-0.01em] text-foreground">Endpoints</h2>
        {onCreate && <button type="button" className="vp-cta !h-10 !px-4 text-[13.5px]" onClick={onCreate}><Plus className="h-4 w-4" strokeWidth={2.4} />Novo endpoint</button>}
      </div>
      <ul aria-label="Endpoints" className="border-t border-border">
        {rows.map((w) => {
          const list = pulses?.[w.id];
          const last = list?.[0];
          const on = w.id === selectedId;
          const h = health(list, w.is_active);
          return (
            <li key={w.id} className="border-b border-border last:border-b-0">
              <button
                type="button" onClick={() => onSelect(w.id)} aria-pressed={on}
                className={cn("relative block w-full px-5 py-3.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary motion-reduce:transition-none", on && "bg-accent/60 hover:bg-accent/60")}
              >
                {on && <span aria-hidden className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-primary" />}
                <span className="flex items-center gap-2.5">
                  <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", h.dot)} />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-bold text-foreground">{hostOf(w.url)}</span>
                  {last && <span className="shrink-0 text-[12.5px] text-muted-foreground">{ago(last.created_at)}</span>}
                </span>
                <span className="mt-0.5 block truncate pl-[18px] font-mono text-[12.5px] text-muted-foreground" title={w.url}>{pathOf(w.url) || "Raiz do domínio"}</span>
                <span className="mt-1 block truncate pl-[18px] text-[12.5px] text-muted-foreground">
                  {h.label}{w.is_active && list && list.length > 0 ? `: ${pulseSummary(list, undefined, false)}` : !list ? ": carregando" : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
