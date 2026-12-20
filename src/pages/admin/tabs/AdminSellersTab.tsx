import { useState } from "react";
import type { Tables } from "@/integrations/supabase/types";
import { SellersDirectory } from "@/features/admin-finance/SellersDirectory";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { dateKey } from "@/features/admin-finance/overviewModel";

interface Props {
  profiles: Tables<"profiles">[];
  transactions: Tables<"transactions">[];
  withdrawals: Tables<"withdrawals">[];
  onReload: () => void;
  fmtCurrency: (v: number) => string;
  isAdmin?: boolean;
  dateRange: { from: Date; to: Date };
}

/**
 * Sellers: a lista de contas no período do cabeçalho e a ficha do seller (`SellerSheet`), que é a mesma do Ranking de
 * sellers e dos Sellers inativos. Toda ação da ficha (aprovar, recusar, congelar, bloquear saques, banir, entrar como o
 * seller, taxas, prazos, retenção, cripto, disputas, reembolsos, blacklist) mora lá. Só o administrador abre esta aba.
 */
export default function AdminSellersTab({ isAdmin = false, dateRange }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  if (!isAdmin) return null;
  return (
    // trocar o período refaz a lista e volta para a primeira página
    <SellersDirectory key={`${dateKey(dateRange.from)}:${dateKey(dateRange.to)}`} range={dateRange} enabled onOpen={setOpen}>
      <SellerSheet userId={open} onClose={() => setOpen(null)} />
    </SellersDirectory>
  );
}
