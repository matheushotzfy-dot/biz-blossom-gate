import "./admin.css";
import { forwardRef, useId, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, type LucideIcon } from "lucide-react";

/** Cor com significado: verde = positivo, âmbar = pede atenção, vermelho = risco ou perda. `neutral` é tinta. */
export type Tone = "neutral" | "good" | "warn" | "bad" | "info";

/* ───────────── Formatos (um só para o admin inteiro) ───────────── */

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
/** "R$ 1.234,56" (negativo sai "-R$ 1,20"). */
export const money = (value: number | string | null | undefined): string => BRL.format(Number(value) || 0);
/** "66,7%": percentual em português, com o número de casas pedido. */
export const percent = (value: number, digits = 1): string =>
  `${(Number.isFinite(value) ? value : 0).toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
/** "1.234" */
export const count = (value: number | null | undefined): string => (Number(value) || 0).toLocaleString("pt-BR");

/* ───────────── Botão ───────────── */

export interface AdminButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary`: um por tela. `secondary` (padrão): claro com fio. `quiet`: sem fio. `danger`: ação que desfaz ou recusa. */
  variant?: "primary" | "secondary" | "quiet" | "danger" | "danger-solid";
  size?: "md" | "sm";
  icon?: LucideIcon;
  /** Mostra o girador no lugar do ícone e desliga o botão. */
  busy?: boolean;
  /** Botão quadrado só com ícone: exige `aria-label`. */
  square?: boolean;
}

/** Botão do admin. O texto diz o que acontece ("Exportar CSV"); sem seta. */
export const AdminButton = forwardRef<HTMLButtonElement, AdminButtonProps>(function AdminButton(
  { variant = "secondary", size = "md", icon: Icon, busy, square, className, children, disabled, type = "button", ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} className={className ? `au-btn ${className}` : "au-btn"} data-variant={variant} data-size={size === "sm" ? "sm" : undefined}
      data-square={square ? "true" : undefined} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Loader2 className="au-spin" aria-hidden /> : Icon ? <Icon aria-hidden /> : null}
      {children}
    </button>
  );
});

/* ───────────── Etiqueta de situação ───────────── */

export interface BadgeSpec { tone: Tone; label: string; pulse?: boolean }

/** Situação de um item: ponto colorido + texto. Sempre este desenho, em toda tela. */
export function StatusBadge({ tone = "neutral", pulse, children, className }: { tone?: Tone; pulse?: boolean; children: ReactNode; className?: string }) {
  return <span className={className ? `au-badge ${className}` : "au-badge"} data-tone={tone} data-pulse={pulse ? "true" : undefined}>{children}</span>;
}

/* ───────────── Aviso de uma linha ───────────── */

const NOTICE_ICON: Record<Tone, LucideIcon> = { neutral: Info, info: Info, warn: AlertTriangle, bad: AlertTriangle, good: CheckCircle2 };

export interface NoticeProps {
  tone?: Tone;
  children: ReactNode;
  /** Uma ação, com o nome do que ela faz. */
  action?: { label: string; onClick: () => void; busy?: boolean };
  /** Explicação longa: fica fechada atrás de "Entenda". */
  details?: ReactNode;
  className?: string;
}

/** Aviso de uma linha. `bad` e `warn` são anunciados na hora (`role="alert"`). */
export function Notice({ tone = "info", children, action, details, className }: NoticeProps) {
  const [open, setOpen] = useState(false);
  const moreId = useId();
  const Icon = NOTICE_ICON[tone];
  return (
    <div className={className ? `au-notice ${className}` : "au-notice"} data-tone={tone} role={tone === "bad" || tone === "warn" ? "alert" : "status"}>
      <Icon aria-hidden />
      <p className="au-notice-text">{children}</p>
      {(action || details) && (
        <div className="au-notice-acts">
          {details && <button type="button" className="au-link" aria-expanded={open} aria-controls={moreId} onClick={() => setOpen((v) => !v)}>{open ? "Fechar" : "Entenda"}</button>}
          {action && <AdminButton size="sm" onClick={action.onClick} busy={action.busy}>{action.label}</AdminButton>}
        </div>
      )}
      {details && open && <div id={moreId} className="au-notice-more">{details}</div>}
    </div>
  );
}

