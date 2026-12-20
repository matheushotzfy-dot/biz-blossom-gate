import { describe, expect, it } from "vitest";
import {
  fmtDateTime, isHighValue, isNewSeller, keyOfWithdrawal, mergeById, parseAmount, parsePercent, payBlockReason, proofProblem, rejectSummary, revealErrorMessage,
  sortQueue, statusOf, summarizeWithdrawals, validateAdjustment, waitingLabel, withdrawalAlerts, type SellerState,
} from "@/features/admin-withdrawals/withdrawalsModel";

const NOW = new Date("2026-11-25T12:00:00Z").getTime();
const w = (over: Record<string, unknown>) => ({ id: "w1", status: "pending", user_id: "u1", amount: 100, fee_amount: 5, net_amount: 95, processed_at: null, created_at: "2026-11-24T10:00:00Z", ...over }) as never;
const seller = (over: Partial<SellerState> = {}): SellerState => ({ block: null, accountStatus: "approved", frozen: false, balanceFrozen: false, createdAt: "2026-01-01T00:00:00Z", ...over });
const codes = (a: { code: string }[]) => a.map((x) => x.code);

describe("alertas da fila de saques", () => {
  it("seller com menos de 30 dias é novo; sem data conhecida NÃO conta como novo (vira 'Perfil não carregado')", () => {
    expect(isNewSeller("2026-11-01T00:00:00Z", NOW)).toBe(true);
    expect(isNewSeller("2026-10-01T00:00:00Z", NOW)).toBe(false);
    expect(isNewSeller(undefined, NOW)).toBe(false);
    expect(codes(withdrawalAlerts(100, undefined, undefined, NOW))).toEqual(["unknown_profile"]);
    expect(codes(withdrawalAlerts(100, undefined, "2026-11-20T00:00:00Z", NOW))).toEqual(["new_seller"]);
  });
  it("valor alto começa em R$ 50 mil", () => {
    expect(isHighValue(49_999.99)).toBe(false);
    expect(isHighValue(50_000)).toBe(true);
    expect(codes(withdrawalAlerts(60_000, seller(), undefined, NOW))).toEqual(["high_value"]);
  });
  it("bloqueio, congelamento e cadastro vêm primeiro, do mais grave para o mais leve", () => {
    const st = seller({ block: { reason: "Em análise", since: null }, frozen: true, balanceFrozen: true, accountStatus: "pending_review", createdAt: "2026-11-20T00:00:00Z" });
    expect(codes(withdrawalAlerts(60_000, st, undefined, NOW))).toEqual(["blocked", "frozen", "balance_frozen", "account_pending", "high_value", "new_seller"]);
    expect(codes(withdrawalAlerts(10, seller({ accountStatus: "banned" }), undefined, NOW))).toEqual(["account_closed"]);
  });
  it("não deixa fechar cripto com bloqueio de saque, conta ou saldo congelado ou conta bloqueada", () => {
    const blocked = seller({ block: { reason: "Suspeita de fraude", since: null } });
    expect(payBlockReason(withdrawalAlerts(10, blocked, undefined, NOW), blocked)).toMatch(/bloqueados para análise \(Suspeita de fraude\).*não mande o USDT/);
    const frozen = seller({ balanceFrozen: true });
    expect(payBlockReason(withdrawalAlerts(10, frozen, undefined, NOW), frozen)).toMatch(/congelado/);
    const ok = seller({ createdAt: "2026-11-20T00:00:00Z" });
    expect(payBlockReason(withdrawalAlerts(60_000, ok, undefined, NOW), ok)).toBeNull();
  });
});

