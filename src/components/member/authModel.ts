/**
 * Regras puras da entrada do aluno (testadas em member-auth.test.tsx): senha, e-mail, leitura dos erros das funções
 * `gated-login` e `password-reset-request` e o limite de tempo dos pedidos.
 */

/** Mesma regra de senha do painel: 8+ caracteres com maiúscula, minúscula e número. */
export const PASSWORD_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
export const PASSWORD_HINT = "Use 8 ou mais caracteres, com letra maiúscula, minúscula e número.";
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export type InvokeOutcome<T> = { data: T | null; status: number | null; network: boolean; timedOut: boolean; failed: boolean };

type FnError = { name?: string; message?: string; context?: { status?: number } } | null;

/** Lê o resultado de `functions.invoke`: o supabase-js põe o status HTTP em `error.context`. */
export function readInvoke<T>(res: { data: T | null; error: FnError }): InvokeOutcome<T> {
  const err = res.error;
  if (!err) return { data: res.data, status: 200, network: false, timedOut: false, failed: false };
  const status = typeof err.context?.status === "number" ? err.context.status : null;
  const network = err.name === "FunctionsFetchError" || err.name === "FunctionsRelayError" || /failed to fetch|network|load failed/i.test(err.message ?? "");
  return { data: res.data, status, network: network && status === null, timedOut: false, failed: true };
}

/** Pedido com limite de tempo: se a função travar, a tela não fica girando para sempre. */
export async function withTimeout<T>(job: Promise<{ data: T | null; error: FnError }>, ms: number): Promise<InvokeOutcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<InvokeOutcome<T>>((resolve) => {
    timer = setTimeout(() => resolve({ data: null, status: null, network: false, timedOut: true, failed: true }), ms);
  });
  try {
    return await Promise.race([job.then(readInvoke, (e) => readInvoke<T>({ data: null, error: e as FnError })), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type LoginBody = { success?: boolean; error?: string; code?: string; locked?: boolean; access_token?: string; refresh_token?: string };

/** O que dizer quando o login não passou. `null` = passou. */
export function loginProblem(out: InvokeOutcome<LoginBody>): string | null {
  if (out.timedOut) return "O servidor demorou demais para responder. Tente de novo em instantes.";
  if (out.network) return "Sem conexão. Confira a internet e tente de novo.";
  const body = out.data;
  if (body?.success && body.access_token && body.refresh_token) return null;
  if (body && body.success === false) {
    if (body.code === "account_blocked") return "Esta conta está bloqueada. Fale com o suporte de quem vendeu o curso.";
    if (body.code === "account_frozen") return body.error || "Esta conta está suspensa no momento.";
    if (body.code === "temporarily_blocked" || body.locked) return body.error || "Muitas tentativas. Espere 15 minutos e tente de novo.";
    if (body.code === "invalid_credentials") return "E-mail ou senha incorretos. Se acabou de criar a conta, confirme o e-mail antes.";
    return body.error || "E-mail ou senha incorretos.";
  }
  if (out.status && out.status >= 500) return "O servidor está com problema agora. Tente de novo em instantes.";
  return "Não deu para entrar agora. Tente de novo.";
}

/** Pedido do código de recuperação. `null` = enviado (a resposta não diz se o e-mail tem conta, de propósito). */
export function resetRequestProblem(out: InvokeOutcome<unknown>): string | null {
  if (!out.failed) return null;
  if (out.timedOut) return "O envio do código demorou demais. Tente de novo em instantes.";
  if (out.network) return "Sem conexão. O código não foi enviado. Confira a internet e tente de novo.";
  if (out.status === 429) return "Você pediu códigos demais. Espere 15 minutos e peça de novo, ou use o último código que chegou.";
  if (out.status === 503) return "O envio de código está fora do ar agora. Tente de novo mais tarde.";
  return "O código não foi enviado. Tente de novo em instantes.";
}

/** Erro ao conferir o código. O Supabase usa a mesma mensagem para vencido e errado. */
export function codeProblem(message: string): string {
  if (/expired|invalid|token/i.test(message)) return "Código incorreto ou vencido. Confira o e-mail ou peça um novo código.";
  if (/rate|too many|429/i.test(message)) return "Muitas tentativas com o código. Espere alguns minutos.";
  return "Não deu para conferir o código. Tente de novo.";
}

/** Erro ao gravar a nova senha (o código continua valendo: só a senha precisa mudar). */
export function newPasswordProblem(message: string): string {
  if (/different|same/i.test(message)) return "Escolha uma senha diferente da anterior.";
  if (/weak|pwned|password/i.test(message)) return `Escolha uma senha mais forte. ${PASSWORD_HINT}`;
  if (/session|jwt|expired/i.test(message)) return "O tempo para trocar a senha acabou. Peça um novo código.";
  return "A nova senha não foi salva. Tente de novo.";
}
