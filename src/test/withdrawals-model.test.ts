import { describe, expect, it } from "vitest";
import {
  fmtDateTime, groupOf, isHighValue, isNewSeller, isRecentAuthError, parseAmount, parseCryptoCheck, parsePercent, parseRevealedKey, parseWdPage, payBlockReason,
  proofProblem, rejectSummary, revealErrorMessage, serverMessage, stateOfItem, statusOf, unavailableKeyText, validateAdjustment, waitingLabel, withdrawalAlerts, type SellerState,
} from "@/features/admin-withdrawals/withdrawalsModel";

const NOW = new Date("2026-11-25T12:00:00Z").getTime();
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

describe("fila do servidor (get_admin_withdrawals_page)", () => {
  it("lê itens, total, resumo por situação e a fila inteira; grupo que não veio fica zerado", () => {
    const page = parseWdPage({
      items: [{ id: "w1" }], total: 7, generated_at: "2026-12-21T10:00:00Z",
      summary: { pending: { count: 3, amount: "1500.5", fees: 15, net: 1485.5 }, approved: { count: 2, amount: 900, fees: 10, net: 890 } },
      queue: { count: 4, amount: 2000, oldest_at: "2026-12-01T10:00:00Z", blocked: 1 },
    });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(7);
    expect(page.summary.pending).toEqual({ count: 3, amount: 1500.5, fees: 15, net: 1485.5 });
    expect(page.summary.rejected).toEqual({ count: 0, amount: 0, fees: 0, net: 0 });
    expect(page.queue).toEqual({ count: 4, amount: 2000, oldestAt: "2026-12-01T10:00:00Z", blocked: 1 });
  });
  it("resposta sem lista é erro, nunca fila vazia", () => {
    expect(() => parseWdPage({ total: 0 })).toThrow(/formato inesperado/);
    expect(() => parseWdPage(null)).toThrow();
  });
  it("a situação da conta vem junto do saque e alimenta os alertas", () => {
    const st = stateOfItem({ withdrawal_blocked: true, withdrawal_block_reason: "Em análise", account_status: "approved", balance_frozen: true, seller_created_at: "2026-01-01T00:00:00Z" });
    expect(st).toEqual({ block: { reason: "Em análise", since: null }, accountStatus: "approved", frozen: false, balanceFrozen: true, createdAt: "2026-01-01T00:00:00Z" });
    expect(codes(withdrawalAlerts(10, st, undefined, NOW))).toEqual(["blocked", "balance_frozen"]);
  });
  it("grupos de situação iguais aos do servidor; cripto aprovado aparece como Enviado", () => {
    expect(["pending", "processing"].map(groupOf)).toEqual(["pending", "pending"]);
    expect(["approved", "completed", "paid"].map(groupOf)).toEqual(["approved", "approved", "approved"]);
    expect(["rejected", "failed", "cancelled", "canceled"].map(groupOf)).toEqual(["rejected", "rejected", "rejected", "rejected"]);
    expect(statusOf({ status: "approved", withdrawal_type: "crypto" })).toEqual({ label: "Enviado", tone: "good" });
    expect(statusOf({ status: "approved", withdrawal_type: "pix" }).label).toBe("Aprovado");
  });
});

describe("conferência do cripto e chave do pedido", () => {
  it("só libera o envio com ok explícito e nenhum bloqueio", () => {
    expect(parseCryptoCheck({ ok: true, blockers: [] })).toEqual({ ok: true, blockers: [] });
    expect(parseCryptoCheck({ ok: false, blockers: [{ code: "balance_frozen", message: "O saldo desta conta está congelado." }] }).blockers[0].message).toMatch(/congelado/);
    expect(parseCryptoCheck({ blockers: [] }).ok).toBe(false);
    expect(parseCryptoCheck(null).ok).toBe(false);
  });
  it("chave revelada só vale com valor; sem cópia diz que foi removida ou que não é Pix", () => {
    expect(parseRevealedKey({ available: true, key_type: "email", key_value: "a@b.com", masked: "a***@b.com" })).toEqual({ available: true, reason: null, keyType: "email", keyValue: "a@b.com", masked: "a***@b.com" });
    expect(parseRevealedKey({ available: false, reason: "key_removed" }).available).toBe(false);
    expect(parseRevealedKey({ available: true, key_value: "" }).available).toBe(false);
    expect(unavailableKeyText("key_removed")).toMatch(/removida pelo seller/);
    expect(unavailableKeyText("not_pix")).toMatch(/não é por chave Pix/);
  });
  it("o limite de revelações tem mensagem própria; outros erros não viram 'sem permissão'", () => {
    expect(revealErrorMessage({ message: "muitas chaves reveladas em pouco tempo; espere alguns minutos" }, () => "x")).toMatch(/até 60 a cada 10 minutos/);
    expect(revealErrorMessage({ message: "Failed to fetch" }, () => "Sem conexão. Tente novamente.")).toBe("Sem conexão. Tente novamente.");
  });
  it("erro do servidor em português aparece como veio; texto técnico vira a frase de reserva", () => {
    expect(serverMessage({ message: "esse hash já fechou outro saque" }, "x")).toBe("Esse hash já fechou outro saque");
    expect(serverMessage({ message: "relation \"withdrawals\" does not exist" }, "Tente de novo.")).toBe("Tente de novo.");
    expect(serverMessage({ message: "Could not find the function public.x in the schema cache", code: "PGRST202" }, "Tente de novo.")).toBe("Tente de novo.");
    expect(isRecentAuthError({ message: "reautenticação necessária: confirme sua senha" })).toBe(true);
    expect(isRecentAuthError({ message: "saque não encontrado" })).toBe(false);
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
});
