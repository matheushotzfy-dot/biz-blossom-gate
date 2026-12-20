import { z } from "zod";
import { csvCell, csvNumber } from "@/features/admin-finance/topSellersExport";
import { accountStatus } from "@/features/admin-finance/sellersModel";
const count = z.number().finite().int().nonnegative();
const date = z.string().datetime({ offset: true });
export const sellerSchema = z.object({ user_id: z.string().uuid(), full_name: z.string().nullable(), email: z.string().nullable(), created_at: date.nullable(), last_login_at: date.nullable(), last_attempt_at: date.nullable(), last_paid_created_at: date.nullable(), last_activity: date, days_since: count, attempts: count, sales: count, volume: z.number().finite(), fees: z.number().finite(), admin_notes: z.string().nullable(), account_status: z.string().nullable() });
/** Contagem por situação da conta, dentro do filtro de dias e da busca (para as abas). */
export const statusCountsSchema = z.object({ all: count, approved: count, pending: count, rejected: count, blocked: count });
export const inactiveSchema = z.object({ as_of: date, page: count, page_size: count.positive(), totals: z.object({ count, over30: count, volume: z.number().finite(), fees: z.number().finite(), status_counts: statusCountsSchema.optional() }), sellers: z.array(sellerSchema).max(25) });
export type InactiveSeller = z.infer<typeof sellerSchema>;
export type InactiveData = z.infer<typeof inactiveSchema>;
export const sortSchema = z.enum(["days", "volume", "fees", "sales"]);
/** Situação da conta: `pending` junta pendente e em análise (como o servidor). */
export const statusSchema = z.enum(["all", "approved", "pending", "rejected", "blocked"]);
export type InactiveStatus = z.infer<typeof statusSchema>;
export const STATUS_TABS: { value: InactiveStatus; label: string }[] = [
  { value: "all", label: "Todas" }, { value: "approved", label: "Aprovadas" }, { value: "pending", label: "Cadastro pendente" }, { value: "rejected", label: "Recusadas" }, { value: "blocked", label: "Bloqueadas" },
];
export interface InactiveFilters { days: number; page: number; search: string; sort: z.infer<typeof sortSchema>; status: InactiveStatus }
/** Atalhos do mínimo de dias sem atividade (o servidor aceita de 1 a 3.650). */
export const DAY_PRESETS = [7, 15, 30, 60, 90, 180, 365] as const;
export function validDays(value: string): number | null { const n = Number(value); return value.trim() && Number.isInteger(n) && n >= 1 && n <= 3650 ? n : null; }
export const daysLabel = (n: number): string => `${n.toLocaleString("pt-BR")} ${n === 1 ? "dia" : "dias"}`;
export function activityDate(value: string | null): string { return value ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "Não registrado"; }
export function emailLink(value: string | null): string | null { return value && /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(value) ? `mailto:${encodeURIComponent(value)}` : null; }
export function inactiveCSV(data: InactiveData, days: number): string {
 const header = ["Seller ID", "Seller", "E-mail", "Situação da conta", "Mínimo de dias", "Dias sem atividade", "Última atividade (Brasília)", "Último login", "Última tentativa", "Criação da última venda aprovada", "Vendas aprovadas históricas", "Tentativas históricas", "Volume aprovado histórico", "Taxas históricas"];
 return "\uFEFF" + [header, ...data.sellers.map(s => [s.user_id, s.full_name ?? "", s.email ?? "", s.account_status ? accountStatus(s.account_status).label : "", days, s.days_since, activityDate(s.last_activity), activityDate(s.last_login_at), activityDate(s.last_attempt_at), activityDate(s.last_paid_created_at), s.sales, s.attempts, csvNumber(s.volume), csvNumber(s.fees)])].map(row => row.map(csvCell).join(";")).join("\r\n");
}
