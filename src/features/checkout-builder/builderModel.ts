/**
 * Regras puras do construtor de checkout (testadas em `checkout-builder.test.tsx`).
 * Só existem aqui ajustes que o checkout público lê de verdade (`normalizeProduct` em `public-checkout/loadCheckout.ts`).
 */
import type { Tables } from "@/integrations/supabase/types";
import { PREVIEW_UPDATE, type PreviewUpdate } from "@/features/public-checkout/previewProtocol";
import { readableOn } from "@/features/public-checkout/theme";

export type Product = Tables<"products">;
export type Theme = "gray" | "white" | "dark";
export type Allowed = { pix: boolean; boleto: boolean; card: boolean };

/** Tudo o que o construtor edita. Os arquivos de banner só existem até o envio. */
export interface Settings {
  buttonColor: string;
  theme: Theme;
  timerEnabled: boolean;
  timerMinutes: string;
  guarantee: boolean;
  pix: boolean;
  card: boolean;
  boleto: boolean;
  address: boolean;
  emailConfirm: boolean;
  bannerDesktop: string;
  bannerMobile: string;
  fileDesktop: File | null;
  fileMobile: File | null;
}

/** As colunas de `products` que o construtor grava. */
export interface CheckoutRow {
  checkout_button_color: string;
  checkout_theme: Theme;
  checkout_timer_enabled: boolean;
  checkout_timer_minutes: number;
  checkout_guarantee_enabled: boolean;
  checkout_pix_enabled: boolean;
  checkout_credit_card_enabled: boolean;
  checkout_boleto_enabled: boolean;
  checkout_address_required: boolean;
  checkout_email_confirm: boolean;
  checkout_banner_desktop_url: string | null;
  checkout_banner_mobile_url: string | null;
}

export const DEFAULT_COLOR = "#10b981";
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
export const SAVE_DELAY = 1200;
export const MAX_BANNER = 5 * 1024 * 1024;
export const BANNER_TYPES = ["image/jpeg", "image/png", "image/webp"];

export const normalizeTheme = (value: unknown): Theme => (value === "white" ? "white" : value === "dark" ? "dark" : "gray");

export function fromProduct(p: Product): Settings {
  return {
    buttonColor: p.checkout_button_color || DEFAULT_COLOR,
    theme: normalizeTheme((p as { checkout_theme?: unknown }).checkout_theme),
    timerEnabled: p.checkout_timer_enabled ?? true,
    timerMinutes: String(p.checkout_timer_minutes ?? 15),
    guarantee: p.checkout_guarantee_enabled ?? true,
    pix: p.checkout_pix_enabled ?? true,
    card: p.checkout_credit_card_enabled ?? true,
    boleto: p.checkout_boleto_enabled ?? false,
    address: p.checkout_address_required ?? false,
    emailConfirm: p.checkout_email_confirm ?? true,
    bannerDesktop: p.checkout_banner_desktop_url || "",
    bannerMobile: p.checkout_banner_mobile_url || "",
    fileDesktop: null,
    fileMobile: null,
  };
}

/** Forma que a conta não pode usar fica desligada (o checkout público também corta). Sem a leitura da conta, nada é cortado. */
export function effective(s: Settings, allowed: Allowed | null): Settings {
  return allowed ? { ...s, pix: s.pix && allowed.pix, boleto: s.boleto && allowed.boleto, card: s.card && allowed.card } : s;
}

export function colorIssue(s: Pick<Settings, "buttonColor">): string | null {
  return HEX_COLOR.test(s.buttonColor.trim()) ? null : "Use o formato #10b981: um # e seis letras ou números.";
}

export function timerIssue(s: Pick<Settings, "timerEnabled" | "timerMinutes">): string | null {
  if (!s.timerEnabled) return null;
  const raw = s.timerMinutes.trim();
  const n = Number(raw);
  return /^\d+$/.test(raw) && n >= 1 && n <= 60 ? null : "O cronômetro vai de 1 a 60 minutos.";
}

export const isValid = (s: Settings) => !colorIssue(s) && !timerIssue(s);

const minutesOf = (s: Settings, fallback: number) => (timerIssue({ timerEnabled: true, timerMinutes: s.timerMinutes }) ? fallback : Number(s.timerMinutes.trim()));

