import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { AutoConfig } from "./AutoApprovalDialog";
import { parseCryptoCheck, parseRevealedKey, parseWdPage, type Adjustment, type CryptoCheck, type RevealedKey, type WdPage } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals">;

/** Tudo o que a tela de Saques lê fica sob esta chave: a casca relê, a tela invalida depois de decidir. */
export const WD_KEY = ["admin-wd"] as const;
const PAGE_MAX = 100;
/** No modo de varredura (filtro que só a tela sabe aplicar) a tela lê no máximo isto e avisa se houver mais. */
export const SCAN_CAP = 2000;

export type WdStatusParam = "pending" | "approved" | "rejected" | "all";
export type WdTypeParam = "all" | "pix" | "crypto" | "pix_copy_paste" | "bank";
export interface WdPageParams {
  status: WdStatusParam;
  type: WdTypeParam;
  search: string;
  /** Período dos DECIDIDOS (data da decisão). Pendentes entram sempre, de qualquer data. */
  from: string | null;
  to: string | null;
  page: number;
  pageSize: number;
}

/** Uma página da fila, montada no servidor (`get_admin_withdrawals_page`), com o resumo por situação e a fila inteira. */
export async function fetchWithdrawalsPage(p: WdPageParams): Promise<WdPage> {
  const { data, error } = await supabase.rpc("get_admin_withdrawals_page" as never, {
    _status: p.status, _type: p.type, _search: p.search.trim() ? p.search.trim().slice(0, 120) : null,
    _from: p.from, _to: p.to, _page: p.page, _page_size: Math.min(p.pageSize, PAGE_MAX),
  } as never);
  if (error) throw error;
  return parseWdPage(data);
}

export interface WdList extends WdPage { scanned: boolean; capped: boolean }

/**
 * A lista da tela. Sem filtro local: uma página do servidor. Com filtro que o servidor não tem (alerta, origem): lê
 * as páginas de 100 em 100 até o fim (no máximo `SCAN_CAP`) e quem pagina é a tela; `capped` avisa se cortou.
 */
export function useWithdrawalsList(params: WdPageParams, scan: boolean) {
  const key = scan ? { ...params, page: 0, pageSize: PAGE_MAX } : params;
  return useQuery({
    queryKey: [...WD_KEY, scan ? "scan" : "page", key],
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<WdList> => {
      if (!scan) return { ...(await fetchWithdrawalsPage(params)), scanned: false, capped: false };
      const first = await fetchWithdrawalsPage({ ...params, page: 1, pageSize: PAGE_MAX });
      const items = [...first.items];
      let page = 1;
      while (items.length < first.total && items.length < SCAN_CAP) {
        page += 1;
        const next = await fetchWithdrawalsPage({ ...params, page, pageSize: PAGE_MAX });
        if (next.items.length === 0) break;
        items.push(...next.items);
      }
      return { ...first, items: items.slice(0, SCAN_CAP), scanned: true, capped: first.total > SCAN_CAP };
    },
  });
}

/** Números do topo: a fila inteira e os decididos do período, sem os filtros da lista (uma linha só). */
export function useWithdrawalsOverview(from: string | null, to: string | null) {
  return useQuery({
    queryKey: [...WD_KEY, "overview", from, to],
    refetchOnWindowFocus: true,
    queryFn: () => fetchWithdrawalsPage({ status: "pending", type: "all", search: "", from, to, page: 1, pageSize: 1 }),
  });
}

/** O pedido inteiro (copia e cola, cotação, comprovante), lido ao abrir a ficha. */
export function useWithdrawalRow(id: string | null) {
  return useQuery({
    queryKey: [...WD_KEY, "row", id],
    enabled: !!id,
    queryFn: async (): Promise<Withdrawal | null> => {
      const { data, error } = await supabase.from("withdrawals").select("*").eq("id", id as string).maybeSingle();
      if (error) throw error;
      return (data as Withdrawal | null) ?? null;
    },
  });
}

/** O que impede pagar este saque em cripto agora. Só leitura; o servidor repete a conferência no fechamento. */
export async function checkCryptoWithdrawal(id: string): Promise<CryptoCheck> {
  const { data, error } = await supabase.rpc("admin_crypto_withdrawal_check" as never, { _id: id } as never);
  if (error) throw error;
  return parseCryptoCheck(data);
}

/** A chave Pix GRAVADA NO PEDIDO (senha recente, 60 por 10 minutos, auditada no servidor). */
export async function revealWithdrawalPixKey(id: string): Promise<RevealedKey> {
  const { data, error } = await supabase.rpc("admin_reveal_withdrawal_pix_key" as never, { _id: id } as never);
  if (error) throw error;
  return parseRevealedKey(data);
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
