import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { SETTINGS_KEY, callRpc } from "@/features/admin-settings/settingsApi";
import { parseSettings } from "@/features/admin-settings/settingsModel";

/** Tudo o que a ficha do seller lê fica sob esta chave: invalidar uma vez relê a ficha inteira sem fechá-la. */
export const sellerKey = (userId: string | null | undefined, part?: string) => (part ? ["admin-seller", userId, part] : ["admin-seller", userId]);

export type SellerProfile = Tables<"profiles">;
export type SellerDispute = Pick<Tables<"disputes">, "id" | "transaction_id" | "amount" | "type" | "status" | "reason" | "created_at" | "buyer_name" | "seller_response">;
export type SellerTx = Tables<"transactions">;
export type SellerProduct = Pick<Tables<"products">, "id" | "name" | "price" | "status" | "created_at" | "image_url">;
export type IpLog = { ip: string; user_agent: string | null; country: string | null; source: string | null; created_at: string };
export type Adjustment = Pick<Tables<"balance_adjustments">, "id" | "amount" | "type" | "reason" | "created_at">;

const jsonRecord = z.record(z.unknown()).nullable();
const logSchema = z.object({
  id: z.string(), action: z.string(), entity_type: z.string(), entity_id: z.string().nullable(),
  old_data: jsonRecord.catch(null), new_data: jsonRecord.catch(null), created_at: z.string(),
});
export type ActivityLog = z.infer<typeof logSchema>;

export interface SellerDetail {
  logs: ActivityLog[];
  products: SellerProduct[];
  transactions: SellerTx[];
  fees: Partial<Record<string, number | null>> | null;
  adjustments: Adjustment[];
  disputes: SellerDispute[];
  releaseDays: number | null;
  ips: IpLog[];
  /** Algum histórico chegou no teto (a ficha conta só o que leu). */
  capped: boolean;
}

export const LIMITS = { logs: 300, products: 200, transactions: 1000, adjustments: 200, disputes: 200, ips: 100 } as const;

/** O perfil do seller (a linha toda, como a ficha antiga lia). */
export function useSellerProfile(userId: string | null) {
  return useQuery({
    queryKey: sellerKey(userId, "profile"), enabled: !!userId, staleTime: 15_000,
    queryFn: async (): Promise<SellerProfile> => {
      const { data, error } = await supabase.from("profiles").select("*").eq("user_id", userId as string).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Seller não encontrado.");
      return data as SellerProfile;
    },
  });
}

/** Históricos da ficha, lidos juntos. Se um falhar, a ficha mostra o erro com "Tentar de novo" (nunca "nenhum"). */
export function useSellerDetail(userId: string | null) {
  return useQuery({
    queryKey: sellerKey(userId, "detail"), enabled: !!userId, staleTime: 15_000,
    queryFn: async (): Promise<SellerDetail> => {
      const id = userId as string;
      const [logs, products, txs, fees, adj, disputes, ret, ips] = await Promise.all([
        supabase.from("activity_logs").select("id, action, entity_type, entity_id, old_data, new_data, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(LIMITS.logs),
        supabase.from("products").select("id, name, price, status, created_at, image_url").eq("user_id", id).order("created_at", { ascending: false }).limit(LIMITS.products),
        supabase.from("transactions").select("*").eq("user_id", id).eq("is_simulated", false).order("created_at", { ascending: false }).limit(LIMITS.transactions),
        supabase.from("custom_user_fees").select("pix_percentage, pix_fixed, card_percentage, card_fixed, boleto_percentage, boleto_fixed, withdrawal_fee, max_ticket").eq("user_id", id).maybeSingle(),
        supabase.from("balance_adjustments").select("id, amount, type, reason, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(LIMITS.adjustments),
        // `buyer_name` e `seller_response` entram agora: antes o comprador ficava vazio e a situação sempre "Aguardando defesa".
        supabase.from("disputes").select("id, transaction_id, amount, type, status, reason, created_at, buyer_name, seller_response").eq("seller_user_id", id).order("created_at", { ascending: false }).limit(LIMITS.disputes),
        supabase.from("retention_settings").select("card_release_days").eq("user_id", id).maybeSingle(),
        supabase.from("ip_logs").select("ip, user_agent, country, source, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(LIMITS.ips),
      ]);
      const failed = [logs, products, txs, fees, adj, disputes, ret, ips].find((r) => r.error);
      if (failed?.error) throw failed.error;
      const parsed = z.array(logSchema).safeParse(logs.data ?? []);
      const out: SellerDetail = {
        logs: parsed.success ? parsed.data : [],
        products: (products.data ?? []) as SellerProduct[],
        transactions: (txs.data ?? []) as SellerTx[],
        fees: (fees.data ?? null) as SellerDetail["fees"],
        adjustments: (adj.data ?? []) as Adjustment[],
        disputes: (disputes.data ?? []) as SellerDispute[],
        releaseDays: (ret.data as { card_release_days?: number | null } | null)?.card_release_days ?? null,
        ips: (ips.data ?? []) as IpLog[],
        capped: false,
      };
      out.capped = out.transactions.length >= LIMITS.transactions || out.products.length >= LIMITS.products || out.disputes.length >= LIMITS.disputes || out.logs.length >= LIMITS.logs;
      return out;
    },
  });
}

/** Observações internas (`seller_admin_notes`). À parte: se falhar, só o salvar delas fica travado. */
export function useSellerAdminNotes(userId: string | null) {
  return useQuery({
    queryKey: sellerKey(userId, "admin-notes"), enabled: !!userId, staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("seller_admin_notes").select("notes").eq("user_id", userId as string).maybeSingle();
      if (error) throw error;
      return (data?.notes as string | null | undefined) ?? "";
    },
  });
}

/** E-mail confirmado? Pela edge `admin-set-email-verified` (`action: "status"`). Falha vira erro, não "Conferindo…" para sempre. */
export function useEmailVerified(userId: string | null) {
  return useQuery({
    queryKey: sellerKey(userId, "email"), enabled: !!userId, staleTime: 15_000, retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("admin-set-email-verified", { body: { targetUserId: userId, action: "status" } });
      if (error || !data?.success) throw error ?? new Error("Não foi possível conferir o e-mail.");
      return !!data.verified;
    },
  });
}

/** Limite por venda em vigor (`get_user_max_ticket`). */
export function useMaxTicket(userId: string | null) {
  return useQuery({
    queryKey: sellerKey(userId, "max-ticket"), enabled: !!userId, staleTime: 15_000, retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_user_max_ticket", { _user_id: userId as string });
      if (error) throw error;
      return data === null || data === undefined ? null : Number(data);
    },
  });
}

