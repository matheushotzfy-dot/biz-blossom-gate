import { describe, expect, it } from "vitest";
import { buildAlerts, commandCenterSchema, deliveryAnswer, saoPauloBounds, validateCommandSearch } from "@/features/admin-finance/commandCenterModel";

describe("command center safeguards", () => {
  it("rejects unavailable and malformed data instead of showing healthy zeroes", () => {
    expect(commandCenterSchema.safeParse(null).success).toBe(false);
    expect(commandCenterSchema.safeParse({ error_count: -1 }).success).toBe(false);
  });
  it("accepts a trimmed query and UUID", () => {
    expect(validateCommandSearch("  Maria  ")).toBe("Maria");
    expect(validateCommandSearch("30587fc1-3801-4222-9b40-d5f2c73379ec")).toHaveLength(36);
  });
  it("rejects too short and excessive searches", () => {
    expect(() => validateCommandSearch("  a ")).toThrow();
    expect(() => validateCommandSearch("a".repeat(121))).toThrow();
  });
  it("does not interpolate punctuation into REST expressions", () => {
    expect(validateCommandSearch("a%,(b)_c")).toBe("a%,(b)_c");
  });
});

const base = {
  withdrawals: { count: 0, amount: 0, oldest: null }, kyc: 0, med: 0, chargebacks: 0, refunds: 0, support: 0, error_count: 0,
  errors: [], fraud: [], webhooks: { delivered: 0, failed: 0, pending: 0 }, apps: { delivered: 0, failed: 0, pending: 0 }, risky_sellers: [], checked_at: "2026-11-25T10:00:00Z",
};

describe("alertas do centro de comando", () => {
  it("sem nada fora do normal, nenhum alerta", () => {
    expect(buildAlerts(base, { sales: 50, attempts: 60, chargebacks: 0 })).toEqual([]);
  });
  it("conversão só dispara com 20 ou mais tentativas e menos de 55%", () => {
    expect(buildAlerts(base, { sales: 5, attempts: 19, chargebacks: 0 })).toEqual([]);
    expect(buildAlerts(base, { sales: 10, attempts: 20, chargebacks: 0 }).map((a) => a.id)).toEqual(["approval"]);
    expect(buildAlerts(base, { sales: 11, attempts: 20, chargebacks: 0 })).toEqual([]);
  });
  it("chargeback usa as vendas pagas como base", () => {
    expect(buildAlerts(base, { sales: 100, attempts: 100, chargebacks: 1 })).toEqual([]); // 1%: não passa
    expect(buildAlerts(base, { sales: 99, attempts: 100, chargebacks: 1 }).map((a) => a.id)).toEqual(["chargeback"]);
    expect(buildAlerts(base, { sales: 0, attempts: 0, chargebacks: 2 })[0].detail).toMatch(/sem venda paga/);
  });
  it("sem os números do período, só as regras de agora", () => {
    const now = Date.parse("2026-11-26T12:00:00Z");
    const ops = { ...base, withdrawals: { count: 1, amount: 10, oldest: "2026-11-25T11:00:00Z" }, webhooks: { delivered: 0, failed: 2, pending: 0 }, apps: { delivered: 0, failed: 1, pending: 0 }, error_count: 3 };
    expect(buildAlerts(ops, null, now).map((a) => a.id)).toEqual(["withdrawal", "webhooks", "apps", "errors"]);
    expect(buildAlerts({ ...ops, withdrawals: { count: 1, amount: 10, oldest: "2026-11-25T13:00:00Z" } }, null, now).map((a) => a.id)).not.toContain("withdrawal");
  });
  it("cada alerta diz onde se resolve", () => {
    const ops = { ...base, webhooks: { delivered: 0, failed: 1, pending: 0 } };
    expect(buildAlerts(ops, null)[0].target).toEqual({ kind: "view", view: "deliveries", deliveries: "webhook", label: "Ver entregas" });
  });
});

describe("apoios do centro de comando", () => {
  it("período em dias de Brasília", () => {
    expect(saoPauloBounds({ from: new Date(2026, 10, 1), to: new Date(2026, 10, 30) })).toEqual({ from: "2026-11-01T00:00:00-03:00", to: "2026-11-30T23:59:59.999-03:00" });
  });
  it("support_waiting é lido quando o servidor manda e opcional quando não manda", () => {
    const base = commandCenterSchema.shape;
    expect(base.support_waiting.safeParse(undefined).success).toBe(true);
    expect(base.support_waiting.safeParse("3").data).toBe(3);
  });
  it("resposta da entrega em uma linha", () => {
    expect(deliveryAnswer({ response_status: 500, error: "x" })).toBe("Respondeu HTTP 500");
    expect(deliveryAnswer({ response_status: null, error: null })).toBe("Sem resposta");
    expect(deliveryAnswer({ response_status: null, error: "a".repeat(80) })).toHaveLength(60);
  });
});
