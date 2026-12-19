import type { LucideIcon } from "lucide-react";
import { AlertCircle, Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { startKeyboardWatch } from "./keyboardInset";
import "./dialog.css";

// No celular a folha sobe acima do teclado (ver keyboardInset.ts). Liga uma vez só.
startKeyboardWatch();

/** Classe do conteúdo de diálogos do seller: cantos grandes, sem padding (o conteúdo cuida). */
export const dialogShell = "vp-dlg gap-0 overflow-hidden rounded-[28px] border-border bg-card p-0";

const DIALOG_WIDTH = { sm: "max-w-[440px]", md: "max-w-[520px]", lg: "max-w-[600px]", xl: "max-w-[720px]", wide: "max-w-[900px]" } as const;

/**
 * Caixa de diálogo com cabeçalho e rodapé fixos: só o corpo (`DialogBody`) rola.
 * Use no `className` do `DialogContent`; sem `flex`/`max-h` o rodapé acabaria por cima do formulário.
 */
export function dialogBox(size: keyof typeof DIALOG_WIDTH = "md", extra?: string) {
  return cn(dialogShell, "flex max-h-[min(92dvh,820px)] w-[calc(100vw-1rem)] flex-col", DIALOG_WIDTH[size], extra);
}

/**
 * `onOpenAutoFocus` para popups que abrem cheios de campos: em tela de toque o foco vai para o popup, não para o
 * primeiro campo, e o teclado só sobe quando a pessoa toca num campo. No computador nada muda.
 *   <DialogContent className={dialogBox("md")} onOpenAutoFocus={focusWithoutKeyboard}>
 */
export function focusWithoutKeyboard(event: Event) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  if (!window.matchMedia("(hover: none) and (pointer: coarse)").matches) return;
  event.preventDefault();
  const box = (event.currentTarget ?? event.target) as HTMLElement | null;
  box?.focus?.();
}

/** Corpo rolável do diálogo (entre o `DialogHead` e o `DialogFoot`). */
export function DialogBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("vd-body min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-6 sm:px-8", className)}>{children}</div>;
}

/** Aviso de erro do envio, colado acima do rodapé. `title` (opcional) resume em negrito; o texto diz o que fazer. */
export function DialogError({ children, title }: { children: ReactNode; title?: ReactNode }) {
  return (
    // continua sendo um <p role="alert"> com o texto direto dentro dele (como antes): telas e testes procuram o erro
    // por esse seletor. Por isso o ícone fica solto à esquerda, e não numa coluna de flex com o texto embrulhado.
    <p role="alert" className="relative shrink-0 border-t border-border bg-destructive/10 py-3.5 pl-[54px] pr-6 text-[13.5px] font-medium leading-snug text-destructive sm:pl-[62px] sm:pr-8">
      <AlertCircle aria-hidden className="absolute left-6 top-[15px] h-[18px] w-[18px] sm:left-8" />
      {title && <strong className="block font-bold">{title}</strong>}
      {children}
    </p>
  );
}

/**
 * Rodapé do diálogo. `lead` (opcional) ocupa o lado esquerdo — resumo, aviso — e os botões ficam à direita.
 * Ordem dos botões: secundários primeiro, o principal por último. No celular o `dialog.css` arruma sozinho
 * (um: linha inteira; dois: lado a lado; três ou mais: duas colunas com o principal fechando).
 */
export function DialogFoot({ children, lead, className }: { children: ReactNode; lead?: ReactNode; className?: string }) {
  return (
    <div className={cn("vd-foot flex shrink-0 flex-col gap-3 border-t border-border bg-card px-6 py-4 sm:flex-row sm:items-center sm:px-8", className)}>
      {lead && <div className="vd-foot-lead min-w-0 sm:flex-1">{lead}</div>}
      <div className={cn("vp-foot-actions flex flex-col-reverse gap-2 sm:flex-row", !lead && "sm:flex-1 sm:justify-end")}>{children}</div>
    </div>
  );
}

export type DialogTone = "brand" | "danger" | "warning" | "neutral";

const HEAD_TONE: Record<DialogTone, string> = {
  brand: "bg-accent text-accent-foreground",
  danger: "bg-destructive/10 text-destructive",
  warning: "bg-warning/15 text-warning",
  neutral: "bg-muted text-muted-foreground",
};

/**
 * Cabeçalho de diálogo: ícone num círculo claro, título e apoio. O verde cheio fica só no botão principal.
 * `tone` muda a cor do ícone (apagar, avisar); `aside` fica à direita no computador (deixa espaço para o X).
 */