/** Bloqueio de saques para análise (`seller_withdrawal_blocks`). */
export function useWithdrawalBlock(userId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["withdrawal-block", user?.id, userId], enabled: !!userId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("seller_withdrawal_blocks").select("active, reason").eq("seller_user_id", userId as string).maybeSingle();
      if (error) throw error;
      return (data ?? null) as { active: boolean; reason: string | null } | null;
    },
  });
}

export interface ManagerOption { user_id: string; name: string }
/** Gerentes que podem receber a carteira e quem é o padrão (`manager_settings.auto_assign_new_sellers`). */
export function useManagers(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-seller-managers"], enabled, staleTime: 60_000,
    queryFn: async () => {
      const [{ data: roles, error: e1 }, { data: settings, error: e2 }] = await Promise.all([
        supabase.from("user_roles").select("user_id").eq("role", "manager"),
        supabase.from("manager_settings" as never).select("manager_user_id, auto_assign_new_sellers"),
      ]);
      if (e1 || e2) throw e1 ?? e2;
      const ids = (roles ?? []).map((r) => r.user_id);
      let list: ManagerOption[] = [];
      if (ids.length) {
        const { data, error } = await supabase.from("profiles").select("user_id, full_name, email").in("user_id", ids);
        if (error) throw error;
        list = (data ?? []).map((p) => ({ user_id: p.user_id, name: p.full_name || p.email || "Gerente sem nome" }));
      }
      const def = ((settings ?? []) as unknown as { manager_user_id: string; auto_assign_new_sellers: boolean }[]).find((s) => s.auto_assign_new_sellers)?.manager_user_id ?? null;
      return { list, defaultId: def, defaultName: def ? list.find((m) => m.user_id === def)?.name ?? "gerente sem nome" : null };
    },
  });
}

/** Prazo padrão do cartão (para dizer qual é o "padrão da plataforma"). Mesma consulta da tela Configurações. */
export function usePlatformReleaseDays(enabled: boolean) {
  return useQuery({
    queryKey: SETTINGS_KEY, enabled, staleTime: 60_000,
    queryFn: async () => parseSettings(await callRpc("get_admin_settings")),
    select: (s) => s.release.globalDays,
  });
}

/** Relê a ficha aberta, a lista e os números que dependem do seller, sem fechar a ficha nem trocar de aba. */
export function useReloadSeller() {
  const qc = useQueryClient();
  return (userId: string | null | undefined) => {
    void qc.invalidateQueries({ queryKey: ["admin-seller", userId] });
    void qc.invalidateQueries({ queryKey: ["seller-360"] });
    void qc.invalidateQueries({ queryKey: ["seller-wd"] });
    void qc.invalidateQueries({ queryKey: ["seller-tx"] });
    void qc.invalidateQueries({ queryKey: ["admin-sellers-page"] });
    void qc.invalidateQueries({ queryKey: ["admin-queues"] });
  };
}
