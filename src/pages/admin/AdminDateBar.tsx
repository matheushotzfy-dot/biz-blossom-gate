/**
 * LEGADO: o período agora é `PeriodControl` (`src/features/admin-ui`) e quem o desenha é o cabeçalho da página
 * (`AdminPage`). Este arquivo fica como o mesmo componente, com a mesma API, para o painel da equipe.
 */
import { PeriodControl, type AdminRange } from "@/features/admin-ui/controls";

export type { AdminRange };

interface Props {
  range: AdminRange;
  onChange: (range: AdminRange) => void;
  /** Força o botão único, mesmo em tela larga. */
  compact?: boolean;
}

export default function AdminDateBar(props: Props) {
  return <PeriodControl {...props} />;
}
