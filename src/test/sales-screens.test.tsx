import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { SalesOverview, deltaText, pointLabel } from "@/components/sales/SalesOverview";
import { buildSeries } from "@/components/home/series";
import { dayHeading, groupByDay, timeLabel } from "@/components/seller-ui/txMeta";
import { expiryNote, linkConversion, linkStatus } from "@/features/payment-links/PaymentLinkList";
import { estimatedMonthly, planMonthlyValue } from "@/components/subscriptions/planMeta";
import type { Plan } from "@/components/subscriptions/types";
import type { DashboardStats } from "@/hooks/useQueryData";
import type { PaymentLink } from "@/features/payment-links/types";

const text = (el: HTMLElement) => (el.textContent ?? "").replace(/\u00a0/g, " ");

const STATS: DashboardStats = {
  current: {
    total_count: 11, approved_count: 9, revenue: 897.3, net_revenue: 835.03, unique_customers: 6, chargeback_count: 0,
    pix_total: 5, pix_approved: 5, card_total: 6, card_approved: 4, boleto_total: 0, boleto_approved: 0,
  },
  previous: { approved_count: 7, revenue: 600 },
  series: [],
  global: { pending_balance: 0, received_today: 0, disputed_amount: 0 },
};

describe("resumo de vendas", () => {
  it("mostra o líquido, o que os clientes pagaram e a aprovação só das formas que tiveram cobrança", () => {
    render(<SalesOverview stats={STATS} points={[]} bucket="hour" hidden={false} />);
    const box = screen.getByRole("region", { name: "Resumo do período" });
    expect(text(box)).toContain("835,03");
    expect(text(box)).toContain("Os clientes pagaram R$ 897,30.");
    expect(text(box)).toContain("de 11 tentativas, 2 a mais que no período anterior");
    // 835,03 ÷ 9 vendas pagas
    expect(text(box)).toContain("92,78");
    const methods = within(box).getAllByRole("listitem").map((li) => text(li));
    expect(methods).toHaveLength(2);
    expect(methods[0]).toContain("Pix100%5 de 5 cobranças pagas");
    expect(methods[1]).toContain("Cartão66,7%4 de 6 cobranças pagas");
    expect(text(box)).toContain("81,8% no geral");
    expect(text(box)).not.toContain("Boleto");
  });

  it("com os valores ocultos não vaza número nenhum", () => {
    render(<SalesOverview stats={STATS} points={[]} bucket="hour" hidden />);
    const box = screen.getByRole("region", { name: "Resumo do período" });
    for (const leak of ["835", "897", "92,78", "81,8", "66,7", "de 11"]) expect(text(box)).not.toContain(leak);
  });

  it("sem cobrança no período diz isso em vez de mostrar barras vazias", () => {
    const empty = { ...STATS, current: { ...STATS.current, total_count: 0, approved_count: 0, revenue: 0, net_revenue: 0, unique_customers: 0, pix_total: 0, pix_approved: 0, card_total: 0, card_approved: 0 } };
    render(<SalesOverview stats={empty} points={[]} bucket="day" hidden={false} />);
    expect(screen.getByText("Nenhuma cobrança foi gerada neste período.")).toBeTruthy();
    expect(screen.getByText("Sem venda paga neste período.")).toBeTruthy();
  });

  it("compara com o período anterior sem inventar porcentagem", () => {
    expect(deltaText(9, 7)).toBe("2 a mais que no período anterior");
    expect(deltaText(3, 7)).toBe("4 a menos que no período anterior");
    expect(deltaText(5, 5)).toBe("igual ao período anterior");
    expect(deltaText(5, 0)).toBe("nenhuma no período anterior");
  });

  it("a série sempre tem todos os intervalos e o mês leva o ano no rótulo", () => {
    const day = new Date(2026, 10, 29);
    const hours = buildSeries([{ bucket: "2026-11-29T05:00:00", revenue: 100, count: 1 }], day, day, "hour");
    expect(hours).toHaveLength(24);
    expect(hours[5].revenue).toBe(100);
    const months = buildSeries([], new Date(2025, 10, 30), new Date(2026, 10, 29), "month");
    expect(months).toHaveLength(13);
    expect(pointLabel(months[0], "month")).toBe("nov 2025");
    expect(pointLabel(months[12], "month")).toBe("nov 2026");
    expect(pointLabel(hours[5], "hour")).toBe("5h");
  });
});

