import { describe, expect, it } from "vitest";
import { DEFAULT_STAFF_LIMITS, grantedPermissions, limitsFromRow, validStaffLimits } from "@/features/staff/staffPolicy";
import {
  canApproveRequest, commissionsCsv, describeStaffChanges, freeBalance, requestDirection, requestTitle, staffServerError, sumLedger, type CommissionRow,
} from "@/features/staff/staffModel";
import { parseLimitsDraft } from "@/features/staff/StaffFields";

describe("pisos e permissões da equipe", () => {
  it("a linha do banco (com texto junto) vira os três pisos e passa na validação", () => {
    const row = { user_id: "u", min_transaction_percentage: "2.5", min_transaction_fixed: 1, min_withdrawal_fee: 3, updated_by: "adm", created_at: "2026-10-01", updated_at: "2026-10-02" };
    const limits = limitsFromRow(row);
    expect(limits).toEqual({ min_transaction_percentage: 2.5, min_transaction_fixed: 1, min_withdrawal_fee: 3 });
    expect(validStaffLimits(limits, 20)).toBe(true);
    // mesmo se alguém passar a linha inteira, só as três chaves contam
    expect(validStaffLimits({ ...limits, ...{ user_id: "u", updated_at: "x" } } as never, 20)).toBe(true);
    expect(limitsFromRow(null)).toEqual(DEFAULT_STAFF_LIMITS);
  });

  it("permissões antigas não contam", () => {
    expect(grantedPermissions(["view_sellers", "view_financial", "view_sellers", "manage_med"])).toEqual(["view_sellers"]);
  });

  it("pisos digitados: vírgula vale, três casas não", () => {
    expect(parseLimitsDraft({ min_transaction_percentage: "2,5", min_transaction_fixed: "1.50", min_withdrawal_fee: "3" })).toEqual({ value: { min_transaction_percentage: 2.5, min_transaction_fixed: 1.5, min_withdrawal_fee: 3 }, errors: {} });
    expect(Object.keys(parseLimitsDraft({ min_transaction_percentage: "101", min_transaction_fixed: "1.500", min_withdrawal_fee: "" }).errors)).toHaveLength(3);
  });

  it("resumo do que muda ao salvar", () => {
    const before = { permissions: ["view_sellers"], limits: DEFAULT_STAFF_LIMITS, pct: 4 };
    expect(describeStaffChanges(before, { ...before, pct: 5, permissions: ["view_transactions"] }, "manager"))
      .toEqual(["Comissão de 4% para 5% da taxa de cada venda", "1 permissão ligada", "1 permissão desligada"]);
    expect(describeStaffChanges(before, before, "manager")).toEqual([]);
  });
});

describe("comissões", () => {
  it("saldo é a soma; estorno e ajuste ficam separados", () => {
    const s = sumLedger([{ type: "accrual", amount: 1.4 }, { type: "accrual", amount: 2.4 }, { type: "clawback_refund", amount: -1.4 }, { type: "payout", amount: -1 }, { type: "adjustment", amount: 0.5 }]);
    expect(s).toMatchObject({ accrued: 3.8, clawbacks: 1.4, paid: 1, adjustments: 0.5, balance: 1.9, count: 5 });
    expect(freeBalance(100, 40)).toBe(60);
  });

  it("CSV abre certo no Excel em português", () => {
    const row: CommissionRow = { user_id: "u", name: "Ana", email: "ana@x.com", role: "manager", pct: 20, accrued: 1234.5, clawbacks: 0, paid: 0, adjustments: 0, balance: 1234.5, count: 1, pendingAmount: 0, pendingCount: 0, lastPaidAt: null };
    const csv = commissionsCsv([row]);
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv.split("\r\n")[1]).toBe('"Ana";"ana@x.com";"Gerente";"20,00";"1234,50";"0,00";"0,00";"1234,50";"0,00";""');
  });
});

describe("pedidos da equipe", () => {
  it("ligar/desligar: direção escrita e aprovação travada quando falta", () => {
    expect(requestDirection("acquirer_toggle", { active: true })).toBe("on");
    expect(requestTitle("acquirer_toggle", { active: false })).toBe("Desligar adquirente");
    expect(canApproveRequest("acquirer_toggle", { seller_email: null })).toBe(false);
    expect(canApproveRequest("fee_change", null)).toBe(true);
  });

  it("erros do servidor em inglês saem em português", () => {
    expect(staffServerError({ message: "Invalid limits" })).toMatch(/0 a 50%/);
    expect(staffServerError({ message: "target is not an active manager" })).toBe("Essa conta não é um gerente ativo.");
    expect(staffServerError({ message: "reautenticação necessária: confirme sua senha" })).toBe("Confirme sua senha e tente de novo.");
  });
});
