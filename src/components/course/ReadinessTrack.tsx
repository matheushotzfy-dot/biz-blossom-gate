import "./membros.css";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Readiness, ReadyStepId } from "@/components/course/builder/builderModel";

/**
 * O caminho até a área entregar acesso: Conteúdo, Produto, Publicação. É uma sequência de verdade (sem aula
 * não adianta produto; sem produto, publicar não libera ninguém), por isso os números.
 * `compact` = uma linha no cartão da lista; `full` = com o detalhe de cada passo e ação no passo que falta.
 */
export function ReadinessTrack({ readiness, variant = "full", actions, className }: {
  readiness: Readiness;
  variant?: "compact" | "full";
  /** Botão do passo que falta (só no `full`). */
  actions?: Partial<Record<ReadyStepId, { label: string; onClick: () => void }>>;
  className?: string;
}) {
  const label = readiness.live
    ? "Área pronta: tem aula, produto e está no ar"
    : `${readiness.doneCount} de 3 passos para a área liberar acesso a quem compra`;
  return (
    <ol aria-label={label} className={cn("ma-track", variant === "compact" ? "ma-track-sm" : "ma-track-lg", className)} data-live={readiness.live || undefined}>
      {readiness.steps.map((s, i) => {
        const current = !s.done && readiness.nextStep === s.id;
        const action = variant === "full" && current ? actions?.[s.id] : undefined;
        return (
          <li key={s.id} className="ma-stop" data-done={s.done || undefined} data-current={current || undefined} data-held={s.id === "publish" && readiness.held ? true : undefined}>
            <span className="ma-dot" aria-hidden>{s.done ? <Check strokeWidth={3} /> : i + 1}</span>
            <span className="ma-stop-text">
              <span className="ma-stop-label">{s.label}<span className="sr-only">{s.done ? ", feito" : ", falta"}</span></span>
              {variant === "full" && <span className="ma-stop-detail">{s.detail}</span>}
              {action && (
                <button type="button" onClick={action.onClick} className="ma-stop-action rounded-full">{action.label}</button>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
