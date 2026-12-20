import StaffManagementTab from "./StaffManagementTab";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  profiles: Tables<"profiles">[];
  onReload: () => void;
}

/**
 * Gerentes (e a visão Carteiras). O painel "Limites mínimos de taxas para gerentes" saiu: gravava em
 * `manager_fee_limits`, que nenhuma função lê; o piso que vale é o de cada conta (`staff_fee_limits`), na ficha.
 */
export default function AdminManagersTab({ profiles, onReload }: Props) {
  return <StaffManagementTab profiles={profiles} onReload={onReload} role="manager" />;
}
