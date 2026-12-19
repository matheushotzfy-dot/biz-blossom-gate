import { supabase } from "@/integrations/supabase/client";
import { coErrorMessage, type CoProduction } from "@/components/marketing/coproMeta";
import type { ApiResult } from "./productApi";

/**
 * Coprodução de UM produto, com as mesmas regras de Marketing → Coproduções: um convite aberto por produto
 * (pendente ou aceito; o banco não tem índice único, então conferimos antes) e os campos antigos do produto
 * (`co_production_*`) sempre atualizados a partir do que existe de verdade em `co_productions`.
 */
export interface CoList extends ApiResult { rows?: CoProduction[] }

export async function loadCoProductions(userId: string, productId: string): Promise<CoList> {
  const { data, error } = await supabase.from("co_productions").select("*").eq("product_id", productId).eq("owner_user_id", userId).order("created_at", { ascending: false });
  if (error) return { ok: false, message: coErrorMessage(error, "Não foi possível carregar a coprodução deste produto.") };
  return { ok: true, rows: (data ?? []) as CoProduction[] };
}

async function syncProductFlags(userId: string, productId: string) {
  const { data } = await supabase.from("co_productions").select("co_producer_email, split_percentage").eq("product_id", productId).eq("owner_user_id", userId).in("status", ["pending", "accepted"]).order("created_at", { ascending: false }).limit(1);
  const open = ((data ?? []) as Array<{ co_producer_email: string; split_percentage: number }>)[0];
  await supabase.from("products")
    .update(open ? { co_production_enabled: true, co_producer_email: open.co_producer_email, co_production_split: open.split_percentage } : { co_production_enabled: false, co_producer_email: null })
    .eq("id", productId).eq("user_id", userId);
}

export async function inviteCoProducer(userId: string, productId: string, email: string, split: number): Promise<ApiResult> {
  const { data: taken, error: readError } = await supabase.from("co_productions").select("id").eq("product_id", productId).in("status", ["pending", "accepted"]);
  if (readError) return { ok: false, message: coErrorMessage(readError, "Não foi possível conferir o produto. Tente de novo.") };
  if ((taken ?? []).length > 0) return { ok: false, message: "Este produto já tem uma coprodução em andamento." };
  const { error } = await supabase.from("co_productions").insert({ product_id: productId, owner_user_id: userId, co_producer_email: email, split_percentage: split });
  if (error) return { ok: false, message: coErrorMessage(error, "Não foi possível criar o convite. Tente de novo.") };
  await syncProductFlags(userId, productId);
  return { ok: true };
}

/** A divisão só muda enquanto o convite não foi respondido. */
export async function changeSplit(userId: string, row: CoProduction, split: number): Promise<ApiResult> {
  const { error } = await supabase.from("co_productions").update({ split_percentage: split }).eq("id", row.id).eq("owner_user_id", userId).eq("status", "pending");
  if (error) return { ok: false, message: coErrorMessage(error, "Não foi possível alterar a divisão. Tente de novo.") };
  await syncProductFlags(userId, row.product_id);
  return { ok: true };
}

/** Cancela o convite, encerra a parceria ou tira da lista um convite recusado. */
export async function removeCoProduction(userId: string, row: CoProduction): Promise<ApiResult> {
  const { error } = await supabase.from("co_productions").delete().eq("id", row.id).eq("owner_user_id", userId);
  if (error) return { ok: false, message: coErrorMessage(error, "Não foi possível concluir. Tente de novo.") };
  await syncProductFlags(userId, row.product_id);
  return { ok: true };
}
