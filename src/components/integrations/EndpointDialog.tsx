import { useEffect, useRef, useState } from "react";
import { Check, KeyRound, ListChecks, Loader2, Send, ShieldCheck, Sparkles, Webhook } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceGrid, CopyField, DialogBody, DialogError, DialogFoot, DialogHead, FormField, dialogBox, fieldAria } from "@/components/seller-ui/form";
import { cn } from "@/lib/utils";
import { RevealWarning, useRevealGuard } from "./SecretReveal";
import { ALL_EVENTS, EVENT_GROUPS, hostOf, validateWebhookUrl } from "./webhookMeta";
import type { SaveResult } from "./KeyDialogs";
import "./integrations.css";

export interface EndpointTarget { mode: "create" | "edit"; id?: string; url?: string; events?: string[] }
export interface EndpointValues { url: string; events: string[] }
/** Ao criar, a página devolve a chave gerada e o id: o mesmo popup passa a mostrar a chave. */
export type EndpointSaveResult = SaveResult & { secret?: string; endpointId?: string };

type EventMode = "all" | "pick";
const TOTAL = ALL_EVENTS.length;

/**
 * Novo endpoint e edição. Quem nunca configurou um webhook vê para onde vai o aviso, escolhe "Todos os eventos" num
 * toque e é avisado antes de que a chave aparece uma vez; ao criar, o mesmo popup vira "Endpoint criado" com a chave
 * e o próximo passo (enviar um teste). Quem já sabe cola a URL e aperta Enter.
 */
