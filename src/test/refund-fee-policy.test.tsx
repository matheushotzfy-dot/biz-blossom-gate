import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { RefundFeePanel, normalizeRefundFeePolicy, refundExample } from "@/features/admin-settings/RefundFeePanel";

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe("taxa da plataforma no reembolso", () => {
  beforeEach(() => rpc.mockReset());

  it("sem resposta clara vale o padrão do banco (a taxa volta)", () => {
    expect(normalizeRefundFeePolicy(null).returnFee).toBe(true);
    expect(normalizeRefundFeePolicy({ return_fee: false, updated_by: "Ana" })).toEqual({ returnFee: false, updatedAt: null, updatedBy: "Ana" });
  });

  it("a conta de exemplo bate com o que o banco debita", () => {
    expect(refundExample(true)).toEqual({ amount: 100, fee: 6, sellerDebit: 94, platformKeeps: 0 });
    expect(refundExample(false)).toEqual({ amount: 100, fee: 6, sellerDebit: 100, platformKeeps: 6 });
  });

  it("mostra a regra atual e quem paga o quê", async () => {
    rpc.mockResolvedValue({ data: { return_fee: false, updated_at: null, updated_by: null }, error: null });
    wrap(<RefundFeePanel />);
    const sw = await screen.findByRole("switch", { name: "Devolver a nossa taxa quando a venda é reembolsada" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/a plataforma fica com a taxa/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("get_refund_fee_policy", {});
  });

  it("falha ao carregar vira aviso com nova tentativa, nunca uma regra inventada", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "not authorized" } });
    wrap(<RefundFeePanel />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar a regra de reembolso."));
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("a migration decide a taxa antes do extrato e a troca exige admin, senha recente e motivo", () => {
    const sql = readFileSync("supabase/migrations/20261209140000_taxa_no_reembolso.sql", "utf8");
    expect(sql).toMatch(/CREATE TRIGGER trg_05_mark_fee_refunded BEFORE UPDATE ON public\.transactions/);
    expect(sql).toMatch(/COALESCE\(NEW\.fee_refunded_amount,0\)-COALESCE\(OLD\.fee_refunded_amount,0\)/);
    const setter = sql.slice(sql.indexOf("FUNCTION app_private.admin_set_refund_fee_policy"), sql.indexOf("CREATE OR REPLACE FUNCTION public.get_refund_fee_policy"));
    expect(setter).toMatch(/assert_admin\(\)/);
    expect(setter).toMatch(/assert_recent_auth\(\)/);
    expect(setter).toMatch(/length\(_r\) < 5/);
    expect(setter).toMatch(/admin_audit/);
    expect(sql).toMatch(/FROM PUBLIC, anon;/);
  });
});
