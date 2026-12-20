import { describe, expect, it } from "vitest";
import { analyticsSchema, analyticsSellerSchema, occurrences, sellerPageCount, sellerSituation } from "@/features/admin-finance/analyticsModel";
import { ratio } from "@/features/admin-finance/overviewModel";

describe("analytics invariants", () => {
  it("keeps an empty seller list on one page", () => { expect(sellerPageCount(0)).toBe(1); });
  it("does not hide the final seller page", () => { expect(sellerPageCount(26)).toBe(2); expect(sellerPageCount(50)).toBe(2); });
  it("never divides zero attempts", () => { expect(ratio(0, 0)).toBe(0); expect(ratio(3, 4)).toBe(75); });
  it("rejects incomplete server results instead of rendering zero totals", () => { expect(analyticsSchema.safeParse({ summary: {} }).success).toBe(false); });
  it("rejects invalid seller counts", () => {
    expect(analyticsSellerSchema.safeParse({ user_id: "invalid", sales: -1 }).success).toBe(false);
  });
});

describe("situação do seller nas análises", () => {
  it("aprovada e ativa", () => { expect(sellerSituation({ account_status: "approved", active: true }).label).toBe("Aprovada"); });
  it("aprovada sem estar ativa é saldo congelado", () => {
    expect(sellerSituation({ account_status: "approved", active: false }).label).toBe("Saldo congelado");
    expect(sellerSituation({ account_status: "frozen", active: false }).label).toBe("Saldo congelado");
  });
  it("usa o vocabulário único das outras telas", () => {
    expect(sellerSituation({ account_status: "pending_review", active: false }).label).toBe("Em análise");
    expect(sellerSituation({ account_status: "blocked", active: false }).label).toBe("Bloqueada");
  });
  it("soma as ocorrências do período", () => {
    expect(occurrences({ refunds: 1, refund_amount: 97, chargebacks: 1, chargeback_amount: 197, med: 2, med_amount: 300 } as never)).toEqual({ count: 4, amount: 594 });
  });
});
