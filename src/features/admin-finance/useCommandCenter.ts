import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { commandCenterSchema, saoPauloBounds, type DeliveryKind, type FailedDelivery } from "./commandCenterModel";

/**
 * Saúde da operação agora (`get_admin_command_center`). Só esta consulta: os números do período vêm de
 * `useOverviewMetrics` (a mesma consulta da Visão geral), então uma falha lá não apaga as filas daqui.
 * O "Atualizar" do cabeçalho relê as duas; sozinha ela relê a cada minuto com a aba visível.
 */
export function useCommandCenter(dateRange: { from: Date; to: Date }) {
  const { user } = useAuth();
  const { from, to } = saoPauloBounds(dateRange);
  return useQuery({
    queryKey: ["admin-command-center", user?.id, from, to],
    enabled: Boolean(user), staleTime: 30_000, refetchInterval: 60_000,
    refetchIntervalInBackground: false, retry: 1,
    queryFn: async ({ signal }) => {
      const res = await supabase.rpc("get_admin_command_center", { _from: from, _to: to }).abortSignal(signal);
      if (res.error) throw res.error;
      return commandCenterSchema.parse(res.data);
    },
  });
}

const SINCE_HOURS = 24;
export const FAILED_LIMIT = 50;
const FAILED = ["exhausted", "failed"];
type Row = { id: string; user_id: string; transaction_id: string | null; event: string; attempt: number; status: string; response_status: number | null; response_body: string | null; error: string | null; next_retry_at: string | null; created_at: string; webhook_config_id?: string; app_name?: string };

/**
 * Entregas que falharam de vez nas últimas 24 h (webhooks dos sellers e eventos das integrações), as mesmas que o
 * servidor conta no Centro de comando. Leitura direta: o admin tem SELECT nas duas tabelas. Só lê com a aba aberta.
 */
export function useFailedDeliveries(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["admin-cc-failed-deliveries", user?.id],
    enabled: enabled && Boolean(user), staleTime: 30_000, retry: 1,
    queryFn: async (): Promise<Record<DeliveryKind, FailedDelivery[]>> => {
      const since = new Date(Date.now() - SINCE_HOURS * 3_600_000).toISOString();
      const cols = "id,user_id,transaction_id,event,attempt,status,response_status,response_body,error,next_retry_at,created_at";
      const [wh, ap] = await Promise.all([
        supabase.from("webhook_deliveries").select(`${cols},webhook_config_id`).in("status", FAILED).gte("created_at", since).order("created_at", { ascending: false }).limit(FAILED_LIMIT),
        supabase.from("app_deliveries").select(`${cols},app_name`).in("status", FAILED).gte("created_at", since).order("created_at", { ascending: false }).limit(FAILED_LIMIT),
      ]);
      if (wh.error) throw wh.error;
      if (ap.error) throw ap.error;
      const whRows = (wh.data ?? []) as unknown as Row[];
      const apRows = (ap.data ?? []) as unknown as Row[];
      const users = [...new Set([...whRows, ...apRows].map((r) => r.user_id))];
      const configs = [...new Set(whRows.map((r) => r.webhook_config_id).filter(Boolean) as string[])];
      // nome do seller e endereço do webhook são apoio: se não vierem, a lista continua (sem nome)
      const [people, urls] = await Promise.all([
        users.length ? supabase.from("profiles").select("user_id,full_name,email").in("user_id", users) : Promise.resolve({ data: [], error: null }),
        configs.length ? supabase.from("webhook_configs").select("id,url").in("id", configs) : Promise.resolve({ data: [], error: null }),
      ]);
      const nameOf = new Map(((people.error ? [] : people.data) ?? []).map((p: { user_id: string; full_name: string | null; email: string | null }) => [p.user_id, p.full_name || p.email || null]));
      const urlOf = new Map(((urls.error ? [] : urls.data) ?? []).map((c: { id: string; url: string }) => [c.id, c.url]));
      const map = (kind: DeliveryKind) => (r: Row): FailedDelivery => ({
        id: r.id, kind, event: r.event, status: r.status, attempt: Number(r.attempt) || 0, response_status: r.response_status ?? null, response_body: r.response_body ?? null,
        error: r.error ?? null, created_at: r.created_at, next_retry_at: r.next_retry_at ?? null, user_id: r.user_id, transaction_id: r.transaction_id ?? null,
        target: kind === "webhook" ? urlOf.get(r.webhook_config_id ?? "") ?? null : r.app_name ?? null, seller: nameOf.get(r.user_id) ?? null,
      });
      const byDate = (a: FailedDelivery, b: FailedDelivery) => b.created_at.localeCompare(a.created_at);
      return { webhook: whRows.map(map("webhook")).sort(byDate), app: apRows.map(map("app")).sort(byDate) };
    },
  });
}

export interface SaleRecord {
  tx: import("@/integrations/supabase/types").Tables<"transactions">;
  seller: { name: string; email: string | null };
  product: string;
}

/** A venda inteira de um resultado da busca, para abrir a mesma ficha de Transações. */
export function useSaleRecord(id: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["admin-cc-sale", user?.id, id],
    enabled: !!id && Boolean(user), staleTime: 30_000, retry: 1,
    queryFn: async (): Promise<SaleRecord> => {
      const { data, error } = await supabase.from("transactions").select("*").eq("id", id as string).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Venda não encontrada.");
      const tx = data as SaleRecord["tx"];
      const [p, prod] = await Promise.all([
        supabase.from("profiles").select("full_name,email").eq("user_id", tx.user_id).maybeSingle(),
        tx.product_id ? supabase.from("products").select("name").eq("id", tx.product_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      ]);
      const prof = (p.error ? null : p.data) as { full_name: string | null; email: string | null } | null;
      const productName = (prod.error ? null : (prod.data as { name: string } | null)?.name) ?? null;
      return {
        tx,
        seller: { name: prof?.full_name || prof?.email || `Conta ${tx.user_id.slice(0, 8)}`, email: prof?.email ?? null },
        product: productName ?? (tx.product_id ? `Produto ${tx.product_id.slice(0, 8)}` : "Sem produto"),
      };
    },
  });
}
