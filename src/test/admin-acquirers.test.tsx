import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from "sonner";
import AcquirersPanel, { acquirerRole, acquirerStatus, conversion } from "@/features/admin-finance/AcquirersPanel";

const overview = { default_id: "aq1", sellers_on_default: 12, acquirers: [
  { id: "aq1", name: "Adquirente Alfa", is_active: true, priority: 1, allow_failover: true, health_status: "online", is_default: true, fee_percent: 1.2, fee_fixed: 0.3, sellers: 1, tx_total: 80, tx_paid: 52, gross: 18400, acquirer_fee: 410.5 },
  { id: "aq2", name: "Adquirente Beta", is_active: true, priority: 2, allow_failover: true, health_status: "degraded", is_default: false, fee_percent: 1.5, fee_fixed: 0.25, sellers: 1, tx_total: 10, tx_paid: 6, gross: 1900, acquirer_fee: 55 },
  { id: "aq3", name: "Adquirente Gama", is_active: false, priority: 3, allow_failover: false, health_status: "offline", is_default: false, fee_percent: 0, fee_fixed: 0, sellers: 0, tx_total: 0, tx_paid: 0, gross: 0, acquirer_fee: 0 },
] };
type Reply = { data: unknown; error: unknown };
let handlers: Record<string, (a: Record<string, unknown>) => Reply> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1]);
const renderPanel = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); render(<QueryClientProvider client={c}><AcquirersPanel /></QueryClientProvider>); };

