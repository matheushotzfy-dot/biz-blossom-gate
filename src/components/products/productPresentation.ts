import type { Tables } from "@/integrations/supabase/types";
import type { TxTone } from "@/components/seller-ui/txMeta";

export type Product = Tables<"products">;
export type ProductStatus = Product["status"];

/** Rótulo e cor do status do produto (lista, cards e editor usam o mesmo). */
export const STATUS_META: Record<string, { label: string; tone: TxTone }> = {
  active: { label: "Ativo", tone: "ok" },
  pending_review: { label: "Em revisão", tone: "wait" },
  draft: { label: "Rascunho", tone: "idle" },
  inactive: { label: "Pausado", tone: "idle" },
};

export const DELIVERY_LABELS: Record<string, string> = {
  digital: "Área de membros",
  email: "Acesso por e-mail",
  link: "Só o pagamento",
  external: "Área externa",
  curso: "Curso online",
  ebook: "E-book",
  mentoria: "Mentoria",
  software: "Software",
  servico: "Serviço",
};

export const formatCurrency = (value: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);

export const formatCompactDate = (value: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));

export function getCheckoutSlug(checkoutUrl: string): string {
  const raw = checkoutUrl.trim().replace(/\/+$/, "");
  const last = raw.split("/").pop() ?? "";
  return last.replace(/[^a-zA-Z0-9_-]/g, "");
}

export const getCheckoutLink = (checkoutUrl: string) => {
  const slug = getCheckoutSlug(checkoutUrl);
  return slug ? `${window.location.origin}/pay/${slug}` : "";
};

export type AllowedMethods = { pix: boolean; boleto: boolean; card: boolean };

/** Formas que o comprador realmente vê: as ligadas no produto E liberadas na conta (o catálogo público faz a mesma conta). */
export function checkoutMethods(
  p: Pick<Product, "checkout_pix_enabled" | "checkout_boleto_enabled" | "checkout_credit_card_enabled">,
  allowed: AllowedMethods | null,
): string[] {
  const ok = allowed ?? { pix: true, boleto: true, card: true };
  const methods: string[] = [];
  if (p.checkout_pix_enabled && ok.pix) methods.push("Pix");
  if (p.checkout_credit_card_enabled && ok.card) methods.push("Cartão");
  if (p.checkout_boleto_enabled && ok.boleto) methods.push("Boleto");
  return methods;
}

/* ───────────────────────── Situação ───────────────────────── */

/**
 * Situação que a tela mostra. É sempre a do banco: produto ativo com dado faltando continua "Ativo" (o link dele
 * está no ar), em vez de aparecer como rascunho. `held` é o produto que a equipe desativou (inativo com motivo):
 * o vendedor não reativa sozinho, só envia de novo para a análise.
 */
export type ProductStage = "draft" | "review" | "live" | "paused" | "held";

export function productStage(product: Pick<Product, "status" | "rejection_reason">): ProductStage {
  if (product.status === "active") return "live";
  if (product.status === "pending_review") return "review";
  if (product.status === "draft") return "draft";
  return product.rejection_reason?.trim() ? "held" : "paused";
}

export const STAGE_META: Record<ProductStage, { label: string; tone: TxTone }> = {
  draft: STATUS_META.draft,
  review: STATUS_META.pending_review,
  live: STATUS_META.active,
  paused: STATUS_META.inactive,
  held: { label: "Desativado pela equipe", tone: "alert" },
};

/** Situação para os filtros da lista (as quatro do banco). */
export function getEffectiveStatus(product: Pick<Product, "status">): "draft" | "active" | "pending_review" | "inactive" {
  return product.status === "active" || product.status === "pending_review" || product.status === "draft" ? product.status : "inactive";
}

/** Mirrors the public catalog rule: the buyer page is live when status is active and a checkout URL exists. */
export function isCheckoutLive(product: Product): boolean {
  return product.status === "active" && !!product.checkout_url;
}
