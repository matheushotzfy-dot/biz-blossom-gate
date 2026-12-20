import { useState } from "react";
import { Check, ChevronRight, Clock, RefreshCw, Send, X, type LucideIcon } from "lucide-react";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { cn } from "@/lib/utils";
import { ago, dateTimeLabel } from "./intMeta";
import {
  DELIVERY_META, deliveryKind, deliveryOutcome, eventLabel, isStuck, isTestDelivery,
  type DeliveryKind, type DeliveryRow, type WebhookRow,
} from "./webhookMeta";

type StatusFilter = "all" | "failed" | "open" | "success";
const PAGE = 20;

const GLYPH: Record<DeliveryKind, { Icon: LucideIcon; tone: string }> = {
  success: { Icon: Check, tone: "bg-accent text-accent-foreground" },
  queued: { Icon: Clock, tone: "bg-warning/15 text-warning" },
  sending: { Icon: Send, tone: "bg-warning/15 text-warning" },
  retrying: { Icon: RefreshCw, tone: "bg-warning/15 text-warning" },
  exhausted: { Icon: X, tone: "bg-destructive/15 text-destructive" },
};

const isOpenKind = (k: DeliveryKind) => k === "queued" || k === "sending" || k === "retrying";

export interface DeliveryLogProps {
  rows: DeliveryRow[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  endpoint: WebhookRow;
  /** Abre a entrega no popup (o que enviamos, o que o servidor respondeu, o que fazer e Reenviar). */
  onOpen: (d: DeliveryRow) => void;
  /** Entrega aberta no popup agora, para a linha ficar marcada. */
  openId?: string | null;
  trackedId: string | null;
  limit: number;
  onLoadMore: () => void;
  onTest: () => void;
}

/** Histórico do endpoint aberto. Cada linha abre a entrega num popup. */
export function DeliveryLog(p: DeliveryLogProps) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [shown, setShown] = useState(PAGE);

  if (p.error) {
    return (
      <div className="px-5 py-10 text-center sm:px-7">
        <p className="text-[15px] font-bold text-foreground">Não foi possível carregar as entregas</p>
        <p className="mt-1 text-[13.5px] text-muted-foreground">Confira sua conexão e tente de novo.</p>
        <button type="button" className="vp-ghost mt-4" onClick={p.onRetry}>Tentar de novo</button>
      </div>
    );
  }
  if (p.loading) {
    return <div className="space-y-2 px-5 py-5 sm:px-7" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <div key={i} className="vp-skel h-14 !rounded-[16px]" />)}</div>;
  }
  if (p.rows.length === 0) {
    return (
      <div className="px-5 py-12 text-center sm:px-7">
        <p className="text-[16px] font-bold text-foreground">Nenhuma entrega ainda</p>
        <p className="mx-auto mt-1 max-w-[46ch] text-[14px] leading-relaxed text-muted-foreground">
          Envie um teste para ver, aqui mesmo, o que o seu servidor recebe e o que ele responde. Quando houver uma venda, ela aparece nesta lista.
        </p>
        {p.endpoint.is_active
          ? <button type="button" className="vp-cta mt-5" onClick={p.onTest}><Send className="h-4 w-4" />Enviar teste</button>
          : <p className="mt-4 text-[13.5px] font-medium text-muted-foreground">Reative o endpoint para receber eventos e enviar testes.</p>}
      </div>
    );
  }

  // As contagens só aparecem quando a lista inteira já foi lida: com mais entregas no banco, "Todas 50" parecia o total.
  const complete = p.rows.length < p.limit;
  const counts = { all: p.rows.length, failed: 0, open: 0, success: 0 };
  for (const r of p.rows) { const k = deliveryKind(r); if (k === "exhausted") counts.failed++; else if (isOpenKind(k)) counts.open++; else counts.success++; }
  const filtered = p.rows.filter((r) => {
    const k = deliveryKind(r);
    return status === "all" || (status === "failed" && k === "exhausted") || (status === "open" && isOpenKind(k)) || (status === "success" && k === "success");
  });
  const visible = filtered.slice(0, shown);
  const canLoadMore = !complete;
  // com filtro também: as que faltam podem estar nas entregas ainda não lidas
  const hasMore = filtered.length > shown || canLoadMore;

  return (
    <div>
      <div className="px-5 pb-3 pt-5 sm:px-7">
        <FilterPills<StatusFilter>
          label="Filtrar entregas" value={status} onChange={(v) => { setStatus(v); setShown(PAGE); }}
          options={[
            { value: "all", label: "Todas", count: complete ? counts.all : undefined },
            { value: "failed", label: "Falharam", count: complete ? counts.failed : undefined },
            { value: "open", label: "Em andamento", count: complete ? counts.open : undefined },
            { value: "success", label: "Entregues", count: complete ? counts.success : undefined },
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="px-5 pb-8 pt-4 text-center sm:px-7">
          <p className="text-[14px] text-muted-foreground">{canLoadMore ? "Nenhuma entrega nesse filtro entre as mais recentes." : "Nenhuma entrega nesse filtro."}</p>
          <button type="button" className="mt-2 text-[13.5px] font-semibold text-primary hover:underline" onClick={() => setStatus("all")}>Ver todas</button>
        </div>
      ) : (
        <ul className="border-t border-border">
          {visible.map((d) => (
            <Row key={d.id} d={d} open={p.openId === d.id} tracked={p.trackedId === d.id} onOpen={() => p.onOpen(d)} />
          ))}
        </ul>
      )}

      {hasMore && (
        <div className="border-t border-border px-5 py-4 text-center sm:px-7">
          <button type="button" className="vp-ghost !h-10" onClick={() => { if (filtered.length <= shown + PAGE && canLoadMore) p.onLoadMore(); setShown((n) => n + PAGE); }}>Mostrar mais</button>
        </div>
      )}
    </div>
  );
}

