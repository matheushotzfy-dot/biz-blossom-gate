import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));

import { SellersDirectory } from "@/features/admin-finance/SellersDirectory";

const row = (over: Record<string, unknown> = {}) => ({
  user_id: "00000000-0000-4000-8000-0000000000a1", full_name: "Marina Duarte", email: "marina@exemplo.com", account_status: "approved",
  seller_type: "white", balance_frozen: false, created_at: "2026-09-01T10:00:00Z", attempts: 60, sales: 1, volume: 120,
  med: 0, med_amount: 0, chargebacks: 0, chargeback_amount: 0, refunds: 0, refund_amount: 0, ...over,
});
const page = (rows: unknown[], total = rows.length) => ({ rows, total, page: 0, page_size: 25, checked_at: "2026-11-25T10:00:00Z", summary: { registered: 3, selling: 1, kyc: 2, volume: 120, med: 1, chargebacks: 0 } });
const answer = (v: unknown) => ({ abortSignal: () => Promise.resolve({ data: v, error: null }) });
const args = () => rpc.mock.calls.map((c) => c[1] as Record<string, unknown>);

const renderDir = (onOpen = vi.fn()) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><SellersDirectory range={{ from: new Date("2026-11-25T00:00:00"), to: new Date("2026-11-25T23:59:59") }} onOpen={onOpen} enabled /></QueryClientProvider>);
  return onOpen;
};

beforeEach(() => { rpc.mockReset(); rpc.mockImplementation(() => answer(page([row()]))); });

describe("Sellers (lista)", () => {
  it("clicar na linha (ou no nome) abre a ficha uma única vez", async () => {
    const onOpen = renderDir();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir ficha de Marina Duarte" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith("00000000-0000-4000-8000-0000000000a1");
    onOpen.mockClear();
    fireEvent.click(screen.getByText("R$ 120,00"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("os números filtram a lista; o volume aprovado não é botão", async () => {
    renderDir();
    await screen.findByText("Marina Duarte");
    expect(screen.queryByRole("button", { name: /^Volume aprovado/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Cadastros pendentes/ }));
    await waitFor(() => expect(args().at(-1)).toMatchObject({ _state: "kyc", _page: 0 }));
    fireEvent.click(screen.getByRole("button", { name: /MED Pix e chargebacks/ }));
    await waitFor(() => expect(args().at(-1)).toMatchObject({ _risk: "any" }));
  });

  it("a busca aplica sozinha, sem Enter", async () => {
    renderDir();
    await screen.findByText("Marina Duarte");
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar seller" }), { target: { value: "caio" } });
    await waitFor(() => expect(args().at(-1)).toMatchObject({ _search: "caio" }), { timeout: 2000 });
  });

  it("trocar de página mantém a lista na tela até a nova chegar", async () => {
    rpc.mockImplementation((_n: string, a: { _page: number }) => (a._page === 0 ? answer(page([row()], 30)) : { abortSignal: () => new Promise(() => {}) }));
    renderDir();
    await screen.findByText("Marina Duarte");
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(args().at(-1)).toMatchObject({ _page: 1 }));
    expect(screen.getByText("Marina Duarte")).toBeInTheDocument();
    expect(screen.queryByText(/Carregando sellers/)).toBeNull();
  });

  it("falha ao carregar não vira lista vazia", async () => {
    rpc.mockImplementation(() => ({ abortSignal: () => Promise.resolve({ data: null, error: { message: "boom" } }) }));
    renderDir();
    expect(await screen.findByText("Não foi possível carregar os sellers.", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText("Nenhum seller aqui")).toBeNull();
  });
});