beforeEach(() => {
  rpc.mockReset(); confirmSpy.mockReset(); vi.mocked(toast.success).mockClear();
  handlers = {
    get_acquirer_overview: () => ({ data: overview, error: null }),
    admin_search_sellers: () => ({ data: [{ user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com" }], error: null }),
    get_seller_acquirer_history: () => ({ data: { current: { id: "aq2", name: "Adquirente Beta" }, history: [], usage: [] }, error: null }),
  };
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { ok: true }, error: null }));
});

describe("regras da tela", () => {
  it("desligada vence a saúde reportada; situação desconhecida não aparece crua", () => {
    expect(acquirerStatus({ is_active: false, health_status: "online" }).label).toBe("Desligada");
    expect(acquirerStatus({ is_active: true, health_status: "degraded" })).toEqual({ label: "Instável", tone: "warn" });
    expect(acquirerStatus({ is_active: true, health_status: "offline" })).toEqual({ label: "Fora do ar", tone: "bad" });
    expect(acquirerStatus({ is_active: true, health_status: "maintenance" }).label).toBe("Em manutenção");
    expect(acquirerStatus({ is_active: true, health_status: "down" }).label).toBe("Situação desconhecida");
    expect(acquirerRole({ is_default: true, is_active: true, allow_failover: true })).toBe("Padrão agora");
    expect(acquirerRole({ is_default: false, is_active: true, allow_failover: true })).toBe("Reserva");
    expect(acquirerRole({ is_default: false, is_active: false, allow_failover: true })).toBeNull();
    expect(conversion(0, 0)).toBe(0);
    expect(conversion(52, 80)).toBe(65);
  });
});

describe("Adquirentes", () => {
  it("mostra a padrão, a reserva, a situação de cada uma e o período da tabela", async () => {
    renderPanel();
    expect((await screen.findAllByText("Instável")).length).toBeGreaterThan(0); // coluna e linha de apoio do celular
    expect(screen.getAllByText("Padrão agora")).toHaveLength(2); // o número do topo e a linha da Alfa
    expect(screen.getByText("Reserva")).toBeInTheDocument();
    expect(screen.getAllByText("Desligada").length).toBeGreaterThan(0);
    expect(screen.getByText("de 3 cadastradas")).toBeInTheDocument();
    expect(screen.getByText("Desempenho dos últimos 30 dias")).toBeInTheDocument();
    expect(screen.getByText("58 aprovadas de 90 em 30 dias")).toBeInTheDocument();
    // a frase sobre a reserva automática saiu: o banco não olha a saúde da adquirente
    expect(screen.queryByText(/fora do ar, a venda vai para a próxima reserva/)).toBeNull();
  });

  it("o filtro de situação mostra só as desligadas", async () => {
    renderPanel();
    await screen.findAllByText("Instável");
    fireEvent.click(screen.getByRole("button", { name: /Desligadas/ }));
    expect(screen.queryByRole("button", { name: "Abrir Adquirente Alfa" })).toBeNull();
    expect(screen.getByText("Adquirente Gama")).toBeInTheDocument();
  });

  it("a linha abre a ficha com taxa, custo e reserva", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Adquirente Beta" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/1,5% mais R\$\s0,25/)).toBeInTheDocument();
    expect(within(sheet).getByText(/^R\$\s55,00$/)).toBeInTheDocument();
    expect(within(sheet).getByText(/ainda não são feitos por esta tela/)).toBeInTheDocument();
  });

  it("sem nenhuma adquirente, diz o que isso significa e não oferece troca", async () => {
    handlers.get_acquirer_overview = () => ({ data: { default_id: null, sellers_on_default: 14, acquirers: [] }, error: null });
    renderPanel();
    expect(await screen.findByText("Nenhuma adquirente cadastrada ainda")).toBeInTheDocument();
    expect(screen.getByText(/checkouts ficam indisponíveis/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Trocar adquirente de um seller" })).toBeNull();
  });

  it("erro de carga não vira tabela vazia: mostra o erro e deixa tentar de novo", async () => {
    handlers.get_acquirer_overview = () => ({ data: null, error: { message: "not authorized" } });
    renderPanel();
    expect(await screen.findByText("Não foi possível carregar as adquirentes.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma adquirente cadastrada ainda")).toBeNull();
    handlers.get_acquirer_overview = () => ({ data: overview, error: null });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Abrir Adquirente Alfa" })).toBeInTheDocument();
  });
});

describe("Trocar adquirente de um seller", () => {
  const openSwap = async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Trocar adquirente de um seller" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.change(within(dlg).getByLabelText("Seller"), { target: { value: "mar" } });
    fireEvent.click(await within(dlg).findByRole("button", { name: /Marina Duarte/ }));
    return dlg;
  };

  it("busca o seller no servidor e lê a adquirente de hoje na hora", async () => {
    const dlg = await openSwap();
    expect(calls("admin_search_sellers").at(-1)).toEqual({ _query: "mar" });
    expect(await within(dlg).findByText("Hoje: Adquirente Beta.")).toBeInTheDocument();
    expect(calls("get_seller_acquirer_history")).toEqual([{ _user_id: "s1" }]);
    expect(within(dlg).queryByRole("radio", { name: /Adquirente Gama/ })).toBeNull(); // desligada não é opção
  });

  it("a mesma adquirente é barrada antes da senha", async () => {
    const dlg = await openSwap();
    await within(dlg).findByText("Hoje: Adquirente Beta.");
    fireEvent.click(within(dlg).getByRole("radio", { name: /Adquirente Beta/ }));
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Muitas recusas no Pix" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar troca" }));
    expect(await within(dlg).findByText("Esse seller já usa essa adquirente.")).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("sem motivo não envia; com motivo pede a senha e troca para a padrão", async () => {
    const dlg = await openSwap();
    await within(dlg).findByText("Hoje: Adquirente Beta.");
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar troca" }));
    expect(await within(dlg).findByText("Escreva o motivo (mínimo 5 caracteres).")).toBeInTheDocument();
    expect(calls("admin_set_seller_acquirer")).toHaveLength(0);
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Muitas recusas no Pix" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar troca" }));
    await waitFor(() => expect(calls("admin_set_seller_acquirer")).toEqual([{ _seller_id: "s1", _new_acquirer_id: undefined, _reason: "Muitas recusas no Pix" }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("Marina Duarte para a padrão da plataforma"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Adquirente de Marina Duarte trocada para a padrão da plataforma."));
  });

  it("sem adquirente própria, a padrão é a de hoje; resposta sem id reconhece pelo nome", async () => {
    handlers.get_seller_acquirer_history = () => ({ data: { current: { name: "Adquirente Beta" } }, error: null });
    const dlg = await openSwap();
    await within(dlg).findByText("Hoje: Adquirente Beta.");
    expect(within(dlg).getByRole("radio", { name: /Adquirente Beta/ })).toHaveTextContent("É a que ele usa hoje.");
    expect(within(dlg).getByRole("radio", { name: /Padrão da plataforma/ })).not.toHaveTextContent("É a que ele usa hoje.");
  });

  it("erro do servidor fica dentro do diálogo", async () => {
    handlers.admin_set_seller_acquirer = () => ({ data: null, error: { message: "esse seller já usa essa adquirente" } });
    const dlg = await openSwap();
    await within(dlg).findByText("Hoje: Adquirente Beta.");
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Muitas recusas no Pix" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar troca" }));
    expect(await within(dlg).findByText(/já usa essa adquirente/)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