/* ───────────── Vazio, erro e carregando ───────────── */

export interface EmptyStateProps { icon?: LucideIcon; title: string; text?: ReactNode; action?: { label: string; onClick: () => void } }

/** Nada para mostrar. Diz o que fazer quando há o que fazer. */
export function EmptyState({ icon: Icon, title, text, action }: EmptyStateProps) {
  return (
    <div className="au-empty">
      {Icon && <Icon aria-hidden strokeWidth={1.8} />}
      <p className="au-empty-title">{title}</p>
      {text && <p className="au-empty-text">{text}</p>}
      {action && <div className="au-empty-acts"><AdminButton size="sm" onClick={action.onClick}>{action.label}</AdminButton></div>}
    </div>
  );
}

export interface ErrorStateProps { title: string; text?: ReactNode; onRetry?: () => void; retrying?: boolean }

/** A leitura falhou: diz o que houve e oferece "Tentar de novo". Nunca aparece como "nenhum". */
export function ErrorState({ title, text, onRetry, retrying }: ErrorStateProps) {
  return (
    <div className="au-empty" data-tone="bad" role="alert">
      <AlertTriangle aria-hidden strokeWidth={1.8} />
      <p className="au-empty-title">{title}</p>
      {text && <p className="au-empty-text">{text}</p>}
      {onRetry && <div className="au-empty-acts"><AdminButton size="sm" onClick={onRetry} busy={retrying}>Tentar de novo</AdminButton></div>}
    </div>
  );
}

const SKEL_WIDTHS = [[22, 30, 16, 12], [18, 26, 20, 10], [24, 22, 14, 12], [20, 28, 18, 9]];

/** Linhas de carregamento no formato da tabela. */
export function SkeletonRows({ rows = 5, label = "Carregando" }: { rows?: number; label?: string }) {
  return (
    <div className="au-skel" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="au-skel-row" data-skeleton>
          {SKEL_WIDTHS[i % SKEL_WIDTHS.length].map((w, j) => <span key={j} className="au-skel-bar" data-skeleton style={{ width: `${w}%`, marginLeft: j === 3 ? "auto" : undefined }} />)}
        </div>
      ))}
    </div>
  );
}

/* ───────────── Seção ───────────── */

export interface SectionProps {
  title?: ReactNode;
  /** Contagem ao lado do título. */
  count?: ReactNode;
  description?: ReactNode;
  /** Ação à direita do título. */
  action?: ReactNode;
  /** Caixa com fio: só para o que é um objeto (gráfico, grupo de formulário). */
  boxed?: boolean;
  className?: string;
  children: ReactNode;
  /** Nome da região para leitor de tela quando não há título visível. */
  label?: string;
}

/** Título de seção com ação à direita. Por padrão sem caixa: a separação é o espaço. */
export function Section({ title, count: n, description, action, boxed, className, children, label }: SectionProps) {
  const headingId = useId();
  const hasHead = !!(title || description || action);
  return (
    <section className={className ? `au-section ${className}` : "au-section"} data-boxed={boxed ? "true" : undefined} aria-labelledby={title ? headingId : undefined} aria-label={title ? undefined : label}>
      {hasHead && (
        <header className="au-section-head">
          <div>
            {title && <h2 id={headingId}>{title}{n !== undefined && n !== null && n !== "" && <span className="au-section-count">{n}</span>}</h2>}
            {description && <p>{description}</p>}
          </div>
          {action && <div className="au-section-action">{action}</div>}
        </header>
      )}
      <div className="au-section-body">{children}</div>
    </section>
  );
}
