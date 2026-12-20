import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { grantedPermissions, limitsFromRow } from "./staffPolicy";
import type { StaffMember, StaffRole } from "./staffModel";

/** O servidor devolve no máximo 1000 linhas por consulta: lê todas as páginas. */
export async function fetchAllPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let i = 0; i < 200; i++) {
    const { data, error } = await page(i * size, i * size + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < size) return out;
  }
  throw new Error("Histórico grande demais para somar no painel");
}

export const staffTeamKey = (role: StaffRole) => ["staff-team", role] as const;

interface ProfileLite { user_id: string; full_name: string | null; email: string | null; frozen: boolean | null; created_at: string | null }

/** Nome, e-mail e "congelada" das contas, lidos da própria consulta (nunca da lista de 2.000 perfis da casca). */
export async function fetchProfiles(ids: string[]): Promise<Map<string, ProfileLite>> {
  const map = new Map<string, ProfileLite>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await supabase.from("profiles").select("user_id, full_name, email, frozen, created_at").in("user_id", chunk);
    if (error) throw error;
    for (const p of (data ?? []) as ProfileLite[]) map.set(p.user_id, p);
  }
  return map;
}

async function loadTeam(role: StaffRole): Promise<StaffMember[]> {
  const { data: ur, error: roleError } = await supabase.from("user_roles").select("user_id").eq("role", role);
  if (roleError) throw roleError;
  const ids = [...new Set((ur ?? []).map((r) => r.user_id))];
  if (ids.length === 0) return [];
  const isPartner = role === "partner";
  const [profiles, cfg, perms, limits, assigns] = await Promise.all([
    fetchProfiles(ids),
    isPartner ? Promise.resolve([]) : fetchAllPages((f, t) => supabase.from("staff_commission_config").select("user_id, base_pct").in("user_id", ids).range(f, t)),
    isPartner ? Promise.resolve([]) : fetchAllPages((f, t) => supabase.from("staff_permissions").select("user_id, permission_key").in("user_id", ids).range(f, t)),
    isPartner ? Promise.resolve([]) : fetchAllPages((f, t) => supabase.from("staff_fee_limits").select("user_id, min_transaction_percentage, min_transaction_fixed, min_withdrawal_fee").in("user_id", ids).range(f, t)),
    role === "manager"
      ? fetchAllPages((f, t) => supabase.from("manager_seller_assignments").select("manager_user_id").in("manager_user_id", ids).is("ended_at", null).range(f, t))
      : Promise.resolve([] as { manager_user_id: string }[]),
  ]);
  const pctOf = new Map((cfg as { user_id: string; base_pct: number }[]).map((c) => [c.user_id, Number(c.base_pct) || 0]));
  const permsOf = new Map<string, string[]>();
  for (const p of perms as { user_id: string; permission_key: string }[]) permsOf.set(p.user_id, [...(permsOf.get(p.user_id) ?? []), p.permission_key]);
  const limitsOf = new Map((limits as { user_id: string }[]).map((l) => [l.user_id, l]));
  const sellersOf = new Map<string, number>();
  for (const a of assigns as { manager_user_id: string }[]) sellersOf.set(a.manager_user_id, (sellersOf.get(a.manager_user_id) ?? 0) + 1);

  return ids.map((uid) => {
    const p = profiles.get(uid);
    const raw = permsOf.get(uid) ?? [];
    const granted = grantedPermissions(raw);
    return {
      user_id: uid,
      role,
      name: p?.full_name?.trim() || p?.email || "Conta sem perfil",
      email: p?.email ?? null,
      missingProfile: !p,
      frozen: !!p?.frozen,
      created_at: p?.created_at ?? null,
      pct: pctOf.get(uid) ?? 0,
      permissions: granted,
      legacyPermissions: new Set(raw).size - granted.length,
      limits: limitsFromRow(limitsOf.get(uid) as never),
      sellers: sellersOf.get(uid) ?? 0,
    };
  });
}

/** Contas da equipe de um papel. Não depende da lista de perfis da casca, então não some a cada atualização dela. */
export function useStaffTeam(role: StaffRole) {
  return useQuery({ queryKey: staffTeamKey(role), queryFn: () => loadTeam(role), staleTime: 30_000 });
}
