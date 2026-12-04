import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pílula de escolha dos painéis do admin. Não usa `ChoiceChip`: ele leva a classe `border`, e no painel do admin a regra
 * `.admin-shell button.border` pinta o fundo de branco com `!important`, apagando o destaque da opção ativa.
 * O estado ativo vem de `.vp-pill[aria-pressed="true"]`; o contorno das inativas vai em `box-shadow` INLINE: escrito como classe (`shadow-[…var(--border)…]`) o nome da classe tem "border" e a regra legada o anula.
 */
/**
 * "Aprovadas · 12" vira o nome e a contagem numa bolinha. O nome falado continua o texto inteiro (`aria-label`),
 * então quem procura o botão pelo texto antigo continua achando.
 */
export function splitCount(label: ReactNode): { text: ReactNode; count?: string; full?: string } {
  if (typeof label !== "string") return { text: label };
  const at = label.lastIndexOf(" · ");
  if (at < 0 || !/^\d/.test(label.slice(at + 3))) return { text: label };
  return { text: label.slice(0, at), count: label.slice(at + 3), full: label };
}

export function Chip({ active, onClick, children, className }: { active: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  const part = splitCount(children);
  return (
    <button type="button" aria-pressed={active} aria-label={part.full} onClick={onClick}
      style={active ? undefined : { boxShadow: "inset 0 0 0 1px hsl(var(--border))" }}
      className={cn("vp-pill justify-center font-semibold", className)}>
      {part.text}
      {part.count && <span className="ax-count">{part.count}</span>}
    </button>
  );
}