/** A linha que o banco deve ter com estes ajustes. Banners ainda em arquivo usam a URL já enviada (`uploaded`). */
export function toRow(s: Settings, uploaded: { desktop?: string; mobile?: string } = {}, fallbackMinutes = 15): CheckoutRow {
  const desktop = uploaded.desktop ?? s.bannerDesktop;
  const mobile = uploaded.mobile ?? s.bannerMobile;
  return {
    checkout_button_color: s.buttonColor.trim().toLowerCase(),
    checkout_theme: s.theme,
    checkout_timer_enabled: s.timerEnabled,
    checkout_timer_minutes: minutesOf(s, fallbackMinutes),
    checkout_guarantee_enabled: s.guarantee,
    checkout_pix_enabled: s.pix,
    checkout_credit_card_enabled: s.card,
    checkout_boleto_enabled: s.boleto,
    checkout_address_required: s.address,
    checkout_email_confirm: s.emailConfirm,
    checkout_banner_desktop_url: desktop && !desktop.startsWith("blob:") ? desktop : null,
    checkout_banner_mobile_url: mobile && !mobile.startsWith("blob:") ? mobile : null,
  };
}

/** A linha como está gravada (para comparar e mandar só o que mudou). */
export function rowOf(p: Product): CheckoutRow {
  return toRow(fromProduct(p), {}, p.checkout_timer_minutes ?? 15);
}

/** Só as colunas que mudaram: o editor de produto também grava as formas de pagamento, e o construtor não pode desfazer o que não mexeu. */
export function diffRow(saved: CheckoutRow, next: CheckoutRow): Partial<CheckoutRow> {
  const patch: Partial<CheckoutRow> = {};
  (Object.keys(next) as (keyof CheckoutRow)[]).forEach((key) => {
    if (saved[key] !== next[key]) (patch as Record<string, unknown>)[key] = next[key];
  });
  return patch;
}

const fileKey = (f: File | null) => (f ? `file:${f.name}:${f.size}:${f.lastModified}` : "");

/** "Foto" do que a tela quer gravar. Igual à do que está salvo = nada pendente. */
export function snapshotOf(s: Settings, fallbackMinutes = 15): string {
  const row = toRow(s, {}, fallbackMinutes);
  return JSON.stringify({ ...row, d: fileKey(s.fileDesktop), m: fileKey(s.fileMobile) });
}
export const savedSnapshotOf = (row: CheckoutRow): string => JSON.stringify({ ...row, d: "", m: "" });

/** Arquivo de banner aceito? Devolve o motivo da recusa. */
export function bannerIssue(file: Pick<File, "type" | "size">): string | null {
  if (!BANNER_TYPES.includes(file.type)) return "Use uma imagem JPG, PNG ou WebP.";
  if (file.size > MAX_BANNER) return "A imagem passa de 5 MB. Diminua e envie de novo.";
  return null;
}

/* ───────── Order bumps ───────── */

export interface BumpRow { id: string; bump_product_id: string; is_active: boolean; sort_order: number | null }
export interface BumpProduct { id: string; name: string; description: string | null; price: number; image_url: string | null; status: string }

/** Ordem do checkout: `sort_order`, depois a ordem de criação (a lista já vem por `created_at`). */
export function sortBumps(rows: BumpRow[]): BumpRow[] {
  return rows.map((row, i) => ({ row, i })).sort((a, b) => (a.row.sort_order ?? 0) - (b.row.sort_order ?? 0) || a.i - b.i).map(({ row }) => row);
}

/** Próxima posição: depois da maior (usar o tamanho da lista empata depois de remover uma). */
export const nextSortOrder = (rows: BumpRow[]): number => Math.min(100, rows.reduce((max, r) => Math.max(max, (r.sort_order ?? 0) + 1), 0));

