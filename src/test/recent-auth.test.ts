import { describe, expect, it } from "vitest";
import { authAgeSeconds, isRecentAuth } from "../../supabase/functions/_shared/recent-auth";

const b64url = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const tokenWith = (payload: unknown) => `Bearer ${b64url({ alg: "HS256" })}.${b64url(payload)}.assinatura`;

describe("senha digitada há pouco (edge functions)", () => {
  const now = 1_800_000_000;

  it("lê o carimbo mais novo do amr", () => {
    const header = tokenWith({ amr: [{ method: "password", timestamp: now - 900 }, { method: "otp", timestamp: now - 120 }] });
    expect(authAgeSeconds(header, now)).toBe(120);
    expect(isRecentAuth(header, 600, now)).toBe(true);
  });

  it("recusa senha antiga, token sem amr e token quebrado", () => {
    expect(isRecentAuth(tokenWith({ amr: [{ method: "password", timestamp: now - 601 }] }), 600, now)).toBe(false);
    expect(isRecentAuth(tokenWith({ sub: "x" }), 600, now)).toBe(false);
    expect(isRecentAuth("Bearer nada", 600, now)).toBe(false);
    expect(isRecentAuth(null, 600, now)).toBe(false);
  });

  it("não aceita carimbo do futuro além da folga de relógio", () => {
    expect(isRecentAuth(tokenWith({ amr: [{ method: "password", timestamp: now + 3600 }] }), 600, now)).toBe(false);
  });
});
