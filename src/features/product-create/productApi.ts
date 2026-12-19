import { supabase } from "@/integrations/supabase/client";
import type { TablesInsert, TablesUpdate } from "@/integrations/supabase/types";
import { withVersion } from "@/components/products/orderBumps";
import {
  ALL_METHODS, NAME_MAX, defaultMethods, imageExtension, imageProblem, missingForReviewOf, priceNumber, productErrorMessage,
  type AllowedMethods, type Product, type QuickForm,
} from "./productRules";

/**
 * Gravações de produto usadas pela criação rápida, pela lista e pelo editor. Cada função devolve `ok` e, quando
 * falha, a `message` já pronta para a tela (o TS do projeto não é strict: resultado é uma interface só).
 */
export interface ApiResult { ok: boolean; message?: string }

/** Formas de pagamento que a equipe liberou para a conta. `null` = não deu para ler (não é "nada liberado"). */
export async function loadAllowedMethods(userId: string): Promise<AllowedMethods | null> {
  const { data, error } = await supabase.from("profiles").select("pix_enabled, boleto_enabled, credit_card_enabled").eq("user_id", userId).maybeSingle();
  if (error || !data) return null;
  return { pix: data.pix_enabled !== false, card: data.credit_card_enabled !== false, boleto: data.boleto_enabled === true };
}

export interface UploadResult extends ApiResult { url?: string }

/** Envia a foto do produto. O nome do arquivo é gerado aqui (pasta da conta, extensão pelo tipo), como o storage exige. */
export async function uploadProductCover(userId: string, file: File): Promise<UploadResult> {
  const problem = imageProblem(file);
  if (problem) return { ok: false, message: problem };
  const path = `${userId}/${crypto.randomUUID()}.${imageExtension(file)}`;
  const { error } = await supabase.storage.from("product-images").upload(path, file, { upsert: true, contentType: file.type });
  if (error) return { ok: false, message: "Não foi possível enviar a foto. Confira a conexão e tente de novo." };
  const { data } = supabase.storage.from("product-images").getPublicUrl(path);
  return { ok: true, url: withVersion(data.publicUrl) };
}

const newCheckoutUrl = () => `${window.location.origin}/pay/${crypto.randomUUID().slice(0, 8)}`;

export interface CreateResult extends ApiResult { product?: Product; /** A falha foi no envio da foto: nada foi criado. */ cover?: boolean }

/**
 * Cria o produto com o essencial. Nasce rascunho (o banco não deixa o vendedor criar no ar), com entrega
 * "só o pagamento" e as formas de pagamento que a conta pode usar. Se a foto não subir, nada é criado.
 */
export async function createProduct({ userId, form, cover }: { userId: string; form: QuickForm; cover: File | null }): Promise<CreateResult> {
  const allowed = await loadAllowedMethods(userId);
  if (!allowed) return { ok: false, message: "Não foi possível conferir a sua conta. Confira a conexão e tente de novo." };

  let imageUrl: string | null = null;
  if (cover) {
    const sent = await uploadProductCover(userId, cover);
    if (!sent.ok) return { ok: false, message: sent.message, cover: true };
    imageUrl = sent.url ?? null;
  }

  const row: TablesInsert<"products"> = {
    name: form.name.trim(), description: form.description.trim(), price: priceNumber(form.price), image_url: imageUrl,
    status: "draft", user_id: userId, checkout_url: newCheckoutUrl(), delivery_type: "link", ...defaultMethods(allowed),
  };
  const { data, error } = await supabase.from("products").insert(row).select("*").maybeSingle();
  if (error || !data) return { ok: false, message: productErrorMessage(error, "Não foi possível criar o produto. Tente de novo.") };
  return { ok: true, product: data };
}

export interface DuplicateResult extends ApiResult { status?: "draft" | "pending_review" }

/**
 * Cópia do produto com tudo o que o vendedor configurou (menos banners, order bumps, coprodução e afiliados, que são
 * de cada produto). Vai para a análise se nada faltar; senão nasce rascunho.
 */