/** Move uma oferta e devolve a lista nova com as posições 0..n e só as linhas que precisam ser regravadas. */
export function moveBump(rows: BumpRow[], id: string, delta: -1 | 1): { rows: BumpRow[]; changes: { id: string; sort_order: number }[] } | null {
  const list = sortBumps(rows);
  const from = list.findIndex((r) => r.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return null;
  const moved = [...list];
  [moved[from], moved[to]] = [moved[to], moved[from]];
  const next = moved.map((r, i) => ({ ...r, sort_order: i }));
  const changes = next.filter((r) => list.find((o) => o.id === r.id)?.sort_order !== r.sort_order).map((r) => ({ id: r.id, sort_order: r.sort_order }));
  return { rows: next, changes };
}

export type BumpState = "live" | "paused" | "offline";
/** O que o comprador vê de cada oferta: pausada não aparece; produto fora do ar ou sem preço também não. */
export function bumpState(bump: BumpRow, product: BumpProduct | undefined): BumpState {
  if (!product || product.status !== "active" || !(Number(product.price) > 0)) return "offline";
  return bump.is_active ? "live" : "paused";
}

/** Produtos que podem virar oferta: seus, no ar, com preço, ainda não usados e nunca o próprio. */
export function bumpCandidates(products: BumpProduct[], bumps: BumpRow[], mainId: string, keep?: string): BumpProduct[] {
  const used = new Set(bumps.map((b) => b.bump_product_id).filter((id) => id !== keep));
  return products.filter((p) => p.id !== mainId && p.status === "active" && Number(p.price) > 0 && !used.has(p.id));
}

/** Quantas ofertas cada checkout mostra: ligadas e de produto no ar com preço (a mesma regra do checkout público). */
export function liveBumpCounts(rows: { product_id: string; bump_product_id: string; is_active: boolean | null }[], products: Pick<Product, "id" | "status" | "price">[]): Map<string, number> {
  const ok = new Set(products.filter((p) => p.status === "active" && Number(p.price) > 0).map((p) => p.id));
  const counts = new Map<string, number>();
  rows.forEach((r) => { if (r.is_active !== false && ok.has(r.bump_product_id)) counts.set(r.product_id, (counts.get(r.product_id) ?? 0) + 1); });
  return counts;
}

/* ───────── Prévia ───────── */

/** O produto no formato de `products_public` com os ajustes desta tela (ainda não salvos também) e só as ofertas que o comprador veria. */
export function previewOf(product: Product, s: Settings, bumps: BumpRow[], products: BumpProduct[]): PreviewUpdate {
  const minutes = timerIssue({ timerEnabled: true, timerMinutes: s.timerMinutes }) ? null : Number(s.timerMinutes.trim());
  return {
    type: PREVIEW_UPDATE,
    product: {
      id: product.id,
      name: product.name ?? null,
      description: product.description ?? null,
      price: Number(product.price || 0),
      image_url: product.image_url ?? null,
      display_name: product.display_name ?? null,
      checkout_button_color: s.buttonColor.trim(),
      checkout_theme: s.theme,
      checkout_timer_enabled: s.timerEnabled,
      checkout_timer_minutes: minutes,
      checkout_banner_desktop_url: s.bannerDesktop || null,
      checkout_banner_mobile_url: s.bannerMobile || null,
      checkout_guarantee_enabled: s.guarantee,
      checkout_address_required: s.address,
      checkout_email_confirm: s.emailConfirm,
      checkout_pix_enabled: s.pix,
      checkout_credit_card_enabled: s.card,
      checkout_boleto_enabled: s.boleto,
    },
    bumps: sortBumps(bumps).flatMap((b) => {
      const p = products.find((item) => item.id === b.bump_product_id);
      if (bumpState(b, p) !== "live" || !p) return [];
      return [{ bumpId: b.id, id: p.id, name: p.name, description: p.description, price: Number(p.price), image_url: p.image_url }];
    }),
  };
}

/* ───────── Aparência ───────── */

export const PRESET_COLORS = [
  { name: "Verde", hex: "#10b981" },
  { name: "Azul", hex: "#2563eb" },
  { name: "Roxo", hex: "#7c3aed" },
  { name: "Rosa", hex: "#db2777" },
  { name: "Vermelho", hex: "#dc2626" },
  { name: "Laranja", hex: "#ea580c" },
  { name: "Amarelo", hex: "#eab308" },
  { name: "Grafite", hex: "#1f2937" },
];

export const THEMES: { key: Theme; name: string; hint: string }[] = [
  { key: "gray", name: "Cinza", hint: "Fundo cinza claro com blocos brancos" },
  { key: "white", name: "Branco", hint: "Tudo branco, blocos separados por fio" },
  { key: "dark", name: "Escuro", hint: "Fundo escuro com blocos grafite" },
];

/** As mesmas cores de `public-checkout/checkout.css` ([data-ck-theme]). Fixas: a miniatura mostra o checkout, não o painel. */
export const THEME_COLORS: Record<Theme, { page: string; card: string; line: string; text: string; muted: string }> = {
  gray: { page: "#eef0f3", card: "#ffffff", line: "#e1e5eb", text: "#131821", muted: "#5b6676" },
  white: { page: "#ffffff", card: "#ffffff", line: "#e3e7ec", text: "#131821", muted: "#5b6676" },
  dark: { page: "#10141c", card: "#1a1f2b", line: "#343e52", text: "#eef1f6", muted: "#a6b0c2" },
};

/** Cor válida (ou a padrão) e o texto que o checkout põe em cima dela. */
export function buttonLook(color: string): { background: string; color: string } {
  const background = HEX_COLOR.test(color.trim()) ? color.trim().toLowerCase() : DEFAULT_COLOR;
  return { background, color: readableOn(background) };
}

export const themeName = (theme: string | null | undefined) => THEMES.find((t) => t.key === normalizeTheme(theme))?.name ?? "Cinza";
