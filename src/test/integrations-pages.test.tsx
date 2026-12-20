import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  conns: { data: [] as Row[], isLoading: false },
  deliveries: [] as Row[],
  apiKeys: [] as Row[],
  invoke: null as null | ((name: string, body: Row) => { data: unknown; error: unknown }),
  updates: [] as Array<{ table: string; patch: Row }>,
  auth: { user: { id: "u1" } },
  rpcs: [] as string[],
  hooks: [] as Row[],
  pulses: {} as Record<string, Row[]>,
  log: [] as Row[],
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string) => {
    const result = () => ({ data: table === "app_deliveries" ? h.deliveries : table === "api_keys" ? h.apiKeys : [], error: null });
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order", "limit"]) q[k] = () => q;
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok);
    q.update = (patch: Row) => { h.updates.push({ table, patch }); const u: Record<string, unknown> = {}; u.eq = () => u; u.then = (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok); return u; };
    return q;
  };
  return { supabase: { from: chain, rpc: async (name: string) => { h.rpcs.push(name); return { data: name === "resend_failed_webhook_deliveries" ? 2 : null, error: null }; }, functions: { invoke: async (name: string, o: { body: Row }) => h.invoke!(name, o.body) } } };
});
// a conta precisa ser o mesmo objeto a cada render, como no useAuth de verdade (senão a leitura das entregas se repete sem fim)
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => h.auth }));
vi.mock("@/hooks/useQueryData", () => ({
  useAppIntegrations: () => ({ data: h.conns.data, isLoading: h.conns.isLoading, isError: false, refetch: async () => ({}) }),
  useProducts: () => ({ data: [{ id: "p1", name: "Método Escala", price: 297, status: "active", image_url: null }] }),
  useInvalidateAll: () => () => {},
  useWebhooks: () => ({ data: h.hooks, isLoading: false, isError: false, refetch: async () => ({}) }),
}));
vi.mock("@/components/integrations/useWebhookFeed", () => ({
  LOG_PAGE: 50,
  usePulses: () => ({ data: h.pulses }),
  useDeliveryLog: () => ({ data: h.log, isLoading: false, isError: false, refetch: async () => ({}) }),
  useDeliveryDetail: () => ({ data: { payload: { event: "payment.approved" }, response_body: "erro" }, isError: false }),
}));
vi.mock("@/components/Seo", () => ({ Seo: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import Apps from "@/pages/vendas/Apps";
import ApiKeys from "@/pages/vendas/ApiKeys";
import Webhooks from "@/pages/vendas/Webhooks";

const wrap = (ui: ReactNode, entry = "/integracoes") => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[entry]}>{ui}</MemoryRouter></QueryClientProvider>);
const conn = (over: Row): Row => ({ user_id: "u1", product_id: null, api_key_masked: "ab••••12", has_api_key: true, api_url: null, webhook_url: null, events: ["Purchase"], is_active: true, config: {}, created_at: "2026-11-01T10:00:00Z", ...over });
const delivery = (id: string, integration: string): Row => ({ id, integration_id: integration, transaction_id: null, event: "Purchase", attempt: 1, status: "delivered", response_status: 200, error: null, next_retry_at: null, delivered_at: "2026-12-18T10:00:00Z", created_at: "2026-12-18T10:00:00Z" });

beforeEach(() => {
  h.conns = { data: [conn({ id: "a1", app_name: "utmify" }), conn({ id: "a2", app_name: "zapi", product_id: "p1" })], isLoading: false };
  h.deliveries = [delivery("d1", "a1"), delivery("d2", "a2"), delivery("d3", "a2")];
  h.updates = []; h.rpcs = [];
  const failed = (id: string): Row => ({ id, webhook_config_id: "w1", transaction_id: null, event: "payment.approved", attempt: 5, status: "exhausted", response_status: 500, error: null, next_retry_at: null, delivered_at: null, created_at: "2026-12-18T10:00:00Z" });
  h.hooks = [{ id: "w1", url: "https://api.loja.com/hooks", events: [], is_active: true, created_at: "2026-10-01T10:00:00Z", updated_at: null, secret_masked: "whsec_ab12" }];
  h.pulses = { w1: [failed("f1"), failed("f2")] };
  h.log = [failed("f1"), failed("f2")];
});

describe("Apps", () => {
  it("sem ?view= espera as conexões carregarem antes de escolher a visão (o catálogo não pisca)", () => {
    h.conns = { data: [], isLoading: true };
    wrap(<Apps />);
    expect(screen.queryByRole("list", { name: "Apps disponíveis" })).toBeNull();
    expect(screen.queryByRole("radio", { name: /Catálogo/ })).toBeNull();
  });

  it("\"Ver atividade\" de uma conexão abre a atividade já filtrada por ela", async () => {
    wrap(<Apps />);
    const trigger = await screen.findByRole("button", { name: "Ações da conexão Z-API" });
    await act(async () => { fireEvent.keyDown(trigger, { key: "Enter" }); });
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: /Ver atividade/ })); });
    const table = await screen.findByRole("table", { name: "Histórico de entregas" });
    await waitFor(() => expect(within(table).getAllByRole("button", { name: /Ver detalhes/ })).toHaveLength(2));
    expect(within(table).queryByText(/UTMify/)).toBeNull();
  });

  it("enquanto a atividade carrega, a conexão não afirma \"Nada enviado ainda\"", () => {
    h.deliveries = [];
    wrap(<Apps />);
    expect(screen.queryByText("Nada enviado ainda")).toBeNull();
  });

  it("pausar uma conexão pede confirmação antes de gravar", async () => {
    wrap(<Apps />);
    const trigger = await screen.findByRole("button", { name: "Ações da conexão UTMify" });
    await act(async () => { fireEvent.keyDown(trigger, { key: "Enter" }); });
    const item = await screen.findByRole("menuitem", { name: /Pausar conexão/ });
    await act(async () => { fireEvent.click(item); });
    expect(await screen.findByText(/não ficam guardadas para depois/)).toBeInTheDocument();
    expect(h.updates).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Pausar conexão" })); });
    await waitFor(() => expect(h.updates).toEqual([{ table: "app_integrations", patch: { is_active: false } }]));
  }, 15000);

  it("apps que ainda não recebem vendas saem da grade e não dizem \"Em breve\"", async () => {
    wrap(<Apps />, "/integracoes?view=catalog");
    const grid = await screen.findByRole("list", { name: "Apps disponíveis" });
    expect(within(grid).queryByText("ActiveCampaign")).toBeNull();
    expect(screen.getByRole("list", { name: "Apps ainda não disponíveis" }).textContent).toContain("ActiveCampaign");
    expect(screen.queryByText("Em breve")).toBeNull();
  });
});

