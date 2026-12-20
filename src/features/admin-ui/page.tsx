import "./admin.css";
import { Children, createContext, isValidElement, useContext, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { AdminButton, StatusBadge, type BadgeSpec } from "./base";
import { PeriodControl, type AdminRange } from "./controls";

/* ───────────── O que a casca entrega a toda página ───────────── */

export interface AdminShellInfo {
  /** Onde a pessoa está: seção e tela do menu ("Financeiro", "Saques"). */
  crumb?: { section: string; label: string };
  /** Período global. Só vem preenchido nas telas que usam período (`PERIOD_TABS`). */
  period?: { range: AdminRange; onChange: (range: AdminRange) => void } | null;
  /** "Atualizar": refaz a carga da casca e as consultas da tela aberta. */
  refresh?: { run: () => void; busy: boolean; lastSync: Date | null; failed: boolean };
  /** Abre outra tela do admin pelo id (`adminNav.ts`). */
  navigate?: (tabId: string) => void;
}

export const AdminShellContext = createContext<AdminShellInfo>({});
export const useAdminShell = () => useContext(AdminShellContext);

const hhmm = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Procura um botão "Atualizar" escrito nas ações de uma aba antiga, para a casca não pôr o dela ao lado. */
function hasOwnRefresh(node: ReactNode): boolean {
  let found = false;
  const visit = (n: ReactNode) => {
    if (found || n === null || n === undefined || typeof n === "boolean") return;
    if (typeof n === "string") { if (/^\s*Atualizar\b/.test(n)) found = true; return; }
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (isValidElement(n)) {
      const props = n.props as { children?: ReactNode; "aria-label"?: unknown; title?: unknown };
      if ([props["aria-label"], props.title].some((v) => typeof v === "string" && /^\s*Atualizar\b/.test(v))) { found = true; return; }
      Children.forEach(props.children, visit);
    }
  };
  visit(node);
  return found;
}

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  badge?: BadgeSpec | null;
  /** `false` esconde o período mesmo quando a casca oferece. */
  period?: boolean;
  /**
   * Período PRÓPRIO da tela (janela de horas, por exemplo), quando ela não usa o global: fica no lugar do período,
   * antes do "Atualizar", para o cabeçalho manter a mesma ordem em todas as telas.
   */
  periodSlot?: ReactNode;
  /**
   * "Atualizar" do cabeçalho. Sem nada, o botão refaz a carga da casca e as consultas abertas.
   * Com `onRefresh`, a tela diz o que mais refazer e quando está ocupada. `false` tira o botão.
   */
  refresh?: { onRefresh?: () => void; busy?: boolean } | false;
  /** Ações da tela. A principal (verde) por último; no máximo uma. */
  actions?: ReactNode;
  /** Só para as peças antigas: não repete o "Atualizar" quando a aba já tem o seu nas ações. */
  legacy?: boolean;
}

/** Cabeçalho único da página: caminho, título, etiqueta, uma linha; à direita período, "Atualizar" e ações. */
export function PageHeader({ title, description, badge, period, periodSlot, refresh, actions, legacy }: PageHeaderProps) {
  const shell = useAdminShell();
  const showPeriod = period !== false && !!shell.period;
  const shellRefresh = shell.refresh;
  const own = refresh === false ? null : refresh;
  const showRefresh = refresh !== false && (!!shellRefresh || !!own?.onRefresh) && !(legacy && hasOwnRefresh(actions));
  const busy = !!shellRefresh?.busy || !!own?.busy;
  const run = () => { shellRefresh?.run(); own?.onRefresh?.(); };
  const synced = shellRefresh?.lastSync;
  const hasRight = showPeriod || !!periodSlot || showRefresh || !!actions;
  return (
    <header className="au-page-head">
      <div className="au-page-id">
        {shell.crumb && <p className="au-crumb"><span>{shell.crumb.section}</span><i aria-hidden>/</i><span>{shell.crumb.label}</span></p>}
        <div className="au-page-title">
          <h1>{title}</h1>
          {badge && <StatusBadge tone={badge.tone} pulse={badge.pulse}>{badge.label}</StatusBadge>}
        </div>
        {description && <p className="au-page-desc">{description}</p>}
      </div>
      {hasRight && (
        <div className="au-page-actions">
          {showRefresh && synced && !shellRefresh?.failed && <span className="au-sync" title="O painel atualiza sozinho a cada minuto.">Atualizado às {hhmm(synced)}</span>}
          {showPeriod && shell.period && <PeriodControl range={shell.period.range} onChange={shell.period.onChange} compact />}
          {periodSlot}
          {showRefresh && (
            <AdminButton className="au-refresh-btn" onClick={run} disabled={busy} aria-label="Atualizar" title={synced ? `Atualizar agora. Última atualização às ${hhmm(synced)}.` : "Atualizar agora"}>
              <RefreshCw aria-hidden className={busy ? "au-spin" : undefined} />
              <span>Atualizar</span>
            </AdminButton>
          )}
          {actions}
        </div>
      )}
    </header>
  );
}

export interface AdminPageProps extends Omit<PageHeaderProps, "legacy"> { children: ReactNode }

/**
 * Esqueleto de toda tela do admin: cabeçalho único e, abaixo, o conteúdo em pilha com 20px entre os blocos.
 * A largura (até 1440px) e o respiro lateral (32/20/16px) vêm daqui: cabeçalho, números, filtros e tabela
 * começam e terminam nas mesmas linhas verticais.
 */
export function AdminPage({ children, ...head }: AdminPageProps) {
  return (
    <div className="au-page">
      <PageHeader {...head} />
      <div className="au-page-body">{children}</div>
    </div>
  );
}

/* ───────────── Configurações ───────────── */

/** Grupo de configurações: uma caixa, linhas `SettingRow`, e o salvar do grupo no pé. */
export function SettingGroup({ title, description, footer, children }: { title: string; description?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className="au-set" aria-label={title}>
      <header className="au-set-head"><h2>{title}</h2>{description && <p>{description}</p>}</header>
      <div>{children}</div>
      {footer && <footer className="au-set-foot">{footer}</footer>}
    </section>
  );
}

/** Uma configuração: à esquerda o nome e uma frase, à direita o controle. */
export function SettingRow({ label, hint, control, htmlFor }: { label: string; hint?: ReactNode; control: ReactNode; htmlFor?: string }) {
  return (
    <div className="au-set-row">
      <div className="au-set-text">
        {htmlFor ? <label className="au-set-label" htmlFor={htmlFor} style={{ display: "block" }}>{label}</label> : <p className="au-set-label">{label}</p>}
        {hint && <p className="au-set-hint">{hint}</p>}
      </div>
      <div className="au-set-control">{control}</div>
    </div>
  );
}