export async function duplicateProduct(userId: string, product: Product): Promise<DuplicateResult> {
  if (!(Number(product.price) >= 1)) return { ok: false, message: "Defina o valor do produto antes de duplicar." };
  const allowed = (await loadAllowedMethods(userId)) ?? ALL_METHODS;
  const copy: TablesInsert<"products"> = {
    user_id: userId,
    name: `${product.name} (cópia)`.slice(0, NAME_MAX),
    description: product.description, price: product.price, image_url: product.image_url,
    page_url: product.page_url, display_name: product.display_name, support_email: product.support_email, support_phone: product.support_phone,
    delivery_type: product.delivery_type, checkout_url: newCheckoutUrl(),
    checkout_button_color: product.checkout_button_color, checkout_theme: product.checkout_theme,
    checkout_timer_enabled: product.checkout_timer_enabled, checkout_timer_minutes: product.checkout_timer_minutes,
    checkout_social_proof: product.checkout_social_proof, checkout_guarantee_enabled: product.checkout_guarantee_enabled,
    checkout_pix_enabled: !!product.checkout_pix_enabled && allowed.pix,
    checkout_credit_card_enabled: !!product.checkout_credit_card_enabled && allowed.card,
    checkout_boleto_enabled: !!product.checkout_boleto_enabled && allowed.boleto,
    checkout_address_required: product.checkout_address_required, checkout_email_confirm: product.checkout_email_confirm,
    upsell_enabled: product.upsell_enabled, upsell_type: product.upsell_type, upsell_name: product.upsell_name,
    upsell_price: product.upsell_price, upsell_discount: product.upsell_discount, upsell_url: product.upsell_url,
    downsell_enabled: product.downsell_enabled, downsell_url: product.downsell_url, downsell_price: product.downsell_price,
    email_timing: product.email_timing,
  };
  const status = missingForReviewOf({ ...product, ...copy } as Product).length === 0 ? "pending_review" : "draft";
  const { error } = await supabase.from("products").insert({ ...copy, status });
  if (error) return { ok: false, message: productErrorMessage(error, "Não foi possível duplicar o produto. Tente de novo.") };
  return { ok: true, status };
}

/** Grava as colunas informadas no produto da própria conta. */
export async function updateProduct(userId: string, productId: string, patch: TablesUpdate<"products">, fallback = "Não foi possível salvar. Tente de novo."): Promise<ApiResult> {
  const { error } = await supabase.from("products").update(patch).eq("id", productId).eq("user_id", userId);
  return error ? { ok: false, message: productErrorMessage(error, fallback) } : { ok: true };
}

/** Exclusão lógica: o produto sai da lista e do ar, e as vendas continuam no histórico. */
export const softDeleteProduct = (userId: string, productId: string): Promise<ApiResult> =>
  updateProduct(userId, productId, { deleted_at: new Date().toISOString(), status: "inactive" }, "Não foi possível excluir o produto. Tente de novo.");

export interface CourseResult extends ApiResult { created?: boolean }

/** Entrega pela Área de membros precisa de uma área ligada ao produto; cria uma (em rascunho) se ainda não houver. */
export async function ensureCourse(userId: string, productId: string, title: string, description: string | null): Promise<CourseResult> {
  const { data: existing, error: readError } = await supabase.from("courses").select("id").eq("product_id", productId).eq("user_id", userId).limit(1).maybeSingle();
  if (readError) return { ok: false, message: "Não foi possível conferir a Área de membros deste produto." };
  if (existing) return { ok: true, created: false };
  const row: TablesInsert<"courses"> = { user_id: userId, product_id: productId, title, description, is_published: false };
  const { error } = await supabase.from("courses").insert(row);
  return error ? { ok: false, message: "Não foi possível criar a Área de membros deste produto." } : { ok: true, created: true };
}

export interface CourseLookup extends ApiResult { courseId?: string | null }

/** Área de membros ligada ao produto (a mais antiga, se houver mais de uma). */
export async function findCourseId(userId: string, productId: string): Promise<CourseLookup> {
  const { data, error } = await supabase.from("courses").select("id").eq("product_id", productId).eq("user_id", userId).order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (error) return { ok: false, message: "Não foi possível abrir a Área de membros. Tente de novo." };
  return { ok: true, courseId: data?.id ?? null };
}
