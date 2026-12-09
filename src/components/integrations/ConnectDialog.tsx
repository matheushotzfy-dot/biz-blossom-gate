import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, Eye, EyeOff, Loader2, LockKeyhole } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { AppLogo } from "./AppCard";
import { APP_EVENTS, validateConnection, type AppConnection, type AppDef, type AppField } from "./appCatalog";
import { ProductPicker, type ProductOption } from "./ProductPicker";
import type { SaveResult } from "./KeyDialogs";

export type { ProductOption } from "./ProductPicker";
export interface ConnectTarget { app: AppDef; connection?: AppConnection }
export interface ConnectSave { fields: Record<string, string>; productId: string | null; events: string[] }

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
 * Um passo por vez, com o andamento ao lado: antes era um formulário só, comprido, e o aviso de conexão repetida
 * ficava escondido atrás da rolagem.
 */
export function ConnectDialog({ target, products, siblings, onOpenChange, onSave }: {
  target: ConnectTarget | null;
  products: ProductOption[];
  /** Outras conexões ativas do mesmo app (sem a que está sendo editada). */
  siblings: AppConnection[];
  onOpenChange: (open: boolean) => void;
  onSave: (values: ConnectSave) => Promise<SaveResult>;
}) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [product, setProduct] = useState("all");
  const [events, setEvents] = useState<string[]>([]);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setFields(init); setShown({}); setTouched({}); setBusy(false); setError(null); setStep(0); setReached(0);
    setProduct(c?.product_id ?? "all");
    setEvents(c ? (c.events ?? []).filter((e) => a.events.includes(e)) : a.events);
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

  const set = (k: string, v: string) => { setFields((cur) => ({ ...cur, [k]: v })); setError(null); };
  const toggle = (k: string) => { setEvents((cur) => (cur.includes(k) ? cur.filter((e) => e !== k) : [...cur, k])); setError(null); };
  const go = (i: number) => { setStep(i); setReached((r) => Math.max(r, i)); setError(null); };

  /** O que o passo já tem, em poucas palavras, para a lista ao lado. */
  const summary = (s: StepDef): string => {
    if (s.id === "product") return productName;
    if (s.id === "events") return events.length === 0 ? "Nenhum marcado" : `${events.length} ${events.length === 1 ? "acontecimento" : "acontecimentos"}`;
    if (s.id === "account") return stepHasError(s) ? "Falta preencher" : editing ? "Chave salva" : "Preenchida";
    if (s.id === "messages") return s.keys.some((k) => (fields[k] ?? "").trim()) ? "Texto próprio" : "Texto padrão";
    return stepHasError(s) ? "Falta preencher" : s.keys.some((k) => (fields[k] ?? "").trim()) ? "Preenchidos" : "Opcional";
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setTouched((t) => ({ ...t, [current.id]: true }));
    if (stepHasError(current)) return;
    if (!last) { go(index + 1); return; }
    // Último passo: se sobrou erro em algum anterior (edição pulando passos), leva a pessoa até ele.
    const broken = steps.findIndex(stepHasError);
    if (broken >= 0) { setTouched((t) => ({ ...t, [steps[broken].id]: true })); go(broken); return; }
    setBusy(true); setError(null);
    try {
      const res = await onSave({ fields, productId: product === "all" ? null : product, events: APP_EVENTS.map((x) => x.key).filter((k) => events.includes(k)) });
      if (!res.ok) setError(res.message || "Não foi possível salvar. Tente de novo.");
    } finally { setBusy(false); }
  };

  const savedHint = (f: AppField): string | undefined => {
    if (!editing) return undefined;
    if (f.target === "api_key" && conn?.api_key_masked) return `Salvo como ${conn.api_key_masked}. Deixe em branco para manter.`;
    if (f.target === "webhook_url" && conn?.webhook_url) return `Salvo como ${conn.webhook_url}. Deixe em branco para manter.`;
    return undefined;
  };

  const renderField = (f: AppField) => {
    const secret = isSecret(f);
    const err = touched[current.id] ? errors[f.key] : undefined;
    const id = `app-${f.key}`;
    const saved = savedHint(f);
    return (
      <div key={f.key} className={cn("min-w-0", f.half ? "col-span-1" : "col-span-2")}>
        <label htmlFor={id} className="mb-1.5 flex items-baseline gap-2 text-[14px] font-semibold text-foreground">
          {f.label}{!f.required && <span className="text-[12.5px] font-normal text-muted-foreground">opcional</span>}
        </label>
        {f.kind === "textarea" ? (
          <textarea id={id} className="vp-field resize-none !text-[14px] leading-snug" rows={3} maxLength={1000} value={fields[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)}
            placeholder={f.placeholder} aria-invalid={!!err} aria-describedby={err || saved || f.help ? `${id}-hint` : undefined} />
        ) : (
          <div className="relative">
            <input id={id} className={cn("vp-field", (secret || f.kind === "id" || f.kind === "url") && "font-mono !text-[13.5px]", secret && "!pr-12")}
              type={secret && !shown[f.key] ? "password" : "text"} autoComplete="off" spellCheck={false}
              inputMode={f.kind === "cep" ? "numeric" : undefined} maxLength={f.kind === "uf" ? 2 : f.kind === "cep" ? 9 : 500}
              value={fields[f.key] ?? ""} onChange={(e) => set(f.key, f.kind === "uf" ? e.target.value.toUpperCase() : e.target.value)}
              placeholder={editing && secret && saved ? "••••••••" : f.placeholder} aria-invalid={!!err} aria-describedby={err || saved || f.help ? `${id}-hint` : undefined} />
            {secret && (
              <button type="button" onClick={() => setShown((s) => ({ ...s, [f.key]: !s[f.key] }))} aria-label={shown[f.key] ? `Ocultar ${f.label}` : `Mostrar ${f.label}`} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                {shown[f.key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            )}
          </div>
        )}
        {err ? <p id={`${id}-hint`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{err}</p>
          : saved ? <p id={`${id}-hint`} className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">{saved}</p>
          : f.help ? (current.id === "account"
            ? <p id={`${id}-hint`} className="cx-where"><span>Onde encontro</span>{f.help}</p>
            : <p id={`${id}-hint`} className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">{f.help}</p>) : null}
      </div>
    );
  };

  const fieldsOf = (s: StepDef) => app.fields.filter((f) => s.keys.includes(f.key));

  return (
    <Dialog open onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="kv-dialog cx-dialog">
        <aside className="kv-rail">
          <div className="flex items-center gap-3.5 pr-12 min-[900px]:block min-[900px]:pr-0">
            <AppLogo app={app} className="h-12 w-16 min-[900px]:h-14 min-[900px]:w-[4.5rem]" />
            <div className="min-w-0 min-[900px]:mt-4">
              <DialogTitle className="font-heading text-[19px] font-extrabold leading-tight tracking-[-0.03em] text-foreground min-[900px]:text-[22px]">{editing ? `Editar ${app.name}` : `Conectar ${app.name}`}</DialogTitle>
              <DialogDescription className="mt-1 hidden text-[13.5px] leading-snug text-muted-foreground min-[900px]:block">{app.help ?? app.desc}</DialogDescription>
            </div>
          </div>
          <ol className="kv-steps" aria-label="Passos da conexão">
            {steps.map((s, i) => {
              const done = i !== index && (editing || i < reached || i < index) && !stepHasError(s);
              const open = editing || i <= reached;
              return (
                <li key={s.id}>
                  <button type="button" className="kv-step" data-done={done} aria-current={i === index ? "step" : undefined} disabled={!open || busy} onClick={() => go(i)}>
                    <span className="kv-step-mark" aria-hidden>{done ? <Check className="h-4 w-4" strokeWidth={3} /> : i + 1}</span>
                    <span className="min-w-0">
                      <span className="kv-step-name truncate">{s.name}</span>
                      <span className="kv-step-state truncate">{open ? summary(s) : "Depois"}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="kv-private"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />A chave fica guardada criptografada. Depois de salva, ninguém consegue ver ela inteira de novo, nem você.</p>
        </aside>

        <form data-connect-form onSubmit={(e) => { void submit(e); }} noValidate className="kv-main">
          <div className="kv-body">
            <div key={current.id} className="cx-stage">
              <p className="text-[13px] font-semibold text-primary">Passo {index + 1} de {steps.length}</p>
              <h3 className="mt-1 font-heading text-[22px] font-extrabold leading-tight tracking-[-0.03em] text-foreground min-[900px]:pr-12">{current.title}</h3>
              <p className="mt-1.5 max-w-[52ch] text-[14.5px] leading-snug text-muted-foreground">{current.hint}</p>

              <div className="mt-6">
                {current.id === "product" && (
                  <>
                    <ProductPicker value={product} onChange={(v) => { setProduct(v); setError(null); }} products={products} taken={taken} />
                    {overlap && (
                      <p role="status" className="mt-3 flex items-start gap-2.5 rounded-[16px] bg-warning/15 px-4 py-3 text-[13.5px] font-medium leading-snug text-foreground">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                        Você já tem uma conexão ativa de {app.name} que cobre esse produto. As duas vão receber cada aviso.
                      </p>
                    )}
                  </>
                )}

                {current.id === "events" && (
                  <>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <p className="text-[13.5px] text-muted-foreground">{events.length} de {app.events.length} marcados</p>
                      <button type="button" className="text-[13.5px] font-semibold text-primary hover:underline" onClick={() => setEvents(allOn ? [] : app.events)}>{allOn ? "Desmarcar todos" : "Marcar todos"}</button>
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
          </div>

          {error && <p role="alert" className="border-t border-border bg-destructive/10 px-[18px] py-3 text-[13.5px] font-medium text-destructive min-[900px]:px-9">{error}</p>}
          <div className="kv-foot !justify-between">
            {index === 0
              ? <button type="button" className="vp-ghost !h-12" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</button>
              : <button type="button" className="vp-ghost !h-12" onClick={() => go(index - 1)} disabled={busy}><ArrowLeft className="h-4 w-4" aria-hidden />Voltar</button>}
            <button type="submit" className="vp-cta !h-12 justify-center min-[900px]:min-w-[190px]" disabled={busy}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Salvando…</> : !last ? "Continuar" : editing ? "Salvar alterações" : `Conectar ${app.name}`}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
