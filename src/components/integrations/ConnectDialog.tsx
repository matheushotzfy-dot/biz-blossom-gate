import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Eye, EyeOff, FlaskConical, ListChecks, Loader2, LockKeyhole, Pencil } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, FieldHint, dialogBox, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { cn } from "@/lib/utils";
import { APP_EVENTS, DARK_LOGO_APPS, appEventLabel, validateConnection, type AppConnection, type AppDef, type AppField } from "./appCatalog";
import { ProductPicker, type ProductOption } from "./ProductPicker";
import type { SaveResult } from "./KeyDialogs";
import "./integrations.css";

export type { ProductOption } from "./ProductPicker";
export interface ConnectTarget { app: AppDef; connection?: AppConnection }
export interface ConnectSave { fields: Record<string, string>; productId: string | null; events: string[] }
/** Ao criar, a página devolve o id da conexão nova: o popup mostra "Conectado" e o próximo passo. */
export type ConnectSaveResult = SaveResult & { connectionId?: string };

type StepId = "account" | "product" | "events" | "messages" | "invoice";
interface StepDef { id: StepId; name: string; title: string; hint: string; keys: string[] }

const isSecret = (f: AppField) => f.target === "api_key" || f.kind === "secret";

/** Os passos que este app tem, na ordem. Cada um sabe quais campos são dele, para validar só o que está na tela. */
export function connectSteps(app: AppDef, events: string[]): StepDef[] {
  const account = app.fields.filter((f) => !f.group);
  const messages = app.fields.filter((f) => f.group === "messages" && f.event && events.includes(f.event));
  const invoice = app.fields.filter((f) => f.group === "invoice" || f.group === "address");
  const addressRequired = app.fields.some((f) => f.group === "address" && f.required);
  const steps: StepDef[] = [];
  if (account.length > 0) steps.push({ id: "account", name: "Conta", title: `Dados da sua conta no ${app.name}`, hint: `Copie do painel do ${app.name} e cole aqui.`, keys: account.map((f) => f.key) });
  steps.push({ id: "product", name: "Produto", title: "De qual produto vêm as vendas", hint: "Só as vendas do produto escolhido são enviadas para este app.", keys: [] });
  if (app.events.length > 0) steps.push({ id: "events", name: "Quando enviar", title: "Quando avisar o app", hint: "Marque os acontecimentos que interessam.", keys: ["events"] });
  if (messages.length > 0) steps.push({ id: "messages", name: "Mensagens", title: "O texto de cada aviso", hint: "Em branco, vai a mensagem que aparece no campo. Use {nome}, {produto} e {valor} para trocar pelos dados da venda.", keys: messages.map((f) => f.key) });
  if (invoice.length > 0) steps.push({ id: "invoice", name: "Dados da nota", title: "Dados da nota", hint: addressRequired ? "A nota precisa de um endereço. Quando a venda não traz o do comprador, usamos este." : "Opcional. Quando a venda não traz o endereço do comprador, usamos este.", keys: invoice.map((f) => f.key) });
  return steps;
}

/**
 * Conectar (ou editar) um app em passos: conta, produto, quando enviar e, se o app pedir, mensagens e dados da nota.
 * Trilho de passos à esquerda no computador e numa faixa no celular. Segredo já salvo aparece como "Salvo" com
 * "Trocar" (em branco mantém o salvo). Ao criar, o popup vira "Conectado" com o próximo passo da política do app.
 */
