import "./sistema.css";
import type { ReactNode } from "react";
import { ErrorState, SkeletonRows, type Tone } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";

/** Tom antigo (`ToneTag`) → tom do kit. */
export function kitTone(tone: string): Tone {
  if (tone === "success") return "good";
  if (tone === "warning") return "warn";
  if (tone === "destructive") return "bad";
  if (tone === "info") return "info";
  return "neutral";
}

/** Texto de duas linhas para a célula da tabela, com o texto inteiro no `title`. */
export function Clamp({ children, title, strong, soft }: { children: ReactNode; title?: string; strong?: boolean; soft?: boolean }) {
  return <span className="sis-clamp" title={title} data-strong={strong ? "true" : undefined} data-soft={soft ? "true" : undefined}>{children}</span>;
}

/** Título e texto de apoio numa célula: título numa linha, texto em até duas. */
export function TitledText({ title, text }: { title: string; text: string }) {
  return (
    <span style={{ display: "block", minWidth: 0 }}>
      <span className="sis-title" title={title}>{title || "Sem título"}</span>
      {text && <Clamp title={text} soft>{text}</Clamp>}
    </span>
  );
}

/** "12 de 40 leram" com a barra embaixo. */
export function ReadBar({ text, pct, done }: { text: string; pct: number; done?: boolean }) {
  return (
    <span className="sis-read">
      <span>{text}</span>
      <span className="sis-read-track" data-done={done ? "true" : undefined} role="img" aria-label={`${pct}% leram`}><i style={{ width: `${pct}%` }} /></span>
    </span>
  );
}

/** Carregando e erro dentro de uma ficha. */
export function SheetLoading({ label }: { label: string }) {
  return <div style={{ paddingTop: 16 }}><SkeletonRows rows={4} label={label} /></div>;
}

export function SheetFailed({ title, error, onRetry, retrying }: { title: string; error: unknown; onRetry: () => void; retrying?: boolean }) {
  return <ErrorState title={title} text={friendlyError(error, "Tente de novo em instantes.")} onRetry={onRetry} retrying={retrying} />;
}

/** Plural com número formatado: "1 erro", "12 erros". */
export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