describe("lista de vendas por dia", () => {
  const now = new Date("2026-11-29T15:00:00-03:00");
  it("dá nome ao dia pelo horário de Brasília", () => {
    expect(dayHeading("2026-11-29T09:00:00-03:00", now)).toBe("Hoje");
    expect(dayHeading("2026-11-28T23:59:00-03:00", now)).toBe("Ontem");
    expect(dayHeading("2026-11-26T12:00:00-03:00", now)).toBe("26 de novembro");
    expect(dayHeading("2025-12-31T12:00:00-03:00", now)).toBe("31 de dezembro de 2025");
    // 01:30 UTC do dia 29 ainda é dia 28 em Brasília.
    expect(dayHeading("2026-11-29T01:30:00Z", now)).toBe("Ontem");
    expect(dayHeading("nada", now)).toBe("Sem data");
    expect(timeLabel("2026-11-29T12:05:00Z")).toBe("09:05");
  });

  it("junta as vendas seguidas do mesmo dia sem mudar a ordem", () => {
    const rows = [{ id: "a", at: "2026-11-29T10:00:00-03:00" }, { id: "b", at: "2026-11-29T08:00:00-03:00" }, { id: "c", at: "2026-11-28T08:00:00-03:00" }];
    const groups = groupByDay(rows, (r) => r.at, now);
    expect(groups.map((g) => [g.day, g.items.map((i) => i.id)])).toEqual([["Hoje", ["a", "b"]], ["Ontem", ["c"]]]);
  });
});

describe("links de pagamento", () => {
  const base = { archived_at: null, admin_status: "approved", expires_at: null, max_uses: null, current_uses: 0, clicks: 0, is_active: true } as unknown as PaymentLink;
  const now = new Date("2026-11-29T12:00:00Z").getTime();

  it("a situação segue a mesma prioridade de sempre", () => {
    expect(linkStatus(base, now).label).toBe("Ativo");
    expect(linkStatus({ ...base, is_active: false }, now).label).toBe("Pausado");
    expect(linkStatus({ ...base, max_uses: 2, current_uses: 2 }, now).label).toBe("Esgotado");
    expect(linkStatus({ ...base, expires_at: "2026-11-29T11:00:00Z" }, now).label).toBe("Expirado");
    expect(linkStatus({ ...base, admin_status: "blocked", expires_at: "2026-11-29T11:00:00Z" }, now).label).toBe("Bloqueado");
    expect(linkStatus({ ...base, admin_status: "blocked", archived_at: "2026-11-01T00:00:00Z" }, now).label).toBe("Arquivado");
  });

  it("a conversão não existe sem clique e nunca passa de 100%", () => {
    expect(linkConversion({ clicks: 0, current_uses: 3 })).toBeNull();
    expect(linkConversion({ clicks: 41, current_uses: 6 })).toBeCloseTo(14.63, 2);
    expect(linkConversion({ clicks: 2, current_uses: 5 })).toBe(100);
  });

  it("avisa quando o link está para vencer", () => {
    expect(expiryNote({ expires_at: null }, now)).toBeNull();
    expect(expiryNote({ expires_at: "2026-11-29T20:00:00Z" }, now)).toBe("Expira hoje");
    expect(expiryNote({ expires_at: "2026-11-30T20:00:00Z" }, now)).toBe("Expira amanhã");
    expect(expiryNote({ expires_at: "2026-12-08T15:00:00Z" }, now)).toBe("Expira em 9 dias");
    expect(expiryNote({ expires_at: "2026-11-28T15:00:00Z" }, now)).toBeNull();
  });
});

describe("assinaturas", () => {
  const plan = (o: Partial<Plan>): Plan => ({ id: "p", user_id: "u", product_id: null, name: "Plano", description: null, price: 100, interval: "monthly", interval_count: 1, trial_days: 0, is_active: true, created_at: "", updated_at: "", ...o });

  it("o valor mensal de um plano segue a regra do painel admin", () => {
    expect(planMonthlyValue(plan({ interval: "monthly" }))).toBe(100);
    expect(planMonthlyValue(plan({ interval: "yearly", price: 1200 }))).toBe(100);
    expect(planMonthlyValue(plan({ interval: "weekly", price: 12 }))).toBeCloseTo(52, 6);
    expect(planMonthlyValue(plan({ interval: "daily", price: 2 }))).toBe(60);
    expect(planMonthlyValue(plan({ interval: "monthly", interval_count: 3, price: 300 }))).toBe(100);
    expect(planMonthlyValue(plan({ interval: "outro" }))).toBe(0);
  });

  it("a receita mensal estimada só conta assinatura ativa", () => {
    const plans = [plan({ id: "a", price: 39.9 }), plan({ id: "b", interval: "yearly", price: 1970 })];
    const subs = [
      { status: "active", plan_id: "a" }, { status: "active", plan_id: "a" }, { status: "trialing", plan_id: "a" },
      { status: "past_due", plan_id: "a" }, { status: "canceled", plan_id: "b" }, { status: "active", plan_id: "b" }, { status: "active", plan_id: "sumiu" },
    ];
    expect(estimatedMonthly(subs, plans)).toBe(243.97);
  });
});
