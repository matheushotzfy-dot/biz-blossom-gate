/**
 * Confere se a senha foi digitada há pouco tempo (mesma regra de `app_private.assert_recent_auth` no banco).
 * Lê o `amr` do JWT que a função já validou com `auth.getUser()`; sem Deno, para o vitest importar.
 */
export function authAgeSeconds(authHeader: string | null, nowSeconds = Math.floor(Date.now() / 1000)): number | null {
  try {
    const token = (authHeader ?? "").replace(/^Bearer\s+/i, "");
    const part = token.split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(b64 + "===".slice((b64.length + 3) % 4)));
    const stamps = (Array.isArray(payload?.amr) ? payload.amr : [])
      .map((entry: { timestamp?: unknown }) => Number(entry?.timestamp))
      .filter((value: number) => Number.isFinite(value) && value > 0);
    if (!stamps.length) return null;
    return nowSeconds - Math.max(...stamps);
  } catch {
    return null;
  }
}

/** Senha confirmada nos últimos `maxSeconds` (10 minutos, igual ao banco). */
export function isRecentAuth(authHeader: string | null, maxSeconds = 600, nowSeconds?: number): boolean {
  const age = authAgeSeconds(authHeader, nowSeconds);
  return age !== null && age >= -60 && age <= maxSeconds;
}

export const REAUTH_MESSAGE = "reautenticação necessária: confirme sua senha";
