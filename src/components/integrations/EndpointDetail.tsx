import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Ban, BadgeCheck, Check, CircleX, Copy, KeyRound, Landmark, Loader2, Pencil, Receipt, RefreshCw, Send, ShieldAlert, Timer, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { ChoiceGrid } from "@/components/seller-ui/form";
import { dateLabel } from "./intMeta";
import { SignatureGuide } from "./SignatureGuide";
import { DEFAULT_TEST_EVENT, endpointEventLabels, hostOf, testableEvents, type EndpointHealth, type WebhookRow } from "./webhookMeta";
import "./integrations.css";

/** Copiar a URL: o botão mostra que copiou (antes dependia de uma classe do CSS do Suporte e ficava sem forma). */
function CopyUrl({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setDone(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setDone(false), 1800); } catch { /* sem permissão: a URL continua à vista */ }
  };
  return (
    <button type="button" onClick={() => { void copy(); }} className="ig-icon-btn" data-done={done} aria-label={done ? "URL copiada" : "Copiar a URL"} title={done ? "Copiada" : "Copiar a URL"}>
      {done ? <Check aria-hidden strokeWidth={2.6} /> : <Copy aria-hidden />}
    </button>
  );
}

export type EndpointTab = "deliveries" | "test" | "settings";

const EVENT_ICON: Record<string, LucideIcon> = {
  "payment.created": Receipt, "payment.approved": BadgeCheck, "payment.failed": CircleX, "payment.expired": Timer,
  "payment.refunded": Undo2, "chargeback.received": ShieldAlert, "payout.approved": Landmark, "payout.rejected": Ban,
};

const TABS: Array<{ id: EndpointTab; label: string }> = [
  { id: "deliveries", label: "Entregas" },
  { id: "test", label: "Testar" },
  { id: "settings", label: "Configurações" },
];

export interface EndpointDetailProps {
  w: WebhookRow;
  health: EndpointHealth;
  tab: EndpointTab;
  onTab: (tab: EndpointTab) => void;
  busy: boolean;
  onBack: () => void;
  onToggle: () => void;
  onTest: (event: string) => void;
  onEdit: () => void;
  onRotate: () => void;
  onDelete: () => void;
  onResendFailed: () => void;
  bulkBusy: boolean;
  /** Acompanhamento ao vivo do teste ou reenvio deste endpoint. */
  tracker?: ReactNode;
  /** Histórico de entregas. */
  children: ReactNode;
}

/**
 * O endpoint aberto em três abas. Entregas: o que chegou e o que falhou, com reenvio. Testar: escolher um
 * evento e ver o envio ao vivo. Configurações: URL, eventos, chave de assinatura, pausar e excluir.
 */
