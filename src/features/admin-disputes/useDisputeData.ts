import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tx } from "@/features/admin-transactions/transactionsModel";
import { PAGE_SIZE, parseDisputesPage, parseEvents, parseFeePolicy, type StatusFilter, type TypeFilter } from "./disputesModel";

/** Tudo daqui começa com "admin-disputes": o canal em tempo real invalida a tela inteira de uma vez. */
export const DISPUTES_KEY = ["admin-disputes"] as const;

async function fetchPage(args: { type: TypeFilter; status: StatusFilter; search: string | null; page: number; size: number }) {
  const { data, error } = await supabase.rpc("get_admin_disputes_page" as never, {
    _type: args.type === "all" ? null : args.type, _status: args.status, _search: args.search || null, _page: args.page, _page_size: args.size,
  } as never);
  if (error) throw error;
  return parseDisputesPage(data);
}

/** A lista, com os filtros da tela. */
export function useDisputesPage(type: TypeFilter, status: StatusFilter, search: string, page: number) {
  return useQuery({
    queryKey: [...DISPUTES_KEY, "list", type, status, search, page],
    queryFn: () => fetchPage({ type, status, search, page, size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
}

/** Números do topo: do tipo escolhido, sem a busca (não mudam com o que se digita). Uma linha só, o que vale é o `summary`. */
export function useDisputesOverview(type: TypeFilter) {
  return useQuery({
    queryKey: [...DISPUTES_KEY, "overview", type],
    queryFn: async () => (await fetchPage({ type, status: "active", search: null, page: 1, size: 1 })).summary,
    placeholderData: keepPreviousData,
  });
}

/**
 * A disputa aberta na ficha, relida pelo próprio código (a busca do servidor também procura pelo id): a ficha não
 * depende de a linha continuar na página e mostra o que mudou se outra pessoa agiu.
 */
export function useDisputeOne(id: string | null) {
  return useQuery({
    queryKey: [...DISPUTES_KEY, "one", id],
    enabled: !!id,
    queryFn: async () => (await fetchPage({ type: "all", status: "all", search: id, page: 1, size: 5 })).items.find((i) => i.id === id) ?? null,
  });
}

export function useDisputeEvents(id: string | null) {
  return useQuery({
    queryKey: [...DISPUTES_KEY, "events", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_dispute_events" as never, { _id: id } as never);
      if (error) throw error;
      return parseEvents(data);
    },
  });
}

/** A venda da disputa, inteira: alimenta a ficha da venda (a mesma de Transações) e a conta da taxa na decisão. */
export function useDisputeSale(transactionId: string | null) {
  return useQuery({
    queryKey: [...DISPUTES_KEY, "sale", transactionId],
    enabled: !!transactionId,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("transactions").select("*").eq("id", transactionId as string).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Tx | null;
    },
  });
}

/** Regra de Configurações sobre a taxa da venda em reembolso, MED e chargeback (só leitura). */
export function useFeePolicy(enabled: boolean) {
  return useQuery({
    queryKey: [...DISPUTES_KEY, "fee-policy"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_refund_fee_policy" as never);
      if (error) throw error;
      return parseFeePolicy(data);
    },
  });
}
