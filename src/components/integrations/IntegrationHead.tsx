import type { ReactNode } from "react";
import "./integrations.css";

/**
 * Cabeçalho das três abas de Integrações (Apps, Webhooks, Credenciais de API): título, uma linha do que é e as
 * ações. Antes cada aba tinha o seu (sem título, 30px, 36px). Fica menor que o `PageHead` porque as pílulas do hub
 * já dizem onde a pessoa está.
 */
export function IntegrationHead({ title, text, actions }: { title: string; text: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between md:gap-6">
      <div className="min-w-0">
        <h1 className="ig-head-title font-heading font-extrabold text-foreground">{title}</h1>
        <p className="mt-1 max-w-[64ch] text-[14.5px] leading-relaxed text-muted-foreground">{text}</p>
      </div>
      {actions && <div className="vp-head-actions flex flex-wrap items-center gap-2 md:shrink-0 md:justify-end">{actions}</div>}
    </header>
  );
}
