import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/** Ranking de sellers e Sellers inativos: a linha abre a ficha COMPLETA (a mesma de Sellers), não mais a versão reduzida. */

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({
  SellerSheet: ({ userId, context }: { userId: string | null; context?: (p: unknown) => React.ReactNode }) =>
    userId ? <div role="region" aria-label="Ficha do seller">ficha de {userId}{context?.({})}</div> : null,
}));

import AdminTopSellersTab from "@/pages/admin/tabs/AdminTopSellersTab";
import AdminInactiveSellersTab from "@/pages/admin/tabs/AdminInactiveSellersTab";

const answer = (v: unknown) => ({ abortSignal: () => Promise.resolve({ data: v, error: null }) });
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const args = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1] as Record<string, unknown>);

const iso = "2026-12-01T12:00:00+00:00";
const inactive = (over: Record<string, unknown> = {}) => ({ user_id: "00000000-0000-4000-8000-0000000000b1", full_name: "Paulo Ribeiro", email: "paulo@x.com", created_at: iso, last_login_at: iso, last_attempt_at: null, last_paid_created_at: null, last_activity: iso, days_since: 1, attempts: 0, sales: 0, volume: 0, fees: 0, admin_notes: null, account_status: "blocked", ...over });
const ranked = { user_id: "00000000-0000-4000-8000-0000000000a1", name: "Marina Duarte", email: "marina@x.com", account_status: "approved", active: true, created_at: iso, attempts: 60, sales: 42, volume: 8120, fees: 568.4, acquirer: 0, clients: 38, failed: 12, refunds: 1, refund_amount: 97, chargebacks: 1, chargeback_amount: 197, med: 1, med_amount: 197, risk_events: 3 };
const zero = { registered_sellers: 14, active_sellers: 11, selling_sellers: 2, selling_today: 2, clients: 0, repeat_clients: 0, unidentified_sales: 0, new_registrations: 0, refunds: 0, refund_amount: 0, chargebacks: 0, chargeback_amount: 0, med: 0, med_amount: 0, pending_transactions: 0, failed_transactions: 0 };

beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation((name: string) => {
    if (name === "get_admin_inactive_sellers_page") return answer({ as_of: iso, page: 0, page_size: 25, totals: { count: 1, over30: 0, volume: 0, fees: 0, status_counts: { all: 4, approved: 2, pending: 1, rejected: 0, blocked: 1 } }, sellers: [inactive()] });
    if (name === "get_admin_analytics_summary") return answer({ summary: zero, operations: { pending_refunds: 0, refunds_reserved: 0, pending_withdrawals: 0, withdrawal_amount: 0, open_med: 0, kyc_pending: 0, frozen_sellers: 0 }, daily: [], checked_at: iso });
    if (name === "get_admin_analytics_sellers_page") return answer({ sellers: [ranked], seller_count: 1, page: 0, page_size: 25, checked_at: iso });
    if (name === "get_admin_overview_metrics") return answer({ summary: { gross: 18420.5, fees: 1289.4, acquirer: 0, profit: 1289.4, sales: 52, attempts: 80 }, daily: [], hourly: [], methods: [], risk: { chargebacks: 0, chargeback_amount: 0, med_count: 0, med_amount: 0, med_open: 0 }, new_users: 0, kyc_pending: 0, from: "2026-12-01", to: "2026-12-01", timezone: "America/Sao_Paulo" });
    return answer(null);
  });
});

describe("Sellers inativos", () => {
  it("mostra a situação da conta, diz '1 dia' e a linha abre a ficha completa com a inatividade", async () => {
    wrap(<AdminInactiveSellersTab />);
    expect((await screen.findAllByText("Bloqueada")).length).toBeGreaterThan(0);
    expect(screen.getByText("1 dia")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir ficha de Paulo Ribeiro" }));
    const sheet = screen.getByRole("region", { name: "Ficha do seller" });
    expect(sheet).toHaveTextContent("ficha de 00000000-0000-4000-8000-0000000000b1");
    expect(sheet).toHaveTextContent("Inatividade: 1 dia sem atividade");
  });

  it("os dias e a busca aplicam sozinhos", async () => {
    wrap(<AdminInactiveSellersTab />);
    await screen.findByText("Paulo Ribeiro");
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar seller inativo" }), { target: { value: "paulo" } });
    await waitFor(() => expect(args("get_admin_inactive_sellers_page").at(-1)).toMatchObject({ _search: "paulo", _days: 7, _page: 0 }), { timeout: 2000 });
  });

  it("filtra pela situação da conta no servidor, com as contagens de cada situação nas abas", async () => {
    wrap(<AdminInactiveSellersTab />);
    await screen.findByText("Paulo Ribeiro");
    expect(args("get_admin_inactive_sellers_page")[0]).toEqual({ _days: 7, _page: 0, _search: "", _sort: "days", _status: "all" });
    expect(screen.getByRole("tab", { name: "Todas 4" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Aprovadas 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Bloqueadas 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Bloqueadas 1" }));
    await waitFor(() => expect(args("get_admin_inactive_sellers_page").at(-1)).toEqual({ _days: 7, _page: 0, _search: "", _sort: "days", _status: "blocked" }));
  });
});

describe("Ranking de sellers", () => {
  it("mostra posição, números da operação e abre a ficha completa", async () => {
    wrap(<AdminTopSellersTab dateRange={{ from: new Date("2026-12-01T00:00:00"), to: new Date("2026-12-01T23:59:59") }} />);
    expect(await screen.findByText("1º")).toBeInTheDocument();
    expect(await screen.findByText("R$ 18.420,50")).toBeInTheDocument();
    expect(screen.getByText("3 ocorrências")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir ficha de Marina Duarte" }));
    expect(screen.getByRole("region", { name: "Ficha do seller" })).toHaveTextContent("00000000-0000-4000-8000-0000000000a1");
  });

  it("lê o resumo e a página em chamadas separadas e não chama mais a função antiga; buscar só refaz a página", async () => {
    wrap(<AdminTopSellersTab dateRange={{ from: new Date("2026-12-01T00:00:00"), to: new Date("2026-12-01T23:59:59") }} />);
    expect(await screen.findByText("De 14 contas")).toBeInTheDocument();
    expect(args("get_admin_analytics_summary")).toEqual([{ _from: "2026-12-01", _to: "2026-12-01" }]);
    expect(args("get_admin_analytics_sellers_page")[0]).toEqual({ _from: "2026-12-01", _to: "2026-12-01", _page: 0, _search: "", _selling_only: true, _sort: "volume" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar seller no ranking" }), { target: { value: "marina" } });
    await waitFor(() => expect(args("get_admin_analytics_sellers_page").at(-1)).toMatchObject({ _search: "marina", _page: 0 }), { timeout: 2000 });
    expect(args("get_admin_analytics_summary")).toHaveLength(1);
    expect(args("get_admin_analytics_detail")).toHaveLength(0);
  });
});