export function EndpointDetail(p: EndpointDetailProps) {
  const { w } = p;
  const events = testableEvents(w.events);
  const [event, setEvent] = useState(() => (events.some((e) => e.key === DEFAULT_TEST_EVENT) ? DEFAULT_TEST_EVENT : events[0]?.key ?? DEFAULT_TEST_EVENT));
  const picked = events.find((e) => e.key === event) ?? events[0];
  const ev = endpointEventLabels(w.events);

  return (
    <section className="vp-sheet overflow-hidden" aria-label={`Endpoint ${hostOf(w.url)}`}>
      <header className="px-5 pt-5 sm:px-7 sm:pt-6">
        <button type="button" className="mb-3 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-muted-foreground hover:text-foreground xl:hidden" onClick={p.onBack}>
          Todos os endpoints
        </button>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-[240px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="min-w-0 break-all text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-foreground">{hostOf(w.url)}</h2>
              <span className="wh-tag" data-kind={p.health.kind}><i aria-hidden />{p.health.label}</span>
            </div>
            <p className="mt-1.5 flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 break-all font-mono text-[12.5px] text-muted-foreground">{w.url}</span>
              <CopyUrl url={w.url} />
            </p>
          </div>
          <label className="flex shrink-0 cursor-pointer items-center gap-2.5 rounded-full bg-muted/60 py-1.5 pl-2 pr-4 text-[13.5px] font-semibold text-foreground">
            <Switch checked={w.is_active} disabled={p.busy} onCheckedChange={p.onToggle} aria-label={w.is_active ? "Pausar o endpoint" : "Reativar o endpoint"} />
            {w.is_active ? "Recebendo eventos" : "Pausado"}
          </label>
        </div>

        <div role="tablist" aria-label="Seções do endpoint" className="wh-tabs mt-5">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" id={`wh-tab-${t.id}`} aria-selected={p.tab === t.id} aria-controls={`wh-panel-${t.id}`} onClick={() => p.onTab(t.id)}>
              {t.label}{t.id === "deliveries" && p.health.failed > 0 && <span className="wh-tab-count">{p.health.failed}</span>}
            </button>
          ))}
        </div>
      </header>

      {p.tab === "deliveries" && (
        <div role="tabpanel" id="wh-panel-deliveries" aria-labelledby="wh-tab-deliveries">
          {p.tracker && <div className="px-5 pt-5 sm:px-7">{p.tracker}</div>}
          {p.health.failed > 0 && w.is_active && (
            <div className="mx-5 mt-5 flex flex-wrap items-center gap-3 rounded-[18px] bg-destructive/10 px-4 py-3 sm:mx-7">
              <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-destructive" />
              <p className="min-w-0 flex-1 text-[13.5px] leading-snug text-foreground">
                <span className="font-bold">{p.health.failed === 1 ? "1 entrega não chegou" : `${p.health.failed} entregas não chegaram`}.</span> Abra uma para ver o motivo; depois de corrigir o servidor, reenvie.
              </p>
              <button type="button" className="vp-ghost !h-10 shrink-0" disabled={p.bulkBusy} onClick={p.onResendFailed}>
                {p.bulkBusy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RefreshCw className="h-4 w-4" />}
                {p.health.failed === 1 ? "Reenviar" : "Reenviar todas"}
              </button>
            </div>
          )}
          {p.children}
        </div>
      )}

      {p.tab === "test" && (
        <div role="tabpanel" id="wh-panel-test" aria-labelledby="wh-tab-test" className="px-5 pb-6 pt-5 sm:px-7">
          {p.tracker && <div className="mb-5">{p.tracker}</div>}
          <p className="max-w-[60ch] text-[14px] leading-relaxed text-muted-foreground">
            Escolha um evento e envie. O teste chega no mesmo formato do evento real, com <span className="font-mono text-[13px]">"test": true</span> no corpo, e você acompanha aqui se o servidor respondeu.
          </p>
          {!w.is_active ? (
            <p className="mt-4 rounded-[16px] bg-muted/70 px-4 py-3 text-[13.5px] font-medium text-foreground">Reative o endpoint para enviar testes.</p>
          ) : (
            <>
              <ChoiceGrid<string>
                label="Evento do teste" value={picked?.key ?? DEFAULT_TEST_EVENT} onChange={setEvent} className="mt-4"
                options={events.map((e) => ({ value: e.key, label: e.label, description: e.hint, icon: EVENT_ICON[e.key] ?? Send }))}
              />
              <button type="button" className="vp-cta mt-5" disabled={p.busy} onClick={() => p.onTest(picked?.key ?? DEFAULT_TEST_EVENT)}>
                {p.busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <Send className="h-4 w-4" />}Enviar teste de {picked?.label.toLowerCase()}
              </button>
            </>
          )}
        </div>
      )}

      {p.tab === "settings" && (
        <div role="tabpanel" id="wh-panel-settings" aria-labelledby="wh-tab-settings" className="px-5 pb-6 pt-2 sm:px-7">
          <dl className="divide-y divide-border">
            <div className="wh-row">
              <dt>URL</dt>
              <dd><span className="break-all font-mono text-[13px]">{w.url}</span></dd>
              <button type="button" className="wh-row-action" onClick={p.onEdit}><Pencil className="h-3.5 w-3.5" />Editar</button>
            </div>
            <div className="wh-row">
              <dt>Eventos</dt>
              <dd>{ev.all ? "Todos os eventos" : <span className="flex flex-wrap gap-1.5">{ev.labels.map((l) => <span key={l} className="wh-chip">{l}</span>)}</span>}</dd>
              <button type="button" className="wh-row-action" onClick={p.onEdit}><Pencil className="h-3.5 w-3.5" />Editar</button>
            </div>
            <div className="wh-row">
              <dt>Chave de assinatura</dt>
              <dd>{w.secret_masked ? <span className="font-mono text-[13px]">{w.secret_masked}</span> : "Guardada com segurança"}<span className="mt-0.5 block text-[12.5px] text-muted-foreground">Ela aparece inteira só quando é gerada.</span></dd>
              <button type="button" className="wh-row-action" onClick={p.onRotate}><KeyRound className="h-3.5 w-3.5" />Gerar nova</button>
            </div>
            <div className="wh-row">
              <dt>Criado em</dt>
              <dd>{dateLabel(w.created_at)}</dd>
            </div>
          </dl>

          <div className="mt-6"><SignatureGuide flat /></div>

          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-[18px] bg-destructive/[0.06] px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-bold text-foreground">Excluir endpoint</p>
              <p className="text-[12.5px] text-muted-foreground">Para de receber eventos e o histórico de entregas é apagado.</p>
            </div>
            <button type="button" className="vp-ghost !h-10 !text-destructive" onClick={p.onDelete}><Trash2 className="h-4 w-4" />Excluir</button>
          </div>
        </div>
      )}
    </section>
  );
}
