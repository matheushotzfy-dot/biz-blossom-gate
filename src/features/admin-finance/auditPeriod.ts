import { useState } from "react";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import type { AdminRange } from "@/features/admin-ui";
import { matchDatePreset, presetRange, type DatePresetId } from "@/pages/admin/adminNav";

/**
 * Período próprio da Auditoria financeira (a aba não usa o período do topo). Guarda o atalho, não as datas:
 * com a tela aberta de um dia para o outro, "30 dias" passa a contar o dia novo.
 */
export function useAuditPeriod(initial: DatePresetId = "30d") {
  const [state, setState] = useState<{ preset: DatePresetId | null; range: AdminRange | null }>({ preset: initial, range: null });
  const range = state.preset ? presetRange(state.preset, todayInSaoPaulo()) : (state.range as AdminRange);
  const onChange = (r: AdminRange) => { const p = matchDatePreset(r, todayInSaoPaulo()); setState(p ? { preset: p, range: null } : { preset: null, range: r }); };
  return { range, onChange };
}
