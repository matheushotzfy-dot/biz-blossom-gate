/**
 * Leituras e decisões da aba Verificações. Fila por `get_admin_kyc_queue`; decisões por `admin_approve_seller_decision`
 * (modo de gerente + situação esperada) e `admin_reject_kyc`.
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { REVENUE_OPTIONS, SEGMENT_OPTIONS } from "@/features/auth/authModel";
import { parseQueue, type QueueFilter } from "@/features/kyc/kycReviewModel";
import { PAGE_SIZE, type ManagerMode } from "./kycAdmin";

export const kycQueueKey = (status: QueueFilter, search: string, page: number) => ["admin-kyc", status, search, page] as const;

export async function fetchQueue(status: QueueFilter, search: string, page: number) {
  const { data, error } = await supabase.rpc("get_admin_kyc_queue", { _status: status, _search: search || null, _page: page, _page_size: PAGE_SIZE });
  if (error) throw error;
  return parseQueue(data);
}

export function useKycQueue(status: QueueFilter, search: string, page: number) {
  return useQuery({
    queryKey: kycQueueKey(status, search, page),
    queryFn: () => fetchQueue(status, search, page),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

/** Gerente com vínculo ativo da conta (`null` = nenhum). Só o admin lê o histórico de vínculos. */
export function useCurrentManager(sellerId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["admin-kyc-manager", sellerId],
    enabled: !!sellerId && enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<{ id: string; name: string } | null> => {
      const { data, error } = await supabase.from("manager_seller_assignments").select("manager_user_id, started_at")
        .eq("seller_user_id", sellerId as string).is("ended_at", null).order("started_at", { ascending: false }).limit(1);
      if (error) throw error;
      const id = (data ?? [])[0]?.manager_user_id as string | undefined;
      if (!id) return null;
      const { data: p, error: e2 } = await supabase.from("profiles").select("full_name, email").eq("user_id", id).maybeSingle();
      if (e2) throw e2;
      return { id, name: p?.full_name || p?.email || "gerente sem nome" };
    },
  });
}

const labelOf = (list: ReadonlyArray<{ value: string; label: string }>, v: string | null | undefined) => (v ? list.find((o) => o.value === v)?.label ?? v : null);

/** O que o seller declarou no cadastro (segmento e faturamento), para ajudar a decidir. */
export function useSignupInfo(sellerId: string | null) {
  return useQuery({
    queryKey: ["admin-seller-signup-info", sellerId, "kyc"],
    enabled: !!sellerId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("seller_signup_info").select("business_segment, monthly_revenue_band").eq("user_id", sellerId as string).maybeSingle();
      if (error) throw error;
      return { segment: labelOf(SEGMENT_OPTIONS, data?.business_segment), revenue: labelOf(REVENUE_OPTIONS, data?.monthly_revenue_band) };
    },
  });
}

export interface ApproveResult { managerId: string | null; managerChanged: boolean }

/** Aprova. `expected` é a situação que a tela mostrou: se mudou no meio, o servidor recusa. */
export async function approveKyc(seller: string, mode: ManagerMode, manager: string | null, expected: string): Promise<ApproveResult> {
  const { data, error } = await supabase.rpc("admin_approve_seller_decision" as never, { _seller: seller, _manager_mode: mode, _manager: manager, _expected_status: expected } as never);
  if (error) throw error;
  const r = (data ?? {}) as { manager_user_id?: string | null; manager_changed?: boolean };
  return { managerId: r.manager_user_id ?? null, managerChanged: r.manager_changed === true };
}

export class StaleStatusError extends Error {
  constructor() { super("not pending"); }
}

/**
 * Reprova. `admin_reject_kyc` não confere a situação (pedido ao coordenador), então a tela relê a situação logo antes
 * e não manda nada se ela mudou. Diminui a janela, não fecha: a conferência de verdade tem de ser do servidor.
 */
export async function rejectKyc(seller: string, reason: string, expected: string): Promise<void> {
  const { data, error: readError } = await supabase.from("profiles").select("account_status").eq("user_id", seller).maybeSingle();
  if (readError) throw new Error("Não foi possível conferir a situação da conta. Tente de novo.");
  if (data && data.account_status !== expected) throw new StaleStatusError();
  const { error } = await supabase.rpc("admin_reject_kyc", { _user_id: seller, _reason: reason });
  if (error) throw error;
}