function Row({ d, open, tracked, onOpen }: { d: DeliveryRow; open: boolean; tracked: boolean; onOpen: () => void }) {
  const kind = deliveryKind(d);
  const { Icon, tone } = GLYPH[kind];
  const test = isTestDelivery(d);
  const outcome = isStuck(d) ? "Está demorando mais que o normal. Costuma sair em até 1 minuto." : deliveryOutcome(d);
  return (
    <li id={`dl-${d.id}`} className={cn("border-t border-border first:border-t-0", (tracked || open) && "bg-accent/40")}>
      <button
        type="button" onClick={onOpen} aria-haspopup="dialog"
        aria-label={`${eventLabel(d.event)}${test ? ", teste" : ""}, ${DELIVERY_META[kind].label}, ${ago(d.created_at)}. Ver a entrega`}
        className="grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 px-5 py-3.5 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none sm:px-7 md:grid-cols-[28px_minmax(0,1.2fr)_minmax(0,1.7fr)_84px_16px] motion-reduce:transition-none"
      >
        <span aria-hidden className={cn("grid h-7 w-7 place-items-center rounded-full", tone)}><Icon className="h-3.5 w-3.5" strokeWidth={2.6} /></span>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-[14.5px] font-bold text-foreground">{eventLabel(d.event)}</span>
            {test && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[12px] font-bold text-muted-foreground">Teste</span>}
          </span>
          <span className="block truncate font-mono text-[12px] text-muted-foreground">{d.event}</span>
        </span>
        <span className="col-start-3 row-start-1 flex items-center gap-2 justify-self-end md:col-start-4">
          <span className="text-[12.5px] text-muted-foreground" title={dateTimeLabel(d.created_at)}>{ago(d.created_at)}</span>
          <ChevronRight aria-hidden className="h-4 w-4 text-muted-foreground md:hidden" />
        </span>
        <span className="col-span-3 col-start-1 pl-[42px] text-[13.5px] leading-snug text-muted-foreground md:col-span-1 md:col-start-3 md:row-start-1 md:pl-0">{outcome}</span>
        <span aria-hidden className="hidden md:col-start-5 md:row-start-1 md:block"><ChevronRight className="h-4 w-4 text-muted-foreground" /></span>
      </button>
    </li>
  );
}
