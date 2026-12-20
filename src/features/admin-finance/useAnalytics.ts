import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { analyticsSellersPageSchema, analyticsSummarySchema, type AnalyticsFilters } from "./analyticsModel";
import { useOverviewMetrics } from "./AdminOverviewMetrics";
import { dateKey } from "./overviewModel";

/**
 * Análises, em três leituras independentes (rodada 5, B26):
 * - `summary`: `get_admin_analytics_summary` (números, operação e série diária). A chave só tem o período: buscar,
 *   paginar, ordenar ou filtrar NÃO refaz o resumo.
 * - `sellers`: `get_admin_analytics_sellers_page` (página de 25). Mantém a página anterior na tela até a nova chegar.
 * - `overview`: os números de venda da MESMA consulta da Visão geral (`useOverviewMetrics`).
 * A antiga `get_admin_analytics_detail` continua no banco, mas esta tela não a chama mais.
 */
export function useAnalytics(range: { from: Date; to: Date }, filters: AnalyticsFilters) {
  const { user } = useAuth();
  const from = dateKey(range.from), to = dateKey(range.to);
  const summary = useAnalyticsSummary(from, to, Boolean(user), user?.id);
  const sellers = useAnalyticsSellersPage(from, to, filters, Boolean(user), user?.id);
  const overview = useOverviewMetrics(range);
  return { summary, sellers, overview };
}

/** Resumo do período (Análises e Ranking de sellers usam a mesma chave). Só o período entra na chave. */
export function useAnalyticsSummary(from: string, to: string, enabled: boolean, userId?: string) {
  return useQuery({
    queryKey: ["admin-analytics-summary", userId, from, to], enabled, staleTime: 60000, retry: 1,
    queryFn: async ({ signal }) => {
      const res = await supabase.rpc("get_admin_analytics_summary" as never, { _from: from, _to: to } as never).abortSignal(signal);
      if (res.error) throw res.error;
      return analyticsSummarySchema.parse(res.data);
    },
  });
}

/** Página de sellers do período (Análises e Ranking de sellers usam a mesma chave). */
export function useAnalyticsSellersPage(from: string, to: string, filters: AnalyticsFilters, enabled: boolean, userId?: string) {
  return useQuery({
    queryKey: ["admin-analytics-sellers", userId, from, to, filters], enabled, staleTime: 60000, retry: 1,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const res = await supabase.rpc("get_admin_analytics_sellers_page" as never, {
        _from: from, _to: to, _page: filters.page, _search: filters.search, _selling_only: filters.sellingOnly, _sort: filters.sort,
      } as never).abortSignal(signal);
      if (res.error) throw res.error;
      return analyticsSellersPageSchema.parse(res.data);
    },
  });
}
