/**
 * Permissões que a equipe pode receber. Só entram aqui as que o servidor aplica de verdade (RPCs e políticas):
 * "ver financeiro", "analytics", produtos, reembolso, MED e premiações existiam na lista, mas nada no banco nem
 * no painel da equipe as usa, então davam a impressão de liberar algo que não liberavam.
 */
export const STAFF_PERMISSIONS = [
  { key: 'view_sellers', label: 'Ver telefone, documento e último acesso dos sellers da carteira', group: 'Carteira' },
  { key: 'view_transactions', label: 'Ver as vendas da carteira', group: 'Carteira' },
  { key: 'view_withdrawals', label: 'Ver os saques da carteira', group: 'Carteira' },
  { key: 'view_disputes', label: 'Ver disputas e MED da carteira', group: 'Carteira' },
  { key: 'approve_kyc', label: 'Aprovar verificação de identidade', group: 'Verificação' },
  { key: 'reject_kyc', label: 'Reprovar verificação de identidade', group: 'Verificação' },
  { key: 'edit_fees', label: 'Alterar taxas dentro do piso', group: 'Operações' },
  { key: 'edit_seller_notes', label: 'Ler e escrever observações', group: 'Operações' },
  { key: 'freeze_seller_withdrawals', label: 'Bloquear saques para análise', group: 'Operações' },
  { key: 'view_support', label: 'Ver chamados de suporte', group: 'Suporte' },
  { key: 'respond_support', label: 'Responder chamados', group: 'Suporte' },
];
/**
 * Permissão que só vale junto com outra. O servidor só deixa responder chamado quem também pode ver
 * (`admin_support.sql`: `view_support` E `respond_support`), então a tela liga as duas juntas.
 */
export const PERMISSION_REQUIRES: Readonly<Record<string, string>> = { respond_support: 'view_support' };

/**
 * Liga ou desliga uma permissão mantendo as dependências: ligar "Responder chamados" liga "Ver chamados";
 * desligar "Ver chamados" desliga "Responder chamados". Devolve a lista nova, sem repetidos.
 */
export function togglePermission(current: readonly string[], key: string, on: boolean): string[] {
  const next = new Set(current);
  if (on) {
    next.add(key);
    const needs = PERMISSION_REQUIRES[key];
    if (needs) next.add(needs);
  } else {
    next.delete(key);
    for (const [k, needs] of Object.entries(PERMISSION_REQUIRES)) if (needs === key) next.delete(k);
  }
  return [...next];
}

/**
 * Texto de cada permissão conforme o papel. Gerente só alcança a carteira dele; funcionário alcança todos os
 * sellers da plataforma (o servidor decide em `app_private.staff_reach`), então "da carteira" seria mentira para ele.
 */
export function staffPermissionLabel(p: { key: string; label: string }, role: 'manager' | 'employee'): string {
  if (role === 'manager') return p.label;
  const platform: Record<string, string> = {
    view_sellers: 'Ver telefone, documento e último acesso de qualquer seller',
    view_transactions: 'Ver as vendas de todos os sellers',
    view_withdrawals: 'Ver os saques de qualquer seller',
    view_disputes: 'Ver disputas e MED de qualquer seller',
  };
  return platform[p.key] ?? p.label;
}
export const staffPermissionGroup = (group: string, role: 'manager' | 'employee') => (role === 'employee' && group === 'Carteira' ? 'Plataforma' : group);
export interface StaffFeeLimits { min_transaction_percentage: number; min_transaction_fixed: number; min_withdrawal_fee: number }
export const DEFAULT_STAFF_LIMITS: StaffFeeLimits = { min_transaction_percentage: 2, min_transaction_fixed: 1, min_withdrawal_fee: 3 };
/** Teto de cada piso, o mesmo de `configure_staff`. */
export const STAFF_LIMIT_MAX: Record<keyof StaffFeeLimits, number> = { min_transaction_percentage: 100, min_transaction_fixed: 1000000, min_withdrawal_fee: 1000000 };
export const STAFF_COMMISSION_MAX = 50;
/**
 * Confere só os três pisos e a comissão. Antes percorria todas as chaves do objeto: a linha de `staff_fee_limits`
 * vinda do banco traz também `user_id`, `updated_at`… (texto), e "Salvar permissões" nunca salvava.
 */
export function validStaffLimits(limits: StaffFeeLimits, commission: number): boolean {
  const ok = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
  return ok(commission, STAFF_COMMISSION_MAX) && (Object.keys(STAFF_LIMIT_MAX) as (keyof StaffFeeLimits)[]).every((k) => ok(limits[k], STAFF_LIMIT_MAX[k]));
}
/** Os três pisos de uma linha de `staff_fee_limits` (ou o padrão quando a conta ainda não tem linha). */
export function limitsFromRow(row: Partial<Record<keyof StaffFeeLimits, unknown>> | null | undefined): StaffFeeLimits {
  if (!row) return { ...DEFAULT_STAFF_LIMITS };
  const n = (v: unknown, d: number) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
  return {
    min_transaction_percentage: n(row.min_transaction_percentage, DEFAULT_STAFF_LIMITS.min_transaction_percentage),
    min_transaction_fixed: n(row.min_transaction_fixed, DEFAULT_STAFF_LIMITS.min_transaction_fixed),
    min_withdrawal_fee: n(row.min_withdrawal_fee, DEFAULT_STAFF_LIMITS.min_withdrawal_fee),
  };
}
/** Só as chaves que existem hoje: permissões antigas guardadas no banco não contam ("15 de 11"). */
export const grantedPermissions = (keys: readonly string[]): string[] => [...new Set(keys)].filter((k) => STAFF_PERMISSIONS.some((p) => p.key === k));
