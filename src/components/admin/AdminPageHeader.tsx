import type { ReactNode } from "react";
import { PageHeader, type Tone } from "@/features/admin-ui";

type StatusTone = "success" | "warning" | "info" | "neutral" | "destructive";
const TONE: Record<StatusTone, Tone> = { success: "good", warning: "warn", info: "info", neutral: "neutral", destructive: "bad" };

/**
 * LEGADO: use `AdminPage` (`src/features/admin-ui`), que já traz o cabeçalho.
 * Mantido com a mesma API para as abas ainda não migradas: desenha o cabeçalho novo (caminho, título, etiqueta,
 * frase; à direita o período e o "Atualizar" da casca e as ações da aba). Fora da casca do admin (painel da
 * equipe) mostra só título, etiqueta, frase e ações. `eyebrow` continua aceito e não é desenhado.
 */
export function AdminPageHeader({ title, subtitle, status, actions }: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  status?: { tone: StatusTone; label: string; pulse?: boolean };
  actions?: ReactNode;
}) {
  return (
    <PageHeader legacy title={title} description={subtitle}
      badge={status ? { tone: TONE[status.tone] ?? "neutral", label: status.label, pulse: status.pulse } : null} actions={actions} />
  );
}
