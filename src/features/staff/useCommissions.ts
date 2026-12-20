import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { freeBalance, sumLedger, type CommissionRow } from "./staffModel";
import { fetchAllPages, fetchProfiles } from "./useStaffTeam";

export const commissionsKey = ["staff-commissions"] as const;
export const commissionDetailKey = (id: string) => ["staff-commission-detail", id] as const;

export interface CommissionsData {
  rows: CommissionRow[];
  summary: { balance: number; withBalance: number; accrued: number; clawbacks: number; paid: number; pendingAmount: number; pendingCount: number; managers: number; employees: number };
}

async function loadCommissions(): Promise<CommissionsData> {
  const roles = await supabase.from("user_roles").select("user_id, role").in("role", ["manager", "employee"]);
  if (roles.error) throw roles.error;
  const roleOf = new Map<string, "manager" | "employee">();
  for (const r of roles.data ?? []) if (r.role === "manager" || !roleOf.has(r.user_id)) roleOf.set(r.user_id, r.role as "manager" | "employee");
  const ids = [...roleOf.keys()];
  const empty = { rows: [], summary: { balance: 0, withBalance: 0, accrued: 0, clawbacks: 0, paid: 0, pendingAmount: 0, pendingCount: 0, managers: 0, employees: 0 } };
  if (ids.length === 0) return empty;
  const [profiles, cfg, ledger, payouts] = await Promise.all([
    fetchProfiles(ids),
    fetchAllPages((f, t) => supabase.from("staff_commission_config").select("user_id, base_pct").in("user_id", ids).range(f, t)),
    fetchAllPages((f, t) => supabase.from("staff_commissions_ledger").select("id, staff_user_id, type, amount").in("staff_user_id", ids).order("id", { ascending: true }).range(f, t)),
    fetchAllPages((f, t) => supabase.from("staff_commission_payouts").select("id, staff_user_id, status, amount, processed_at").in("staff_user_id", ids).in("status", ["pending", "paid"]).order("id", { ascending: true }).range(f, t)),
  ]);
  const pctOf = new Map((cfg as { user_id: string; base_pct: number }[]).map((c) => [c.user_id, Number(c.base_pct) || 0]));
  const ledgerOf = new Map<string, { type: string; amount: number }[]>();
  for (const e of ledger as { staff_user_id: string; type: string; amount: number }[]) ledgerOf.set(e.staff_user_id, [...(ledgerOf.get(e.staff_user_id) ?? []), e]);
  const payoutsOf = new Map<string, { status: string; amount: number; processed_at: string | null }[]>();
  for (const p of payouts as { staff_user_id: string; status: string; amount: number; processed_at: string | null }[]) payoutsOf.set(p.staff_user_id, [...(payoutsOf.get(p.staff_user_id) ?? []), p]);

  const rows: CommissionRow[] = ids.map((uid) => {
    const p = profiles.get(uid);
    const sums = sumLedger(ledgerOf.get(uid) ?? []);
    const pays = payoutsOf.get(uid) ?? [];
    const pending = pays.filter((x) => x.status === "pending");
    const lastPaidAt = pays.filter((x) => x.status === "paid" && x.processed_at).map((x) => x.processed_at as string).sort().pop() ?? null;
    return {
      ...sums, user_id: uid, name: p?.full_name?.trim() || p?.email || "Conta sem perfil", email: p?.email ?? "", role: roleOf.get(uid) ?? "employee", pct: pctOf.get(uid) ?? 0,
      pendingAmount: Math.round(pending.reduce((s, x) => s + Number(x.amount), 0) * 100) / 100, pendingCount: pending.length, lastPaidAt,
    };
  // Só gerente ganha comissão (`resolve_commission_staff`). Funcionário entra só se tiver movimentação antiga para acertar.
  }).filter((r) => r.role === "manager" || r.count > 0 || r.pendingCount > 0);

  const cents = (n: number) => Math.round(n * 100) / 100;
  return {
    rows,
    summary: {
      balance: cents(rows.reduce((s, r) => s + Math.max(r.balance, 0), 0)),
      withBalance: rows.filter((r) => r.balance > 0).length,
      accrued: cents(rows.reduce((s, r) => s + r.accrued, 0)),
      clawbacks: cents(rows.reduce((s, r) => s + r.clawbacks, 0)),
      paid: cents(rows.reduce((s, r) => s + r.paid, 0)),
      pendingAmount: cents(rows.reduce((s, r) => s + r.pendingAmount, 0)),
      pendingCount: rows.reduce((s, r) => s + r.pendingCount, 0),
      managers: rows.filter((r) => r.role === "manager").length,
      employees: rows.filter((r) => r.role === "employee").length,
    },
  };
}

/** Saldo e pendências de toda a equipe. Não depende da lista de perfis da casca (antes recarregava o extrato inteiro a cada minuto). */
export function useCommissions() {
  return useQuery({ queryKey: commissionsKey, queryFn: loadCommissions, staleTime: 30_000 });
}

/**
 * Saldo e pedidos pendentes de uma conta, lidos agora no servidor: a tela confere antes de abrir a confirmação de
 * pagamento (o banco não confere saldo quando quem paga é o admin).
 */
export async function freshCommissionBalance(staffId: string): Promise<{ balance: number; pending: number; free: number }> {
  const [ledger, payouts] = await Promise.all([
    fetchAllPages((f, t) => supabase.from("staff_commissions_ledger").select("id, type, amount").eq("staff_user_id", staffId).order("id", { ascending: true }).range(f, t)),
    fetchAllPages((f, t) => supabase.from("staff_commission_payouts").select("id, amount").eq("staff_user_id", staffId).eq("status", "pending").order("id", { ascending: true }).range(f, t)),
  ]);
  const balance = sumLedger(ledger as { type: string; amount: number }[]).balance;
  const pending = Math.round((payouts as { amount: number }[]).reduce((s, p) => s + Number(p.amount), 0) * 100) / 100;
  return { balance, pending, free: freeBalance(balance, pending) };
}
