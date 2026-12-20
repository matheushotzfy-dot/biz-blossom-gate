/**
 * Ajudantes das escritas do admin que passaram para funções do servidor (fase 2, 2026-12-20): saque recusado,
 * comprovante, taxas individuais, permissões financeiras, comissão e achados de segurança. Sem React.
 * As funções falam em português ("explique o motivo (mínimo 5 caracteres)", "este saque já foi decidido"): a tela
 * mostra a frase, só com a primeira letra maiúscula e ponto final.
 */
import { EMPTY_FEES, parseFee, type FeeForm, type FeeKey } from "./sellersModel";

const messageOf = (e: unknown) => String((e as { message?: unknown } | null)?.message ?? (typeof e === "string" ? e : "")).trim();

/** O servidor pediu a senha de novo (`assert_recent_auth`). */
export const needsPassword = (e: unknown) => /reautentica|recent.?auth|confirme sua senha/i.test(messageOf(e));

/** A função ainda não existe no banco (migration não aplicada). */
export const missingFunction = (e: unknown) =>
  (e as { code?: unknown } | null)?.code === "PGRST202" || /could not find the function|function .* does not exist|schema cache/i.test(messageOf(e));

/** Mensagem do servidor para a pessoa. Texto técnico (SQL, PostgREST) vira o `fallback`. */
export function adminWriteError(e: unknown, fallback: string): string {
  const raw = messageOf(e);
  if (!raw) return fallback;
  if (needsPassword(e)) return "Confirme sua senha e tente de novo.";
  if (missingFunction(e)) return "Esta ação ainda não está disponível no servidor. Nada mudou.";
  if (/not authorized|permission denied|row-level security|forbidden/i.test(raw)) return "Você não tem permissão para esta ação.";
  if (/failed to fetch|network|timeout/i.test(raw)) return "Sem conexão com o servidor. Confira a internet e tente de novo.";
  if (/relation|column|constraint|pg_|postgres|PGRST|violates|syntax|invalid input/i.test(raw)) return fallback;
  const text = raw.replace(/^P0001:\s*/, "").slice(0, 300);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
}

/** "este saque já foi decidido" / "este pagamento já foi decidido": outra pessoa decidiu antes. */
export const alreadyDecided = (e: unknown) => /já foi decidido|already decided/i.test(messageOf(e));

const FEE_KEYS = Object.keys(EMPTY_FEES) as FeeKey[];

/**
 * Só os campos que mudaram, para `admin_set_custom_fees` (ausente = não muda; `null` = volta a seguir a plataforma).
 * Supõe o formulário já validado (`feeProblems` vazio).
 */
export function feeChanges(initial: Partial<Record<FeeKey, number | null>> | null | undefined, form: FeeForm): Partial<Record<FeeKey, number | null>> {
  const out: Partial<Record<FeeKey, number | null>> = {};
  for (const key of FEE_KEYS) {
    const raw = initial?.[key];
    const before = raw === null || raw === undefined ? null : Number(raw);
    const v = parseFee(form[key]);
    const after = v === null || Number.isNaN(v) ? null : v;
    if (after !== before) out[key] = after;
  }
  return out;
}
