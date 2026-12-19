import type { ReactNode } from "react";
import "@/features/admin-ui/admin.css";
import { cn } from "@/lib/utils";

/**
 * "Aprovadas · 12" vira o nome e a contagem ao lado. O nome falado continua o texto inteiro (`aria-label`),
 * então quem procura o botão pelo texto antigo continua achando.
 */
export function splitCount(label: ReactNode): { text: ReactNode; count?: string; full?: string } {
  if (typeof label !== "string") return { text: label };
  const at = label.lastIndexOf(" · ");
  if (at < 0 || !/^\d/.test(label.slice(at + 3))) return { text: label };
  return { text: label.slice(0, at), count: label.slice(at + 3), full: label };
}

/**
 * LEGADO: pílula de escolha dos painéis e popups do admin. Em tela nova use `Segmented` (filtro) ou, em formulário,
 * as escolhas do kit de popups (`ChoiceGrid`). O contorno é `border` de verdade (classe `au-chip`): em `box-shadow`
 * ele sumia fora dos popups, porque a regra das superfícies planas zera sombra.
 */
export function Chip({ active, onClick, children, className }: { active: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  const part = splitCount(children);
  return (
    <button type="button" aria-pressed={active} aria-label={part.full} onClick={onClick} className={cn("au-chip", className)}>
      {part.text}
      {part.count && <span className="au-seg-count">{part.count}</span>}
    </button>
  );
}