export function ConnectDialog({ target, products, siblings, onOpenChange, onSave, onTest, onActivity }: {
  target: ConnectTarget | null;
  products: ProductOption[];
  /** Outras conexões ativas do mesmo app (sem a que está sendo editada). */
  siblings: AppConnection[];
  onOpenChange: (open: boolean) => void;
  onSave: (values: ConnectSave) => Promise<ConnectSaveResult>;
  /** Depois de conectar: abrir o teste da conexão nova. */
  onTest?: (connectionId: string) => void;
  /** Depois de conectar (app sem teste): ver a atividade da conexão nova. */
  onActivity?: (connectionId: string) => void;
}) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [product, setProduct] = useState("all");
  const [events, setEvents] = useState<string[]>([]);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [replacing, setReplacing] = useState<Record<string, boolean>>({});
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [doneId, setDoneId] = useState<string | null>(null);
  const lock = useRef(false);
  const dirty = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const app = target?.app;
  const conn = target?.connection;
  const editing = !!conn;

  useEffect(() => {
    if (!target) return;
    const { app: a, connection: c } = target;
    const init: Record<string, string> = {};
    for (const f of a.fields) {
      if (f.target === "api_url" && c?.api_url) init[f.key] = c.api_url;
      if (f.target === "config" && c?.config && c.config[f.key] != null) init[f.key] = String(c.config[f.key]);
    }
    setFields(init); setShown({}); setReplacing({}); setTouched({}); setBusy(false); setFailure(null); setStep(0); setReached(0); setDoneId(null);
    setProduct(c?.product_id ?? "all");
    setEvents(c ? (c.events ?? []).filter((e) => a.events.includes(e)) : a.events);
    lock.current = false; dirty.current = false;
  }, [target]);

  const errors = useMemo(() => (app ? validateConnection(app, { fields, productId: product, events }, editing) : {}), [app, fields, product, events, editing]);
  const steps = useMemo(() => (app ? connectSteps(app, events) : []), [app, events]);
  const taken = useMemo(() => new Set(siblings.map((s) => s.product_id ?? "all")), [siblings]);

  if (!app) return <Dialog open={false}><DialogContent className="hidden" /></Dialog>;

  const current = steps[Math.min(step, steps.length - 1)];
  const index = steps.indexOf(current);
  const last = index === steps.length - 1;
  const stepHasError = (s: StepDef) => s.keys.some((k) => errors[k]);
  const overlap = siblings.some((s) => s.product_id === null || product === "all" || s.product_id === product);
  const allOn = app.events.every((e) => events.includes(e));
  const productName = product === "all" ? "Todos os produtos" : products.find((p) => p.id === product)?.name ?? "Produto removido";
  const mode = app.test?.mode;

  const change = () => { dirty.current = true; setFailure(null); };
  const set = (k: string, v: string) => { setFields((cur) => ({ ...cur, [k]: v })); change(); };
  const toggle = (k: string) => { setEvents((cur) => (cur.includes(k) ? cur.filter((e) => e !== k) : [...cur, k])); change(); };
  const go = (i: number) => { setStep(i); setReached((r) => Math.max(r, i)); setFailure(null); bodyRef.current?.scrollTo?.({ top: 0 }); };

  /** O que o passo já tem, em poucas palavras, para o trilho. */
  const summary = (s: StepDef): string => {
    if (s.id === "product") return productName;
    if (s.id === "events") return events.length === 0 ? "Nenhum marcado" : `${events.length} ${events.length === 1 ? "acontecimento" : "acontecimentos"}`;
    if (s.id === "account") return stepHasError(s) ? "Falta preencher" : editing ? "Chave salva" : "Preenchida";
    if (s.id === "messages") return s.keys.some((k) => (fields[k] ?? "").trim()) ? "Texto próprio" : "Texto padrão";
    return stepHasError(s) ? "Falta preencher" : s.keys.some((k) => (fields[k] ?? "").trim()) ? "Preenchidos" : "Opcional";
  };

  const focusFirstError = () => window.requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || lock.current) return;
    setTouched((t) => ({ ...t, [current.id]: true }));
    if (stepHasError(current)) { focusFirstError(); return; }
    if (!last) { go(index + 1); return; }
    // Último passo: se sobrou erro em algum anterior (edição pulando passos), leva a pessoa até ele.
    const broken = steps.findIndex(stepHasError);
    if (broken >= 0) { setTouched((t) => ({ ...t, [steps[broken].id]: true })); go(broken); focusFirstError(); return; }
    lock.current = true; setBusy(true); setFailure(null);
    try {
      const res = await onSave({ fields, productId: product === "all" ? null : product, events: APP_EVENTS.map((x) => x.key).filter((k) => events.includes(k)) });
      if (!res.ok) setFailure(res.message || "Não foi possível salvar. Tente de novo.");
      else if (res.connectionId) { dirty.current = false; setDoneId(res.connectionId); }
    } finally { lock.current = false; setBusy(false); }
  };

  /** O que já está salvo num segredo (editar): mostrado no lugar do campo vazio. */
  const savedValue = (f: AppField): string | null => {
    if (!editing) return null;
    if (f.target === "api_key") return conn?.api_key_masked || (conn?.has_api_key ? "guardada" : null);
    if (f.target === "webhook_url") return conn?.webhook_url || null;
    return null;
  };

  const renderField = (f: AppField) => {
    const secret = isSecret(f);
    const err = touched[current.id] ? errors[f.key] : undefined;
    const id = `app-${f.key}`;
    const saved = secret ? savedValue(f) : null;
    const describedBy = err || saved || f.help ? `${id}-hint` : undefined;
    const showSaved = !!saved && !replacing[f.key];
    const label = (
      <div className="mb-2 flex items-baseline gap-1.5">
        {showSaved ? <span id={`${id}-label`} className="text-[13.5px] font-semibold text-foreground">{f.label}</span> : <label htmlFor={id} className="text-[13.5px] font-semibold text-foreground">{f.label}</label>}
        {!f.required && <span className="text-[12.5px] font-medium text-muted-foreground">opcional</span>}
      </div>
    );

    if (showSaved) {
      return (
        <div key={f.key} className={cn("min-w-0", f.half ? "col-span-1" : "col-span-2")}>
          {label}
          <div className="ig-saved">
            <LockKeyhole aria-hidden />
            <span className="ig-saved-value"><span className="font-mono">{saved}</span><small>Salva e criptografada. Continua valendo se você não trocar.</small></span>
            <button type="button" aria-label={`Trocar ${f.label}`} className="vp-ghost !h-10 shrink-0 !px-4" onClick={() => { setReplacing((r) => ({ ...r, [f.key]: true })); window.requestAnimationFrame(() => document.getElementById(id)?.focus()); }}>
              <Pencil className="h-4 w-4" />Trocar
            </button>
          </div>
        </div>
      );
    }

    return (
      <div key={f.key} className={cn("min-w-0", f.half ? "col-span-1" : "col-span-2")}>
        {label}
        {f.kind === "textarea" ? (
          <textarea id={id} className="vp-field resize-none !text-[14px] leading-snug" rows={3} maxLength={1000} value={fields[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)}
            placeholder={f.placeholder} aria-invalid={err ? true : undefined} aria-describedby={describedBy} />
        ) : (
          <div className="relative">
            {/* token não é senha: `type="text"` com os caracteres escondidos só na tela, para o gerenciador de senhas não oferecer salvar */}
            <input id={id} className={cn("vp-field", (secret || f.kind === "id" || f.kind === "url") && "font-mono !text-[13.5px]", secret && "!pr-12", secret && !shown[f.key] && "ig-masked")}
              type="text" autoComplete="off" spellCheck={false} autoCapitalize="off" data-1p-ignore data-lpignore="true" data-bwignore="true" data-form-type="other"
              inputMode={f.kind === "cep" ? "numeric" : undefined} maxLength={f.kind === "uf" ? 2 : f.kind === "cep" ? 9 : 500}
              value={fields[f.key] ?? ""} onChange={(e) => set(f.key, f.kind === "uf" ? e.target.value.toUpperCase() : e.target.value)}
              placeholder={saved ? "Cole a nova" : f.placeholder} aria-invalid={err ? true : undefined} aria-describedby={describedBy} />
            {secret && (
              <button type="button" onClick={() => setShown((s) => ({ ...s, [f.key]: !s[f.key] }))} aria-label={shown[f.key] ? `Ocultar ${f.label}` : `Mostrar ${f.label}`} className="ig-peek">
                {shown[f.key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            )}
          </div>
        )}
        {err ? <p id={`${id}-hint`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{err}</p>
          : saved ? (
            <p id={`${id}-hint`} className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">
              Em branco, continua a salva ({saved}).{" "}
              <button type="button" className="font-semibold text-primary hover:underline" onClick={() => { setReplacing((r) => ({ ...r, [f.key]: false })); set(f.key, ""); }}>Manter a salva</button>
            </p>
          )
          : f.help ? (current.id === "account"
            ? <p id={`${id}-hint`} className="cx-where"><span>Onde encontro</span>{f.help}</p>
            : <FieldHint><span id={`${id}-hint`}>{f.help}</span></FieldHint>) : null}
      </div>
    );
  };

  const fieldsOf = (s: StepDef) => app.fields.filter((f) => s.keys.includes(f.key));
  const close = () => onOpenChange(false);
  const headClass = cn("ig-head-logo", DARK_LOGO_APPS.has(app.id) && "ig-head-dark");
  const logo = <img src={app.logo} alt="" width={48} height={32} />;

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) close(); }}>
      <DialogContent
        className={dialogBox(doneId ? "md" : "wide")}
        onOpenAutoFocus={(e) => {
          focusWithoutKeyboard(e);
          if (e.defaultPrevented) return;
          // no computador o foco vai para o primeiro campo, não para o trilho de passos
          const field = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-connect-form] .ig-stage :is(input, textarea)");
          if (field) { e.preventDefault(); field.focus(); }
        }}
        onInteractOutside={(e) => { if (busy || (dirty.current && !doneId)) e.preventDefault(); }}
      >
        {doneId ? (
          <>
            <DialogHead className={headClass} icon={logo} title={`${app.name} conectado`} subtitle={`${productName}, ${events.length === app.events.length ? "todos os eventos" : events.map(appEventLabel).join(", ").toLowerCase()}`} />
            <DialogBody>
              {mode === "blocked" ? (
                <section className="space-y-3">
                  <h3 className="text-[14.5px] font-bold text-foreground">Como conferir</h3>
                  <p className="text-[14px] leading-relaxed text-muted-foreground">{app.test?.note}</p>
                  <ol className="ig-steps">
                    <li>Espere a primeira venda do produto<span>O aviso sai em até 1 minuto depois do evento.</span></li>
                    <li>Abra a atividade da conexão<span>Cada envio aparece com a resposta do {app.name}.</span></li>
                  </ol>
                </section>
              ) : (
                <section className="space-y-3">
                  <h3 className="text-[14.5px] font-bold text-foreground">Teste agora</h3>
                  <p className="ig-note" data-tone={mode === "safe" ? "brand" : "warning"}><FlaskConical aria-hidden /><span>{app.test?.note}</span></p>
                </section>
              )}
            </DialogBody>
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" onClick={close}>Concluir</button>
              {mode === "blocked"
                ? onActivity && <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[160px]" onClick={() => onActivity(doneId)}><ListChecks className="h-4 w-4" />Ver atividade</button>
                : onTest && <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[160px]" onClick={() => onTest(doneId)}><FlaskConical className="h-4 w-4" />Enviar um teste</button>}
            </DialogFoot>
          </>
        ) : (
          <>
            <DialogHead className={headClass} icon={logo} title={editing ? `Editar ${app.name}` : `Conectar ${app.name}`} subtitle={app.help ?? app.desc} />
            <form data-connect-form onSubmit={(e) => { void submit(e); }} noValidate className="flex min-h-0 flex-1 flex-col">
              <div className="ig-split">
                <nav className="ig-rail" aria-label="Andamento">
                  <ol className="ig-rail-list" aria-label="Passos da conexão">
                    {steps.map((s, i) => {
                      const done = i !== index && (editing || i < reached || i < index) && !stepHasError(s);
                      const open = editing || i <= reached;
                      return (
                        <li key={s.id}>
                          <button type="button" className="ig-step" data-done={done} aria-current={i === index ? "step" : undefined} disabled={!open || busy} onClick={() => go(i)}
                            aria-label={`${i + 1}. ${s.name}: ${open ? summary(s) : "depois"}`}>
                            <span className="ig-step-mark" aria-hidden>{done ? <Check strokeWidth={3} /> : i + 1}</span>
                            <span aria-hidden>
                              <span className="ig-step-name">{s.name}</span>
                              <span className="ig-step-state">{open ? summary(s) : "Depois"}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                  <p className="ig-rail-note"><LockKeyhole aria-hidden />As chaves ficam guardadas criptografadas. Depois de salvas, ninguém vê inteiras de novo, nem você.</p>
                </nav>

                <DialogBody>
                  <div ref={bodyRef} key={current.id} className="ig-stage">
                    <p className="text-[13px] font-semibold text-primary">Passo {index + 1} de {steps.length}</p>
                    <h3 className="mt-1 font-heading text-[21px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">{current.title}</h3>
                    <p className="mt-1.5 max-w-[56ch] text-[14px] leading-snug text-muted-foreground">{current.hint}</p>

                    <div className="mt-6">
                      {current.id === "product" && (
                        <>
                          <ProductPicker value={product} onChange={(v) => { setProduct(v); change(); }} products={products} taken={taken} />
                          {overlap && (
                            <p role="status" className="ig-note mt-3" data-tone="warning">
                              <AlertTriangle aria-hidden />
                              <span>Você já tem uma conexão ativa de {app.name} que cobre esse produto. As duas vão receber cada aviso.</span>
                            </p>
                          )}
                        </>
                      )}

                      {current.id === "events" && (
                        <>
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <p className="text-[13.5px] text-muted-foreground">{events.length} de {app.events.length} marcados</p>
                            <button type="button" className="ig-link" onClick={() => { setEvents(allOn ? [] : app.events); change(); }}>{allOn ? "Desmarcar todos" : "Marcar todos"}</button>
                          </div>
                          <div role="group" aria-label="Eventos" className="cx-events">
                            {APP_EVENTS.filter((e) => app.events.includes(e.key)).map((ev) => {
                              const on = events.includes(ev.key);
                              return (
                                <button key={ev.key} type="button" role="checkbox" aria-checked={on} aria-label={ev.label} onClick={() => toggle(ev.key)} className="cx-event">
                                  <span className="min-w-0 flex-1">
                                    <span className="cx-row-name">{ev.label}</span>
                                    <span className="cx-row-sub">{ev.hint}</span>
                                  </span>
                                  <span aria-hidden className="cx-switch"><span /></span>
                                </button>
                              );
                            })}
                          </div>
                          {touched.events && errors.events && <p role="alert" className="mt-2.5 text-[13px] font-medium text-destructive">{errors.events}</p>}
                        </>
                      )}

                      {(current.id === "account" || current.id === "messages" || current.id === "invoice") && (
                        <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-3 gap-y-5">{fieldsOf(current).map(renderField)}</div>
                      )}
                    </div>
                  </div>
                </DialogBody>
              </div>

              {failure && <DialogError>{failure}</DialogError>}
              <DialogFoot>
                {index === 0
                  ? <button type="button" className="vp-ghost !h-12 justify-center" onClick={close} disabled={busy}>Cancelar</button>
                  : <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => go(index - 1)} disabled={busy}>Voltar</button>}
                <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[190px]" disabled={busy}>
                  {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Salvando…</> : !last ? "Continuar" : editing ? "Salvar alterações" : `Conectar ${app.name}`}
                </button>
              </DialogFoot>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
