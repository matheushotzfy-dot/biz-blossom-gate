import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { AutoConfig } from "./AutoApprovalDialog";
import type { Adjustment, PixKeyRow, SellerState } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals">;

/** Tudo o que a tela de Saques lê fica sob esta chave: a casca relê, a tela invalida depois de decidir. */
export const WD_KEY = ["admin-wd"] as const;
export const PENDING_CAP = 2000;
export const DECIDED_CAP = 2000;
const CHUNK = 150;

export interface ListResult { rows: Withdrawal[]; total: number }

/**
 * Pendentes de QUALQUER data, do mais antigo para o mais novo, com a contagem exata do servidor.
 * (A carga da casca corta em 5.000 linhas misturando decididos, e cortava justamente os pendentes mais antigos.)
 */
export function usePendingWithdrawals() {
  return useQuery({
    queryKey: [...WD_KEY, "pending"],
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<ListResult> => {
      const { data, error, count } = await supabase.from("withdrawals").select("*", { count: "exact" })
        .eq("status", "pending").order("created_at", { ascending: true }).limit(PENDING_CAP);
      if (error) throw error;
      const rows = (data ?? []) as Withdrawal[];
      return { rows, total: count ?? rows.length };
    },
  });
}

/** Decididos (aprovados e recusados) pela data da DECISÃO dentro do período, mais novos primeiro. */
export function useDecidedWithdrawals(range: { from: Date; to: Date }) {
  const from = range.from.toISOString();
  const to = range.to.toISOString();
  return useQuery({
    queryKey: [...WD_KEY, "decided", from, to],
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<ListResult> => {
      const { data, error, count } = await supabase.from("withdrawals").select("*", { count: "exact" })
        .in("status", ["approved", "rejected"]).gte("processed_at", from).lte("processed_at", to)
        .order("processed_at", { ascending: false }).limit(DECIDED_CAP);
      if (error) throw error;
      const rows = (data ?? []) as Withdrawal[];
      return { rows, total: count ?? rows.length };
    },
  });
}

const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

/** Bloqueio de saque e situação da conta de cada seller (o admin lê as duas tabelas). */
export async function fetchSellerStates(ids: string[]): Promise<Map<string, SellerState>> {
  const out = new Map<string, SellerState>();
  for (const part of chunks([...new Set(ids)].sort())) {
    const [blocks, people] = await Promise.all([
      supabase.from("seller_withdrawal_blocks").select("seller_user_id, reason, updated_at, active").in("seller_user_id", part).eq("active", true),
      supabase.from("profiles").select("user_id, account_status, frozen, balance_frozen, created_at").in("user_id", part),
    ]);
    if (blocks.error) throw blocks.error;
    if (people.error) throw people.error;
    const blockOf = new Map(((blocks.data ?? []) as { seller_user_id: string; reason: string; updated_at: string | null; active: boolean }[])
      .filter((b) => b.active).map((b) => [b.seller_user_id, b]));
    for (const id of part) {
      const p = ((people.data ?? []) as { user_id: string; account_status: string | null; frozen: boolean | null; balance_frozen: boolean | null; created_at: string | null }[]).find((x) => x.user_id === id);
      const b = blockOf.get(id);
      out.set(id, {
        block: b ? { reason: b.reason, since: b.updated_at } : null,
        accountStatus: p?.account_status ?? null, frozen: !!p?.frozen, balanceFrozen: !!p?.balance_frozen, createdAt: p?.created_at ?? null,
      });
    }
  }
  return out;
}

export function useSellerStates(ids: string[]) {
  const key = [...new Set(ids)].sort();
  return useQuery({
    queryKey: [...WD_KEY, "sellers", key.join(",")],
    enabled: key.length > 0,
    refetchOnWindowFocus: true,
    queryFn: () => fetchSellerStates(key),
  });
}

export function useAutoWithdraw() {
  return useQuery({
    queryKey: [...WD_KEY, "auto"],
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.from("seller_auto_withdraw").select("id, user_id, enabled, target_amount, pix_key_id, updated_at");
      if (error) throw error;
      return (data ?? []) as AutoConfig[];
    },
  });
}

export const ADJUSTMENTS_CAP = 300;
export function useAdjustments() {
  return useQuery({
    queryKey: [...WD_KEY, "adjustments"],
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.from("balance_adjustments").select("id, user_id, amount, type, reason, admin_user_id, created_at")
        .order("created_at", { ascending: false }).limit(ADJUSTMENTS_CAP);
      if (error) throw error;
      return (data ?? []) as Adjustment[];
    },
  });
}

/** Todas as chaves Pix do seller (o servidor conta cada chamada no limite de 30 a cada 10 minutos e audita). */
export async function revealPixKeys(userId: string): Promise<PixKeyRow[]> {
  const { data, error } = await supabase.rpc("admin_reveal_pix_keys", { _user_id: userId });
  if (error) throw error;
  return (data as PixKeyRow[] | null) ?? [];
}
