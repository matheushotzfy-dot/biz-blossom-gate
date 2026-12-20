import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Clock, Copy, Lightbulb, Loader2, RefreshCw, Send, X } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogFoot, DialogHead, dialogBox, type DialogTone } from "@/components/seller-ui/form";
import { StatusPill } from "@/components/seller-ui/tx";
import { cn } from "@/lib/utils";
import { dateTimeLabel } from "./intMeta";
import { useDeliveryDetail } from "./useWebhookFeed";
import { appDeliveryOutcome, appSkipReason } from "./appCatalog";
import {
  DELIVERY_META, attemptsLabel, deliveryHint, deliveryKind, deliveryOutcome, eventLabel, formatJson, isStuck, isTestDelivery, retryIn,
  type DeliveryKind, type DeliveryRow,
} from "./webhookMeta";
import "./integrations.css";

const HEAD: Record<DeliveryKind, { icon: ReactNode; tone: DialogTone }> = {
  success: { icon: <Check className="h-5 w-5" strokeWidth={2.6} />, tone: "brand" },
  exhausted: { icon: <X className="h-5 w-5" strokeWidth={2.6} />, tone: "danger" },
  retrying: { icon: <RefreshCw className="h-5 w-5" />, tone: "warning" },
  queued: { icon: <Clock className="h-5 w-5" />, tone: "warning" },
  sending: { icon: <Send className="h-5 w-5" />, tone: "warning" },
};

/** Botão pequeno de copiar que confirma no próprio botão (sem toast por cima do popup). */
function CopyLink({ text, label, children = "Copiar" }: { text: string; label: string; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setDone(false), 1800); } catch { /* sem permissão: o texto continua selecionável */ }
  };
  return (
    <button type="button" className="ig-link" onClick={() => { void copy(); }} aria-label={`${done ? "Copiado" : "Copiar"}: ${label}`}>
      {done ? <Check aria-hidden strokeWidth={2.6} /> : <Copy aria-hidden />}{done ? "Copiado" : children}
    </button>
  );
}

export interface DeliveryDialogProps {
  /** A entrega aberta. A página passa a linha mais recente da lista, então o popup acompanha a entrega ao vivo. */
  delivery: DeliveryRow | null;
  /** Para onde foi: o domínio do endpoint ou o nome da conexão. */
  target: string;
  source: "webhook" | "app";
  onClose: () => void;
  onResend?: (d: DeliveryRow) => void;
  resending?: boolean;
  /** Por que não dá para reenviar agora (endpoint pausado). */
  resendBlocked?: string | null;
}

/**
 * Uma entrega, inteira: o que aconteceu e o que fazer, as tentativas, o que enviamos e o que o destino respondeu.
 * Serve para webhooks e para apps (os textos mudam pelo `source`).
 */
