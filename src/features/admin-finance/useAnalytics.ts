import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { analyticsSchema, type AnalyticsFilters } from "./analyticsModel";
import { useOverviewMetrics } from "./AdminOverviewMetrics";
import { dateKey } from "./overviewModel";

/**
 * Análises: `get_admin_analytics_detail` (resumo, série diária e a página de sellers; mesma chave do Ranking de
 * sellers) e os números de venda da MESMA consulta da Visão geral (`useOverviewMetrics`).
 * Paginar, ordenar ou buscar mantém o dado anterior na tela até o novo chegar: o resumo não depende dos
 * filtros, então os números e os gráficos não somem a cada clique.
 */
export function useAnalytics(range: { from: Date; to: Date }, filters: AnalyticsFilters) {
  const { user } = useAuth();
  const from = dateKey(range.from), to = dateKey(range.to);
  const details = useQuery({
    queryKey: ["admin-analytics-detail", user?.id, from, to, filters], enabled: Boolean(user), staleTime: 60000, retry: 1,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const res = await supabase.rpc("get_admin_analytics_detail", { _from: from, _to: to, _page: filters.page, _search: filters.search, _selling_only: filters.sellingOnly, _sort: filters.sort }).abortSignal(signal);
      if (res.error) throw res.error;
      return analyticsSchema.parse(res.data);
    },
  });
  const overview = useOverviewMetrics(range);
  return { details, overview };
}