export function DialogHead({ icon, title, subtitle, aside, className, tone = "brand" }: { icon: ReactNode; title: ReactNode; subtitle?: ReactNode; aside?: ReactNode; className?: string; tone?: DialogTone }) {
  return (
    <div className={cn("vd-head flex shrink-0 items-center gap-4 border-b border-border py-5 pl-6 pr-16 sm:pl-8", className)}>
      <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-full", HEAD_TONE[tone])}>{icon}</span>
      <div className="min-w-0 flex-1">
        <DialogTitle className="line-clamp-2 font-heading text-[19px] font-extrabold leading-[1.15] tracking-[-0.03em] text-foreground sm:text-[21px]">{title}</DialogTitle>
        {subtitle
          ? <DialogDescription className="vd-head-sub mt-1 text-[14px] leading-snug text-muted-foreground">{subtitle}</DialogDescription>
          : <DialogDescription className="sr-only" />}
      </div>
      {aside && <div className="hidden shrink-0 sm:block">{aside}</div>}
    </div>
  );
}

/** Bloco de formulário com título e apoio. */
export function FormSection({ title, subtitle, children, aside, className }: { title: string; subtitle?: string; children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-3.5", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[16px] font-bold tracking-[-0.01em] text-foreground">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">{subtitle}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Caixa que agrupa linhas de opção com divisórias. */
export function GroupBox({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-border overflow-hidden rounded-[16px] border border-border bg-card", className)}>{children}</div>;
}

/** Linha de opção: ícone, título, descrição e um controle à direita (Switch, campo…). */
export function ToggleRow({ icon, title, description, children, tone = "accent" }: { icon?: ReactNode; title: string; description?: string; children: ReactNode; tone?: "accent" | "warning" | "muted" }) {
  const tones = { accent: "bg-accent text-accent-foreground", warning: "bg-warning/15 text-warning", muted: "bg-muted text-muted-foreground" } as const;
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="flex min-w-0 items-center gap-3.5">
        {icon && <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full", tones[tone])}>{icon}</span>}
        <div className="min-w-0">
          <p className="text-[14.5px] font-semibold leading-tight text-foreground">{title}</p>
          {description && <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Rótulo de campo com apoio opcional. `optional` escreve "opcional" ao lado (fora do `<label>`, que continua com o nome exato do campo). */
export function FieldLabel({ htmlFor, children, hint, className, optional }: { htmlFor?: string; children: ReactNode; hint?: string; className?: string; optional?: boolean }) {
  return (
    <div className={cn("mb-2", className)}>
      <label htmlFor={htmlFor} className="text-[13.5px] font-semibold text-foreground">{children}</label>
      {optional && <span className="ml-1.5 text-[12.5px] font-medium text-muted-foreground">opcional</span>}
      {hint && <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Apoio de campo, abaixo do input (mantém campos lado a lado alinhados). */
export function FieldHint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("mt-1.5 text-[12.5px] leading-snug text-muted-foreground", className)}>{children}</p>;
}

/** Pílula de opção selecionável (eventos, tipos, etc.). */
export function ChoiceChip({ active, onClick, children, className }: { active: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={cn("vp-pill border border-border", className)}>
      {children}
    </button>
  );
}

/** Abas em pílula para diálogos (Radix Tabs): lista com rolagem horizontal e gatilho verde quando ativo. */
export const tabListClass = "scrollbar-none flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-none !border-0 bg-transparent p-0";
export const tabTriggerClass = "vp-pill !h-10 shrink-0 gap-2 !rounded-full border-0 px-4 text-[14px] data-[state=active]:bg-accent data-[state=active]:text-accent-foreground data-[state=active]:shadow-[inset_0_0_0_1px_hsl(var(--primary)/.28)]";

/**
 * Escolha única em cartões (tipo de chave, tipo de conta…). O estado vai em `box-shadow` e fundo, não em `border-*`:
 * a regra legada `[class*="border"]` recolore qualquer borda.
 * É um grupo de rádio de verdade: o Tab entra só na opção marcada e as setas, Home e End trocam a escolha.
 * Texto comprido quebra de linha (não corta); opção com `disabled` fica apagada e fora do teclado.
 */
export function ChoiceGrid<T extends string>({ value, onChange, options, label, columns = 2, className }: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; description?: string; icon?: LucideIcon; disabled?: boolean }>;
  label: string;
  columns?: 1 | 2 | 3;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const usable = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const current = options.findIndex((o) => o.value === value && !o.disabled);
  const tabStop = current >= 0 ? current : usable[0] ?? -1;

  const go = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    refs.current[index]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const at = usable.indexOf(index);
    if (at < 0 || usable.length < 2) return;
    let next = -1;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = usable[(at + 1) % usable.length];
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = usable[(at - 1 + usable.length) % usable.length];
    else if (event.key === "Home") next = usable[0];
    else if (event.key === "End") next = usable[usable.length - 1];
    if (next < 0) return;
    event.preventDefault();
    go(next);
  };

  return (
    <div role="radiogroup" aria-label={label} className={cn("grid gap-2.5", columns === 1 ? "grid-cols-[minmax(0,1fr)]" : columns === 3 ? "grid-cols-[repeat(2,minmax(0,1fr))] sm:grid-cols-[repeat(3,minmax(0,1fr))]" : "grid-cols-[minmax(0,1fr)] sm:grid-cols-[repeat(2,minmax(0,1fr))]", className)}>
      {options.map((o, i) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={active} disabled={o.disabled}
            tabIndex={i === tabStop ? 0 : -1} onClick={() => onChange(o.value)} onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "vd-choice vp-r16 flex min-w-0 items-center gap-3 px-3.5 py-3 text-left",
              active ? "bg-accent shadow-[inset_0_0_0_1.5px_hsl(var(--primary)/.6)]" : "bg-background shadow-[inset_0_0_0_1px_hsl(var(--border))]",
            )}
          >
            {Icon && <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full", active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}><Icon className="h-[18px] w-[18px]" /></span>}
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold leading-tight text-foreground [overflow-wrap:break-word]">{o.label}</span>
              {o.description && <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground [overflow-wrap:break-word]">{o.description}</span>}
            </span>
            {/* em três colunas o cartão é estreito: o preenchimento e o ícone já mostram a escolha, e o texto ganha o espaço */}
            {active && columns !== 3 && <Check aria-hidden className="h-4 w-4 shrink-0 text-primary" strokeWidth={3} />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Atributos de acessibilidade do campo dentro de um `FormField` com o mesmo `id`: marca o erro e liga o campo ao
 * texto de erro ou de dica.  <input className="vp-field" {...fieldAria("link-title", errors.title)} />
 */
export function fieldAria(id: string, error?: string | null, hasHint = false) {
  return { id, "aria-invalid": error ? (true as const) : undefined, "aria-describedby": error || hasHint ? `${id}-msg` : undefined };
}

/** Campo completo: rótulo, o input (children), e embaixo o erro (vence a dica) ou a dica. `id` liga rótulo, erro e dica ao input. */
export function FormField({ id, label, hint, error, children, className, optional }: { id: string; label: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string; optional?: boolean }) {
  return (
    <div className={className}>
      <FieldLabel htmlFor={id} optional={optional}>{label}</FieldLabel>
      {children}
      {error
        ? <p id={`${id}-msg`} role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{error}</p>
        : hint ? <FieldHint><span id={`${id}-msg`}>{hint}</span></FieldHint> : null}
    </div>
  );
}

/** Classe do botão-pílula de escolha ativa/inativa (usar com `ChoiceChip`). */
export const chipTone = (active: boolean) => (active ? "justify-center bg-accent text-accent-foreground !border-primary/50" : "justify-center bg-background");

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* cai para o modo antigo */ }
  try {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch { return false; }
}

/**
 * Valor para copiar (link, chave, segredo): o texto inteiro à vista e um botão que vira "Copiado".
 * O resultado aparece no próprio botão e é lido pelo leitor de tela; não precisa de toast.
 */
export function CopyField({ value, label, copyLabel = "Copiar", copiedLabel = "Copiado", onCopied, className, valueClassName, autoFocus }: {
  value: string;
  /** Nome do que está sendo copiado ("Endereço do link"). Vira o nome acessível do grupo e do botão. */
  label: string;
  copyLabel?: string;
  copiedLabel?: string;
  onCopied?: () => void;
  className?: string;
  valueClassName?: string;
  /** Põe o foco no botão de copiar ao aparecer (tela de "pronto, copie"). */
  autoFocus?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await writeClipboard(value);
    setState(ok ? "copied" : "failed");
    if (ok) onCopied?.();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), ok ? 2000 : 6000);
  };
  return (
    <div className={className}>
      <div role="group" aria-label={label} className="vd-copy">
        <span className={cn("vd-copy-value", valueClassName)}>{value}</span>
        <button type="button" autoFocus={autoFocus} onClick={() => { void copy(); }} data-copied={state === "copied"} aria-label={`${copyLabel}: ${label}`} className="vd-copy-btn rounded-full">
          {state === "copied" ? <Check aria-hidden strokeWidth={2.6} /> : <Copy aria-hidden />}
          {state === "copied" ? copiedLabel : copyLabel}
        </button>
      </div>
      <p role="status" className={cn("text-[12.5px] font-medium", state === "failed" ? "mt-1.5 text-destructive" : "sr-only")}>
        {state === "copied" ? `${label}: ${copiedLabel.toLowerCase()}.` : state === "failed" ? "Não foi possível copiar. Selecione o texto e copie." : ""}
      </p>
    </div>
  );
}