describe("summarizeWithdrawals", () => {
  it("separa pendentes, aprovados e recusados; taxa só dos aprovados; guarda o pendente mais antigo e conta os com alerta", () => {
    const rows = [w({}), w({ id: "w2", amount: 60_000, user_id: "u2", created_at: "2026-11-20T10:00:00Z" }), w({ id: "w3", status: "approved", amount: 200, fee_amount: 10 }), w({ id: "w4", status: "rejected", amount: 300, fee_amount: 15 })];
    const t = summarizeWithdrawals(rows, (i) => i === 1);
    expect(t).toEqual({ pendingCount: 2, pendingAmount: 60_100, oldestPending: "2026-11-20T10:00:00Z", flagged: 1, paidCount: 1, paidAmount: 200, rejectedCount: 1, fees: 10 });
  });
  it("junta pendentes e decididos sem repetir o mesmo saque", () => {
    expect(mergeById([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("situação: cripto aprovado aparece como Enviado", () => {
    expect(statusOf({ status: "approved", withdrawal_type: "crypto" })).toEqual({ label: "Enviado", tone: "good" });
    expect(statusOf({ status: "approved", withdrawal_type: "pix" }).label).toBe("Aprovado");
  });
});

describe("chave Pix do pedido", () => {
  const keys = [{ id: "old", key_type: "cpf", key_value: "123" }, { id: "k2", key_type: "email", key_value: "a@b.com" }];
  it("devolve só a chave do pedido; sem ela, nenhuma (nunca a mais antiga do seller)", () => {
    expect(keyOfWithdrawal(keys, "k2")?.key_value).toBe("a@b.com");
    expect(keyOfWithdrawal(keys, "apagada")).toBeNull();
    expect(keyOfWithdrawal(keys, null)).toBeNull();
  });
  it("o limite de revelações tem mensagem própria; outros erros não viram 'sem permissão'", () => {
    expect(revealErrorMessage({ message: "rate limit exceeded" }, () => "x")).toMatch(/até 30 a cada 10 minutos/);
    expect(revealErrorMessage({ message: "Failed to fetch" }, () => "Sem conexão. Tente novamente.")).toBe("Sem conexão. Tente novamente.");
  });
});

describe("comprovante e resultado da recusa", () => {
  it("aceita só os formatos do bucket e até 5 MB", () => {
    expect(proofProblem({ type: "application/pdf", size: 1000 })).toBeNull();
    expect(proofProblem({ type: "image/webp", size: 1000 })).toBeNull();
    for (const type of ["image/gif", "image/heic", "image/svg+xml", "image/bmp"]) expect(proofProblem({ type, size: 10 })).toMatch(/PDF, JPG, PNG ou WebP/);
    expect(proofProblem({ type: "image/png", size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
  });
  it("conta recusados, já decididos e com erro; sem nenhum recusado é erro", () => {
    expect(rejectSummary({ done: ["a"], skipped: [], failed: [] })).toEqual({ text: "1 saque recusado. O valor voltou para o saldo do seller.", kind: "success" });
    expect(rejectSummary({ done: ["a"], skipped: ["b"], failed: [{ id: "c", message: "boom" }] })).toEqual({ text: "1 saque recusado, 1 já tinha sido decidido, 1 com erro (boom)", kind: "warning" });
    expect(rejectSummary({ done: [], skipped: [], failed: [{ id: "c", message: "boom" }] }).kind).toBe("error");
  });
});

describe("valores digitados", () => {
  it("entende formato brasileiro e ponto decimal; recusa o resto", () => {
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("R$ 150,5")).toBe(150.5);
    expect(parseAmount("1234.56")).toBe(1234.56);
    expect(parseAmount("100")).toBe(100);
    for (const bad of ["", "abc", "1,234,56", "-5", "12.345", "1e3", "10,999"]) expect(parseAmount(bad)).toBeNull();
  });
  it("ajuste: valida seller, valor e motivo, nessa ordem", () => {
    expect(validateAdjustment({ userId: "", amount: "10", reason: "motivo ok" })).toMatch(/seller/);
    expect(validateAdjustment({ userId: "u", amount: "", reason: "motivo ok" })).toMatch(/valor em reais/);
    expect(validateAdjustment({ userId: "u", amount: "1.500", reason: "motivo ok" })).toBe("Use vírgula nos centavos: 1.500,00.");
    expect(validateAdjustment({ userId: "u", amount: "0", reason: "motivo ok" })).toMatch(/maior que zero/);
    expect(validateAdjustment({ userId: "u", amount: "1.000.000,01", reason: "motivo ok" })).toMatch(/máximo/);
    expect(validateAdjustment({ userId: "u", amount: "10", reason: "abc" })).toMatch(/motivo/);
    expect(validateAdjustment({ userId: "u", amount: "1.000.000,00", reason: "motivo ok" })).toBeNull();
  });
});

describe("percentual digitado", () => {
  it("lê vírgula e ponto, de 0 a 100, com até 2 casas", () => {
    expect(parsePercent("12,5")).toBe(12.5);
    expect(parsePercent("12.5")).toBe(12.5);
    expect(parsePercent("0")).toBe(0);
    expect(parsePercent("100")).toBe(100);
    expect(parsePercent(" 7,25% ")).toBe(7.25);
  });
  it("recusa o que não dá para entender, passa de 100 ou tem 3 casas", () => {
    for (const bad of ["", "abc", "-1", "100,01", "101", "12,345", "1.500", "5%%"]) expect(parsePercent(bad)).toBeNull();
  });
});

describe("datas e fila", () => {
  it("mostra a data no fuso de Brasília", () => {
    expect(fmtDateTime("2026-11-25T01:30:00Z")).toBe("24/11/2026 às 22:30");
    expect(fmtDateTime(null)).toBe("—");
    expect(fmtDateTime("lixo")).toBe("—");
  });
  it("tempo de espera", () => {
    const base = new Date("2026-11-25T12:00:00Z").getTime();
    expect(waitingLabel("2026-11-25T11:59:40Z", base)).toBe("agora");
    expect(waitingLabel("2026-11-25T11:25:00Z", base)).toBe("há 35 min");
    expect(waitingLabel("2026-11-25T07:00:00Z", base)).toBe("há 5 h");
    expect(waitingLabel("2026-11-24T10:00:00Z", base)).toBe("há 1 dia");
    expect(waitingLabel("2026-11-20T10:00:00Z", base)).toBe("há 5 dias");
  });
  it("decididos se ordenam pela data da decisão", () => {
    const rows = [{ created_at: "2026-11-01T00:00:00Z", processed_at: "2026-11-05T00:00:00Z", status: "approved", id: "a" }, { created_at: "2026-11-03T00:00:00Z", processed_at: "2026-11-04T00:00:00Z", status: "rejected", id: "b" }];
    expect(sortQueue(rows, false).map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("pendentes: mais antigo primeiro; histórico: mais novo primeiro", () => {
    const rows = [{ created_at: "2026-11-02T00:00:00Z", id: "b" }, { created_at: "2026-11-01T00:00:00Z", id: "a" }, { created_at: "2026-11-03T00:00:00Z", id: "c" }];
    expect(sortQueue(rows, true).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(sortQueue(rows, false).map((r) => r.id)).toEqual(["c", "b", "a"]);
  });
});
