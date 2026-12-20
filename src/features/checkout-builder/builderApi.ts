/** Leituras e gravações do construtor de checkout. O banco confere tudo de novo (RLS de `products`, `guard_order_bump`). */
import { supabase } from "@/integrations/supabase/client";
import { withVersion } from "@/components/products/orderBumps";
import type { Allowed, BumpProduct, BumpRow, CheckoutRow, Product } from "./builderModel";

export class LoadError extends Error {}

export async function loadProduct(userId: string, productId: string): Promise<Product | null> {
  const { data, error } = await supabase.from("products").select("*").eq("id", productId).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (error) throw new LoadError(error.message);
  return (data as Product | null) ?? null;
}

/** Formas liberadas na conta. Falhou: `null` (a tela avisa e não corta nada). */
export async function loadAllowed(userId: string): Promise<Allowed | null> {
  const { data, error } = await supabase.from("profiles").select("pix_enabled, boleto_enabled, credit_card_enabled").eq("user_id", userId).maybeSingle();
  if (error || !data) return null;
  return { pix: !!data.pix_enabled, boleto: !!data.boleto_enabled, card: !!data.credit_card_enabled };
}

export async function loadBumps(userId: string, productId: string): Promise<{ bumps: BumpRow[]; products: BumpProduct[] }> {
  const [rows, mine] = await Promise.all([
    supabase.from("order_bumps").select("id, bump_product_id, is_active, sort_order").eq("product_id", productId).order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
    supabase.from("products").select("id, name, description, price, image_url, status").eq("user_id", userId).is("deleted_at", null).neq("id", productId),
  ]);
  if (rows.error || mine.error) throw new LoadError((rows.error ?? mine.error)?.message);
  return {
    bumps: (rows.data ?? []).map((r) => ({ id: r.id, bump_product_id: r.bump_product_id, is_active: r.is_active !== false, sort_order: r.sort_order ?? 0 })),
    products: (mine.data ?? []).map((p) => ({ id: p.id, name: p.name, description: p.description, price: Number(p.price || 0), image_url: p.image_url, status: p.status })),
  };
}

export async function saveRow(userId: string, productId: string, patch: Partial<CheckoutRow>): Promise<void> {
  const { error } = await supabase.from("products").update(patch).eq("id", productId).eq("user_id", userId);
  if (error) throw new Error("Não foi possível salvar. Confira a conexão e tente de novo.");
}

/** Sobe o banner (mesmo caminho a cada envio, por isso a versão na URL). */
export async function uploadBanner(userId: string, productId: string, kind: "desktop" | "mobile", file: File): Promise<string> {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${userId}/${productId}-${kind}.${ext}`;
  const { error } = await supabase.storage.from("checkout-banners").upload(path, file, { upsert: true });
  const label = kind === "desktop" ? "do computador" : "do celular";
  if (error) throw new Error(`O banner ${label} não foi enviado. Tente de novo.`);
  const { data } = supabase.storage.from("checkout-banners").getPublicUrl(path);
  return withVersion(data.publicUrl);
}

export async function insertBump(productId: string, bumpProductId: string, sortOrder: number) {
  return supabase.from("order_bumps").insert({ product_id: productId, bump_product_id: bumpProductId, sort_order: sortOrder, is_active: true }).select("id, bump_product_id, is_active, sort_order").maybeSingle();
}

export async function updateBump(productId: string, id: string, patch: { is_active?: boolean; sort_order?: number; bump_product_id?: string }) {
  return supabase.from("order_bumps").update(patch).eq("id", id).eq("product_id", productId);
}

export async function deleteBump(productId: string, id: string) {
  return supabase.from("order_bumps").delete().eq("id", id).eq("product_id", productId);
}
