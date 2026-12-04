import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Eye, EyeOff, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { dialogShell } from "@/components/seller-ui/form";
import { cn } from "@/lib/utils";
import { AppLogo } from "./AppCard";
import { APP_EVENTS, validateConnection, type AppConnection, type AppDef, type AppField } from "./appCatalog";
import type { SaveResult } from "./KeyDialogs";

export interface ConnectTarget { app: AppDef; connection?: AppConnection }
export interface ConnectSave { fields: Record<string, string>; productId: string | null; events: string[] }
export interface ProductOption { id: string; name: string }

const isSecret = (f: AppField) => f.target === "api_key" || f.kind === "secret";

/** Um bloco numerado do diálogo: o número diz em que passo a pessoa está, do começo ao fim. */
function Step({ n, title, hint, aside, children }: { n: number; title: string; hint?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3.5">
      <span aria-hidden className="mt-0.5 grid h-7 w-7 place-items-center rounded-full bg-accent text-[13px] font-bold text-accent-foreground">{n}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 className="text-[16px] font-bold tracking-[-0.01em] text-foreground">{title}</h3>
          {aside}
        </div>
        {hint && <p className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">{hint}</p>}
        <div className="mt-3.5">{children}</div>
      </div>
    </section>
  );
}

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
  const [touched, setTouched] = useState(false);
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
    setFields(init); setShown({}); setTouched(false); setBusy(false); setError(null);
    setProduct(c?.product_id ?? "all");
    setEvents(c ? (c.events ?? []).filter((e) => a.events.includes(e)) : a.events);
  }, [target]);

  const errors = useMemo(() => (app ? validateConnection(app, { fields, productId: product, events }, editing) : {}), [app, fields, product, events, editing]);
  const hasErrors = Object.keys(errors).length > 0;
  const overlap = siblings.some((s) => s.product_id === null || product === "all" || s.product_id === product);
  const allOn = !!app && app.events.every((e) => events.includes(e));

  if (!app) return <Dialog open={false}><DialogContent className="hidden" /></Dialog>;

  const set = (k: string, v: string) => { setFields((cur) => ({ ...cur, [k]: v })); setError(null); };
  const toggle = (k: string) => setEvents((cur) => (cur.includes(k) ? cur.filter((e) => e !== k) : [...cur, k]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (hasErrors || busy) {
      // Leva a pessoa ao primeiro campo com problema, que pode estar fora da tela.
      if (hasErrors) window.setTimeout(() => document.querySelector<HTMLElement>("[data-connect-form] [aria-invalid='true'], [data-connect-form] [role='alert']")?.scrollIntoView({ block: "center" }), 0);
      return;
    }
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
    const err = touched ? errors[f.key] : undefined;
    const id = `app-${f.key}`;
    const hint = savedHint(f) ?? f.help;
    return (
      <div key={f.key} className={cn("min-w-0", f.half ? "col-span-1" : "col-span-2")}>
        <label htmlFor={id} className="mb-1.5 flex items-baseline gap-2 text-[13.5px] font-semibold text-foreground">
          {f.label}{!f.required && <span className="text-[12.5px] font-normal text-muted-foreground">opcional</span>}
        </label>
        {f.kind === "textarea" ? (
          <textarea id={id} className="vp-field resize-none !text-[14px] leading-snug" rows={3} maxLength={1000} value={fields[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)}
            placeholder={f.placeholder} aria-invalid={!!err} aria-describedby={err || hint ? `${id}-hint` : undefined} />
        ) : (
          <div className="relative">
            <input id={id} className={cn("vp-field", (secret || f.kind === "id" || f.kind === "url") && "font-mono !text-[13.5px]", secret && "!pr-12")}
              type={secret && !shown[f.key] ? "password" : "text"} autoComplete="off" spellCheck={false}
              inputMode={f.kind === "cep" ? "numeric" : undefined} maxLength={f.kind === "uf" ? 2 : f.kind === "cep" ? 9 : 500}
              value={fields[f.key] ?? ""} onChange={(e) => set(f.key, f.kind === "uf" ? e.target.value.toUpperCase() : e.target.value)}
              placeholder={editing && secret && savedHint(f) ? "••••••••" : f.placeholder} aria-invalid={!!err} aria-describedby={err || hint ? `${id}-hint` : undefined} />
            {secret && (
              <button type="button" onClick={() => setShown((s) => ({ ...s, [f.key]: !s[f.key] }))} aria-label={shown[f.key] ? `Ocultar ${f.label}` : `Mostrar ${f.label}`} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                {shown[f.key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            )}
          </div>
        )}
        {err ? <p id={`${id}-hint`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{err}</p>
          : hint ? <p id={`${id}-hint`} className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">{hint}</p> : null}
      </div>
    );
  };

  const account = app.fields.filter((f) => !f.group);
  const invoice = app.fields.filter((f) => f.group === "invoice");
  const address = app.fields.filter((f) => f.group === "address");
  const messages = app.fields.filter((f) => f.group === "messages" && f.event && events.includes(f.event));
  const addressRequired = address.some((f) => f.required);
  let n = 0;

  return (
    <Dialog open onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className={cn(dialogShell, "flex max-h-[min(92dvh,860px)] w-[calc(100vw-1rem)] max-w-[620px] flex-col")}>
        <div className="flex items-center gap-4 border-b border-border py-5 pl-6 pr-14 sm:pl-8">
          <AppLogo app={app} className="h-14 w-[4.5rem]" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate font-heading text-[21px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">{editing ? `Editar ${app.name}` : `Conectar ${app.name}`}</DialogTitle>
            <DialogDescription className="mt-0.5 text-[14px] leading-snug text-muted-foreground">{app.help ?? app.desc}</DialogDescription>
          </div>
        </div>

        <form data-connect-form onSubmit={(e) => { void submit(e); }} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-8 overflow-y-auto px-6 py-7 sm:px-8">
            {account.length > 0 && (
              <Step n={++n} title="Dados da conta" hint={`Copie do painel do ${app.name}. A chave fica guardada criptografada e não aparece de novo.`}>
                <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-3 gap-y-5">{account.map(renderField)}</div>
              </Step>
            )}

            <Step n={++n} title="Produto" hint="De qual produto vêm as vendas enviadas para este app.">
              <Select value={product} onValueChange={setProduct}>
                <SelectTrigger aria-label="Produto" className="vp-r16 h-12"><SelectValue /></SelectTrigger>
                <SelectContent collisionPadding={16}>
                  <SelectItem value="all">Todos os produtos</SelectItem>
                  {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {overlap && (
                <p role="status" className="mt-3 flex items-start gap-2 rounded-[14px] bg-warning/15 px-4 py-3 text-[13.5px] font-medium leading-snug text-foreground">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                  Você já tem uma conexão ativa de {app.name} que cobre esse produto. As duas vão receber cada evento.
                </p>
              )}
            </Step>

            {app.events.length > 0 && (
              <Step n={++n} title="Quando enviar" hint="Marque os acontecimentos que interessam a este app."
                aside={<button type="button" className="text-[13px] font-semibold text-primary hover:underline" onClick={() => setEvents(allOn ? [] : app.events)}>{allOn ? "Desmarcar todos" : "Marcar todos"}</button>}>
                <div role="group" aria-label="Eventos" className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
                  {APP_EVENTS.filter((e) => app.events.includes(e.key)).map((ev) => {
                    const on = events.includes(ev.key);
                    return (
                      <button key={ev.key} type="button" role="checkbox" aria-checked={on} aria-label={ev.label} onClick={() => toggle(ev.key)}
                        style={{ boxShadow: on ? "inset 0 0 0 1.5px hsl(var(--primary) / .55)" : "inset 0 0 0 1px hsl(var(--border))" }}
                        className={cn("flex items-center gap-3 rounded-[14px] px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none",
                          on ? "bg-accent" : "bg-muted/50 hover:bg-muted")}>
                        <span aria-hidden style={on ? undefined : { boxShadow: "inset 0 0 0 1.5px hsl(var(--border))" }} className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-[6px] transition-colors", on ? "bg-primary text-primary-foreground" : "bg-card")}>
                          {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[14px] font-semibold leading-tight text-foreground">{ev.label}</span>
                          <span className="block truncate text-[12.5px] text-muted-foreground">{ev.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                {touched && errors.events && <p role="alert" className="mt-2 text-[12.5px] font-medium text-destructive">{errors.events}</p>}
              </Step>
            )}

            {messages.length > 0 && (
              <Step n={++n} title="Mensagens" hint="O texto de cada aviso. Em branco, vai a mensagem que aparece no campo. Use {nome}, {produto} e {valor} para trocar pelos dados da venda.">
                <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-3 gap-y-5">{messages.map(renderField)}</div>
              </Step>
            )}

            {(invoice.length > 0 || address.length > 0) && (
              <Step n={++n} title="Dados da nota"
                hint={addressRequired ? "A nota precisa de um endereço. Quando a venda não traz o do comprador, usamos este." : "Opcional. Quando a venda não traz o endereço do comprador, usamos este."}>
                <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-3 gap-y-5">{[...invoice, ...address].map(renderField)}</div>
              </Step>
            )}
          </div>
          {error && <p role="alert" className="border-t border-border bg-destructive/10 px-6 py-3 text-[13.5px] font-medium text-destructive sm:px-8">{error}</p>}
          <div className="flex flex-col-reverse gap-2 border-t border-border bg-card px-6 py-4 sm:flex-row sm:justify-end sm:px-8">
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</button>
            <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[170px]" disabled={busy}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Salvando…</> : editing ? "Salvar alterações" : "Conectar"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