describe("Credenciais de API", () => {
  it("resposta de criação sem a secreta mostra o erro em vez de um segredo vazio", async () => {
    h.apiKeys = [];
    h.invoke = (_name, body) => (body.action === "create" ? { data: { success: true, data: { id: "k9", name: body.name, public_key: "pk_live_x" } }, error: null } : { data: { success: true }, error: null });
    wrap(<ApiKeys />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar a primeira chave" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar chave" })); });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/parte secreta não chegou/));
    expect(screen.queryByText("Copie sua chave secreta")).toBeNull();
  });

  it("com a secreta, o popup vira a tela do segredo", async () => {
    h.apiKeys = [];
    h.invoke = (_name, body) => ({ data: { success: true, data: { id: "k9", name: body.name, public_key: "pk_live_x", secret_key: "sk_live_inteira" } }, error: null });
    wrap(<ApiKeys />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar a primeira chave" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar chave" })); });
    expect(await screen.findByText("Copie sua chave secreta")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Chave secreta" }).textContent).toContain("sk_live_inteira");
  });
});

describe("Webhooks", () => {
  it("pausar o endpoint pede confirmação e explica que os eventos do período não voltam", async () => {
    wrap(<Webhooks />);
    fireEvent.click(await screen.findByRole("switch", { name: "Pausar o endpoint" }));
    expect(await screen.findByText(/não ficam guardados para depois/)).toBeInTheDocument();
    expect(h.updates).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Pausar endpoint" })); });
    await waitFor(() => expect(h.updates).toEqual([{ table: "webhook_configs", patch: { is_active: false } }]));
  });

  it("reenviar todas pede confirmação antes de disparar as chamadas", async () => {
    wrap(<Webhooks />);
    fireEvent.click(await screen.findByRole("button", { name: "Reenviar todas" }));
    expect(await screen.findByText("Reenviar as entregas que falharam?")).toBeInTheDocument();
    expect(h.rpcs).not.toContain("resend_failed_webhook_deliveries");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reenviar" })); });
    await waitFor(() => expect(h.rpcs).toContain("resend_failed_webhook_deliveries"));
  });

  it("uma entrega abre num popup com a resposta e o Reenviar", async () => {
    wrap(<Webhooks />);
    fireEvent.click((await screen.findAllByRole("button", { name: /Ver a entrega/ }))[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("500")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reenviar" })).toBeEnabled();
  });
});
