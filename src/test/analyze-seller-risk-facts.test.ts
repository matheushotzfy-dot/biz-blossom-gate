import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRiskFacts, coverageNote, LIST_CAP, parseSalesSummary, summarizeSales, type SaleRow,
} from "../../supabase/functions/analyze-seller-risk/facts";

const sale = (status: string, amount: number, method = "pix", refunded = 0): SaleRow => ({ status, amount, payment_method: method, refunded_amount: refunded });
const base = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-25T03:00:00.000Z", account: { created_at: "2026-01-01", status: "approved", frozen: false }, balance: "120.5" };

describe("análise de risco: o que vai para a IA", () => {
  it("soma as vendas com reembolso, chargeback e disputa separados", () => {
    const s = summarizeSales([sale("approved", 10), sale("paid", 20.1, "credit_card"), sale("refunded", 30, "boleto", 30), sale("approved", 40, "pix", 5), sale("chargedback", 50, "credit_card"), sale("disputed", 60), sale("pending", 70)], true);
    expect(s).toMatchObject({ total: 7, paid_count: 3, paid_amount: 70.1, refunded_count: 2, refunded_amount: 35, chargeback_count: 1, disputed_count: 1, complete: true });
    expect(s.by_method).toEqual({ pix: 4, credit_card: 2, boleto: 1 });
  });

  it("lê a soma do banco, com números em texto, e recusa formato estranho", () => {
    expect(parseSalesSummary({ total: "2104", paid_count: 2101, paid_amount: "21030.00", refunded_count: 2, refunded_amount: "60", chargeback_count: 1, disputed_count: 1, by_method: { pix: 1052, credit_card: 1051, boleto: 1 }, complete: true }))
      .toMatchObject({ total: 2104, paid_amount: 21030, by_method: { pix: 1052 }, complete: true });
    expect(parseSalesSummary(null)).toBeNull();
    expect(parseSalesSummary([])).toBeNull();
    expect(parseSalesSummary({ foo: 1 })).toBeNull();
  });

  it("nenhum texto escrito por pessoa chega ao modelo", () => {
    const secret = "Maria da Silva CPF 123.456.789-09 maria@exemplo.com";
    const facts = buildRiskFacts({
      ...base,
      sales: summarizeSales([sale("approved", 10)], true),
      disputes: [{ type: "med", status: "open", amount: 10, created_at: "2026-12-02", resolved_at: null, seller_response: `Resposta: ${secret}`, reason: secret }],
      disputesTotal: 1,
      movements: [{ action: "ajuste_credito", actor_role: "admin", amount: 5, balance_before: 0, balance_after: 5, created_at: "2026-12-03", reason: secret }],
      movementsTotal: 1,
    });
    const text = JSON.stringify(facts);
    expect(text).not.toContain("Maria");
    expect(text).not.toContain("123.456");
    expect(text).not.toContain("reason");
    expect(facts.disputes[0]).toEqual({ type: "med", status: "open", amount: 10, created_at: "2026-12-02", resolved_at: null, seller_responded: true });
    expect(facts.balance_movements[0]).not.toHaveProperty("reason");
    expect(facts.current_ledger_balance).toBe(120.5);
  });

  it("avisa o modelo quando a amostra é parcial", () => {
    const many = Array.from({ length: LIST_CAP + 5 }, (_, i) => ({ type: "refund", status: "open", amount: i }));
    const facts = buildRiskFacts({ ...base, sales: summarizeSales([sale("approved", 1)], false), disputes: many, disputesTotal: 900, movements: [], movementsTotal: 0 });
    expect(facts.disputes).toHaveLength(LIST_CAP);
    expect(facts.disputes_total).toBe(900);
    expect(coverageNote(facts)).toBe(`Atenção: as vendas somadas são só as 1 primeiras do período; a lista traz ${LIST_CAP} de 900 disputas.`);
    const full = buildRiskFacts({ ...base, sales: summarizeSales([], true), disputes: [], disputesTotal: 0, movements: [], movementsTotal: null });
    expect(coverageNote(full)).toBe("");
  });

  it("a função não lê o motivo nem corta as vendas em 2.000", () => {
    const src = readFileSync(join(__dirname, "..", "..", "supabase", "functions", "analyze-seller-risk", "index.ts"), "utf8");
    const selects = [...src.matchAll(/\.select\("([^"]+)"/g)].map((m) => m[1]);
    expect(selects.some((s) => /\breason\b/.test(s))).toBe(false);
    expect(src).not.toMatch(/limit\(2000\)/);
    expect(src).toMatch(/seller_risk_sales_summary/);
    expect(src).toMatch(/buildRiskFacts\(/);
  });
});
