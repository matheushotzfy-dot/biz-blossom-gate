import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import "@/features/admin-ui/admin.css";
import { splitCount } from "@/features/admin-settings/Chip";
import { cn } from "@/lib/utils";

/**
 * LEGADO. Peças antigas das abas do admin, mantidas com a MESMA API e redesenhadas em cima do kit novo
 * (`src/features/admin-ui`), para as abas ainda não migradas herdarem o desenho. Em tela nova, use o kit:
 *
 *   PremiumPanel       → Section (sem caixa) ou Section boxed (só para objeto)
 *   PremiumMetricGrid  → StatRow        PremiumMetric → Stat
 *   PremiumSegmented   → ViewTabs (trocar de visão) ou Segmented (filtrar por situação)
 *   PremiumEmpty       → EmptyState     premiumTable  → DataTable
 *
 * `icon` e `eyebrow` continuam aceitos nas props para não quebrar quem passa, mas não são desenhados.
 */

type LegacyTone = "primary" | "success" | "warning" | "destructive" | "info" | "neutral";

/** Só âmbar e vermelho sinalizam. Os outros tons antigos eram enfeite e viram tinta. */
const statTone = (tone: LegacyTone) => (tone === "warning" ? "warn" : tone === "destructive" ? "bad" : "neutral");

/** Legado: use `Section`. */
export function PremiumPanel({ children, className, title, description, action }: {
  children: ReactNode;
  className?: string;
  title?: string;
  description?: string;
  eyebrow?: string;
  icon?: LucideIcon;
  action?: ReactNode;
}) {
  const part = title ? splitCount(title) : null;
  return (
    <section className={cn("au-section", className)} data-boxed="true">
      {(title || description || action) && (
        <header className="au-section-head">
          <div>
            {part && <h2 aria-label={part.full}>{part.text}{part.count && <span className="au-section-count">{part.count}</span>}</h2>}
            {description && <p>{description}</p>}
          </div>
          {action && <div className="au-section-action">{action}</div>}
        </header>
      )}
      <div className="au-section-body">{children}</div>
    </section>
  );
}

/** Legado: use `Stat`. */
export function PremiumMetric({ label, value, sub, tone = "neutral", className, onClick }: {
  label: string;
  value: string;
  sub?: string;
  icon?: LucideIcon;
  tone?: LegacyTone;
  className?: string;
  /** Quando existe, o indicador vira um botão que leva à aba onde o número nasce. */
  onClick?: () => void;
}) {
  const t = statTone(tone);
  const body = (
    <>
      <span className="au-stat-label">{t !== "neutral" && <i aria-hidden />}<span>{label}</span></span>
      <span className="au-stat-value">{value}</span>
      {sub && <span className="au-stat-hint">{sub}</span>}
    </>
  );
  if (onClick) return <button type="button" onClick={onClick} className={cn("au-stat", className)} data-tone={t}>{body}</button>;
  return <div className={cn("au-stat", className)} data-tone={t}>{body}</div>;
}

/** Legado: use `StatRow`. */
export function PremiumMetricGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 | 6 }) {
  return <div className="au-stats" data-cols={cols}>{children}</div>;
}

/** Legado: use `ViewTabs` para trocar de visão e `Segmented` para filtrar. O nome falado continua "Nome · 12". */
export function PremiumSegmented<T extends string>({ value, options, onChange }: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="au-seg">
      {options.map((option) => {
        const part = splitCount(option.label);
        return (
          <button key={option.value} type="button" className="au-seg-btn" aria-pressed={value === option.value} aria-label={part.full} onClick={() => onChange(option.value)}>
            {part.text}
            {part.count && <span className="au-seg-count">{part.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Legado: use `EmptyState`. */
export function PremiumEmpty({ icon: Icon, title, subtitle }: { icon: LucideIcon; title: string; subtitle?: string }) {
  return (
    <div className="au-empty">
      <Icon aria-hidden strokeWidth={1.8} />
      <p className="au-empty-title">{title}</p>
      {subtitle && <p className="au-empty-text">{subtitle}</p>}
    </div>
  );
}

/** Legado: use `DataTable`. As classes apontam para o desenho da tabela nova. */
export const premiumTable = {
  wrapper: "au-table-wrap au-table-scroll",
  table: "au-table",
  headRow: "",
  th: "",
  row: "group",
  td: "",
};