export function EndpointDialog({ target, existingUrls, onOpenChange, onSave, onTest }: {
  target: EndpointTarget | null;
  /** URLs já usadas por outros endpoints da conta (sem a do que está sendo editado). */
  existingUrls: string[];
  onOpenChange: (open: boolean) => void;
  onSave: (values: EndpointValues) => Promise<EndpointSaveResult>;
  /** "Enviar um teste" depois de criar: a página fecha o popup e manda o teste para o endpoint novo. */
  onTest?: (endpointId: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<EventMode>("all");
  const [events, setEvents] = useState<string[]>(ALL_EVENTS);
  const [touched, setTouched] = useState({ url: false, events: false });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [created, setCreated] = useState<{ url: string; secret: string; endpointId?: string } | null>(null);
  const lock = useRef(false);
  const guard = useRevealGuard();

  useEffect(() => {
    if (!target) return;
    setUrl(target.url ?? "");
    // Endpoint sem eventos no banco recebe todos: ao editar, aparece como "Todos os eventos".
    const saved = (target.events ?? []).filter((e) => ALL_EVENTS.includes(e));
    const all = target.mode === "create" || saved.length === 0 || saved.length === TOTAL;
    setMode(all ? "all" : "pick");
    setEvents(all ? ALL_EVENTS : saved);
    setTouched({ url: false, events: false }); setBusy(false); setFailure(null); setCreated(null);
    lock.current = false; guard.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const edit = target?.mode === "edit";
  const clean = url.trim();
  const urlProblem = validateWebhookUrl(url) ?? (existingUrls.includes(clean) ? "Você já tem um endpoint com essa URL." : null);
  const chosen = mode === "all" ? ALL_EVENTS : ALL_EVENTS.filter((k) => events.includes(k));
  const noEvents = chosen.length === 0;
  const urlError = touched.url ? urlProblem : null;
  const host = !urlProblem ? hostOf(clean) : null;

  const toggle = (key: string) => { setEvents((cur) => (cur.includes(key) ? cur.filter((e) => e !== key) : [...cur, key])); setFailure(null); };
  const pickMode = (next: EventMode) => {
    setMode(next);
    // ao passar para "Escolher" a lista já vem toda marcada: é mais fácil tirar o que não quer do que lembrar o que existe
    if (next === "pick" && events.length === 0) setEvents(ALL_EVENTS);
    setFailure(null);
  };

  const close = () => onOpenChange(false);
  const requestClose = () => {
    if (busy) return;
    if (created) { guard.request(close); return; }
    close();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ url: true, events: true });
    if (urlProblem) { document.getElementById("wh-url")?.focus(); return; }
    if (noEvents || lock.current || busy) return;
    lock.current = true; setBusy(true); setFailure(null);
    try {
      const res = await onSave({ url: clean, events: chosen });
      if (!res.ok) setFailure(res.message || "Não foi possível salvar. Tente de novo.");
      else if (res.secret) setCreated({ url: clean, secret: res.secret, endpointId: res.endpointId });
    } finally { lock.current = false; setBusy(false); }
  };

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) requestClose(); }}>
      <DialogContent
        className={dialogBox(created ? "md" : "lg")}
        // com a chave na tela, clique fora não fecha (o X e o Esc passam pela confirmação)
        onInteractOutside={(e) => { if (created || busy || clean) e.preventDefault(); }}
      >
        {created ? (
          <>
            <DialogHead icon={<Check className="h-5 w-5" strokeWidth={2.6} />} title="Endpoint criado" subtitle={`Vamos avisar ${hostOf(created.url)} a cada evento.`} />
            <DialogBody>
              <SecretBody secret={created.secret} onCopied={guard.markCopied} />
              <section>
                <h3 className="mb-3 text-[14.5px] font-bold text-foreground">E agora</h3>
                <ol className="ig-steps">
                  <li>Guarde a chave no seu servidor<span>Numa variável de ambiente, como VEMPRAPAY_WEBHOOK_SECRET. Nunca no código.</span></li>
                  <li>Envie um teste<span>Chega no mesmo formato de uma venda de verdade, marcado com "test": true.</span></li>
                  <li>Confira a resposta<span>Na aba Entregas você vê o que mandamos e o que o seu servidor respondeu.</span></li>
                </ol>
              </section>
            </DialogBody>
            {guard.warn && <RevealWarning what="a chave de assinatura" />}
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => guard.request(close)}>{guard.warn ? "Fechar mesmo assim" : "Concluir"}</button>
              {onTest && created.endpointId && (
                <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[180px]" onClick={() => guard.request(() => onTest(created.endpointId!))}>
                  <Send className="h-4 w-4" />Enviar um teste
                </button>
              )}
            </DialogFoot>
          </>
        ) : (
          <>
            <DialogHead
              icon={<Webhook className="h-5 w-5" />}
              title={edit ? "Editar endpoint" : "Novo endpoint"}
              subtitle={edit ? "As mudanças valem para os próximos eventos." : "Avisamos o seu servidor a cada venda, reembolso ou saque."}
            />
            <form onSubmit={(e) => { void submit(e); }} noValidate className="flex min-h-0 flex-1 flex-col">
              <DialogBody>
                <FormField
                  id="wh-url" label="URL do seu servidor" error={urlError}
                  hint={host ? <>Vamos enviar um POST para <strong className="font-semibold text-foreground">{host}</strong>. Resposta 2xx conta como entregue.</> : "Precisa começar com https:// e abrir pela internet. Serve também Zapier, Make e n8n."}
                >
                  <input
                    {...fieldAria("wh-url", urlError, true)} type="url" inputMode="url" autoComplete="off" spellCheck={false} autoFocus={!edit}
                    className="vp-field font-mono !text-[14px]" value={url} placeholder="https://seusite.com/webhooks"
                    onChange={(e) => { setUrl(e.target.value); setFailure(null); }}
                    onBlur={() => { if (clean) setTouched((t) => ({ ...t, url: true })); }}
                  />
                </FormField>

                <section>
                  <h3 className="mb-2.5 text-[13.5px] font-semibold text-foreground">Quais eventos enviar</h3>
                  <ChoiceGrid<EventMode>
                    label="Quais eventos enviar" value={mode} onChange={pickMode}
                    options={[
                      { value: "all", label: "Todos os eventos", description: `Os ${TOTAL}, de pagamentos a saques.`, icon: Sparkles },
                      { value: "pick", label: "Escolher", description: mode === "pick" ? `${chosen.length} de ${TOTAL} marcados` : "Só os que você marcar.", icon: ListChecks },
                    ]}
                  />
                  {mode === "pick" && (
                    <div className="mt-4 space-y-4">
                      {EVENT_GROUPS.map((g) => (
                        <div key={g.label} role="group" aria-label={g.label}>
                          <p className="mb-2 text-[13px] font-semibold text-muted-foreground">{g.label}</p>
                          <div className="ig-checks">
                            {g.events.map((ev) => {
                              const on = events.includes(ev.key);
                              return (
                                <button key={ev.key} type="button" role="checkbox" aria-checked={on} className="ig-check" onClick={() => toggle(ev.key)}>
                                  <span aria-hidden className="ig-box"><Check strokeWidth={3.2} /></span>
                                  <span className="min-w-0">
                                    <span className="block text-[14px] font-semibold leading-tight text-foreground">{ev.label}</span>
                                    <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">{ev.hint}</span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                      {touched.events && noEvents && <p role="alert" className="text-[12.5px] font-medium text-destructive">Escolha pelo menos um evento.</p>}
                    </div>
                  )}
                </section>

                {!edit && (
                  <p className="ig-note" data-tone="brand">
                    <KeyRound aria-hidden />
                    <span>Ao criar, mostramos a <strong>chave de assinatura</strong> uma única vez. Com ela o seu servidor confere que o aviso veio da Vemprapay.</span>
                  </p>
                )}
              </DialogBody>
              {failure && <DialogError>{failure}</DialogError>}
              <DialogFoot>
                <button type="button" className="vp-ghost !h-12 justify-center" onClick={close} disabled={busy}>Cancelar</button>
                <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[170px]" disabled={busy}>
                  {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{edit ? "Salvando…" : "Criando…"}</> : edit ? "Salvar endpoint" : "Criar endpoint"}
                </button>
              </DialogFoot>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A chave de assinatura inteira, com o aviso de que ela só aparece agora. */
function SecretBody({ secret, onCopied, rotated = false }: { secret: string; onCopied: () => void; rotated?: boolean }) {
  return (
    <section className="space-y-3">
      <p className="ig-note" data-tone="warning">
        <ShieldCheck aria-hidden />
        <span>
          {rotated
            ? <><strong>A chave anterior parou de valer agora.</strong> Coloque esta no seu servidor antes dos próximos eventos, senão a conferência da assinatura falha.</>
            : <><strong>Copie agora.</strong> A chave só aparece inteira desta vez. Se perder, dá para gerar outra nas configurações do endpoint.</>}
        </span>
      </p>
      <div>
        <span className="ig-label" aria-hidden>Chave de assinatura</span>
        <CopyField label="Chave de assinatura" value={secret} copiedLabel="Copiada" onCopied={onCopied} valueClassName="font-mono !text-[13px] !font-medium" autoFocus />
      </div>
    </section>
  );
}

export interface RevealedSecret { url: string; secret: string; rotated: boolean }

/** Chave gerada de novo ("Gerar nova"): aparece inteira só aqui; depois a tela mostra só o começo. */
export function WebhookSecretDialog({ value, onClose, onTest }: { value: RevealedSecret | null; onClose: () => void; /** Fecha e já manda um teste. */ onTest?: () => void }) {
  const guard = useRevealGuard();
  useEffect(() => { if (value) guard.reset(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [value]);
  return (
    <Dialog open={!!value} onOpenChange={(o) => { if (!o) guard.request(onClose); }}>
      <DialogContent className={dialogBox("md")} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHead icon={<KeyRound className="h-5 w-5" />} title={value?.rotated ? "Nova chave de assinatura" : "Chave de assinatura"} subtitle={value ? hostOf(value.url) : undefined} />
        <DialogBody>{value && <SecretBody secret={value.secret} onCopied={guard.markCopied} rotated={value.rotated} />}</DialogBody>
        {guard.warn && <RevealWarning what="a chave de assinatura" />}
        <DialogFoot>
          <button type="button" className={cn("!h-12 justify-center", onTest ? "vp-ghost" : "vp-cta sm:min-w-[170px]")} onClick={() => guard.request(onClose)}>{guard.warn ? "Fechar mesmo assim" : "Já guardei a chave"}</button>
          {onTest && <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[170px]" onClick={() => guard.request(onTest)}><Send className="h-4 w-4" />Enviar um teste</button>}
        </DialogFoot>
      </DialogContent>
    </Dialog>
  );
}