export function DeliveryDialog({ delivery, target, source, onClose, onResend, resending = false, resendBlocked }: DeliveryDialogProps) {
  // segura a última entrega durante a animação de fechar
  const held = useRef<DeliveryRow | null>(null);
  if (delivery) held.current = delivery;
  const d = delivery ?? held.current;
  const q = useDeliveryDetail(delivery?.id ?? null, delivery?.status ?? "", delivery?.attempt ?? 0, source === "app" ? "app_deliveries" : "webhook_deliveries");

  if (!d) return <Dialog open={false}><DialogContent className="hidden" /></Dialog>;

  const kind = deliveryKind(d);
  const meta = DELIVERY_META[kind];
  const who = source === "app" ? "o app" : "o seu servidor";
  const skip = source === "app" && kind === "success" ? appSkipReason(q.data?.response_body) : null;
  const outcome = isStuck(d) ? "Está demorando mais que o normal. Costuma sair em até 1 minuto." : source === "app" ? appDeliveryOutcome(d) : deliveryOutcome(d);
  const hint = source === "webhook" ? deliveryHint(d) : null;
  const payload = q.data ? formatJson(q.data.payload) : "";
  const canResend = !!onResend && (kind === "success" || kind === "exhausted");
  const when = kind === "success" ? (d.delivered_at ? dateTimeLabel(d.delivered_at) : "Entregue")
    : kind === "retrying" ? `Próxima tentativa ${retryIn(d.next_retry_at)}`
    : kind === "exhausted" ? "Sem novas tentativas" : "Sai em até 1 minuto";
  const head = HEAD[kind];

  let code: ReactNode;
  if (skip) code = <span className="ig-verdict-code" data-empty="true">Nada enviado</span>;
  else if (d.response_status) code = <span className="ig-verdict-code">{d.response_status}</span>;
  else code = <span className="ig-verdict-code" data-empty="true">{kind === "queued" ? "Na fila" : kind === "sending" ? "Enviando" : "Sem resposta"}</span>;

  return (
    <Dialog open={!!delivery} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={dialogBox("xl")}>
        <DialogHead icon={head.icon} tone={head.tone} title={eventLabel(d.event)} subtitle={`Para ${target}`} />
        <DialogBody>
          <div className="ig-verdict" data-kind={skip ? "skipped" : kind} role="status" aria-live="polite">
            {code}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill label={skip ? "Pulada" : meta.label} tone={skip ? "idle" : meta.tone} />
                {isTestDelivery(d) && <span className="rounded-full bg-card px-2.5 py-0.5 text-[12px] font-bold text-muted-foreground">Teste</span>}
              </div>
              <p className="mt-1.5 text-[14px] leading-snug text-foreground">{skip ?? outcome}</p>
            </div>
          </div>

          {hint && <p className="ig-note" data-tone="brand"><Lightbulb aria-hidden /><span>{hint}</span></p>}

          <dl className="ig-facts">
            <div><dt>Tentativas</dt><dd>{attemptsLabel(d)}</dd></div>
            <div><dt>Criada em</dt><dd>{dateTimeLabel(d.created_at)}</dd></div>
            <div><dt>{kind === "success" ? "Entregue em" : "Próximo passo"}</dt><dd>{when}</dd></div>
            <div className="col-span-2 sm:col-span-3">
              <dt>ID da entrega</dt>
              <dd className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-[13px] font-medium">{d.id}</span>
                <CopyLink text={d.id} label="ID da entrega" />
              </dd>
            </div>
          </dl>

          {source === "webhook" && (
            <section>
              <h3 className="mb-2 text-[14px] font-bold text-foreground">Cabeçalhos para conferir</h3>
              <dl className="grid grid-cols-[minmax(0,1fr)] gap-y-1.5 text-[13px] sm:grid-cols-[200px_minmax(0,1fr)]">
                <dt className="font-mono font-semibold text-foreground">X-Venxpay-Event</dt><dd className="mb-1.5 font-mono text-muted-foreground sm:mb-0">{d.event}</dd>
                <dt className="font-mono font-semibold text-foreground">X-Venxpay-Delivery</dt><dd className="break-all font-mono text-muted-foreground">{d.id}</dd>
              </dl>
              <p className="mt-2 text-[12.5px] leading-snug text-muted-foreground">O ID é o mesmo em todas as tentativas e nos reenvios: use para ignorar repetidos.</p>
            </section>
          )}

          <section className="min-w-0">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="text-[14px] font-bold text-foreground">O que enviamos</h3>
              {payload && <CopyLink text={payload} label="Dados enviados" />}
            </div>
            {q.isError ? <p role="alert" className="ig-note" data-tone="danger"><X aria-hidden /><span>Não foi possível carregar os dados desta entrega. Feche e abra de novo.</span></p>
              : !q.data ? <div className="vp-skel h-32 !rounded-[16px]" aria-busy="true" />
              : <pre tabIndex={0} aria-label="Dados enviados" className="ig-code">{payload}</pre>}
          </section>

          {!skip && (
            <section className="min-w-0">
              <h3 className="mb-2 text-[14px] font-bold text-foreground">O que {who} respondeu</h3>
              {q.data?.response_body
                ? <pre tabIndex={0} aria-label="Resposta" className="ig-code" data-wrap="true">{q.data.response_body}</pre>
                : q.data ? <p className="text-[13.5px] text-muted-foreground">{d.response_status ? "A resposta veio sem conteúdo." : kind === "queued" || kind === "sending" ? "Ainda não houve resposta." : "Não chegou resposta nenhuma."}</p>
                : null}
            </section>
          )}
        </DialogBody>
        <DialogFoot lead={canResend && resendBlocked ? <p className="text-[13px] leading-snug text-muted-foreground">{resendBlocked}</p> : undefined}>
          <button type="button" className={cn("!h-12 justify-center", canResend ? "vp-ghost" : "vp-cta sm:min-w-[140px]")} onClick={onClose}>Fechar</button>
          {canResend && (
            <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[150px]" disabled={resending || !!resendBlocked} onClick={() => onResend!(d)}>
              {resending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RefreshCw className="h-4 w-4" />}{resending ? "Reenviando…" : "Reenviar"}
            </button>
          )}
        </DialogFoot>
      </DialogContent>
    </Dialog>
  );
}
