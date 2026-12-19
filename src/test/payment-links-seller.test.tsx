import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  state: {
    page: null as Row | null, pageError: null as Row | null, profile: { pix_enabled: true, credit_card_enabled: true, boleto_enabled: false } as Row | null, profileError: null as Row | null,
    updateResult: { data: { id: "pl1", slug: "consultoria-premium" } as Row | null, error: null as Row | null },
    insertResult: { data: { id: "novo", slug: "aula-avulsa" } as Row | null, error: null as Row | null },
    deleteResult: { data: null as Row | null, error: null as Row | null },
    holdUpdates: false,
  },
  log: { updates: [] as Row[], inserts: [] as Row[], deletes: 0, rpc: [] as string[], uploads: [] as string[], removed: [] as string[] },
  release: [] as Array<() => void>,
}));

vi.mock("@/integrations/supabase/client", () => {
  const { state, log, release } = h;
  const settle = <T,>(value: T) => (state.holdUpdates ? new Promise<T>((resolve) => { release.push(() => resolve(value)); }) : Promise.resolve(value));
  const tail = <T,>(result: () => T) => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: () => settle(result()) }) }) }) });
  const links = {
    update: (patch: Row) => { log.updates.push(patch); return tail(() => state.updateResult); },
    insert: (row: Row) => { log.inserts.push(row); return { select: () => ({ maybeSingle: async () => state.insertResult }) }; },
    delete: () => { log.deletes += 1; return tail(() => state.deleteResult); },
  };
  const profiles = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.profile, error: state.profileError }) }) }) };
  return {
    supabase: {
      from: (table: string) => (table === "profiles" ? profiles : links),
      rpc: (name: string) => {
        log.rpc.push(name);
        if (name === "get_user_max_ticket") return Promise.resolve({ data: 200, error: null });
        return Promise.resolve({ data: state.page, error: state.pageError });
      },
      storage: { from: () => ({
        upload: async (path: string) => { log.uploads.push(path); return { data: {}, error: null }; },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/payment-link-covers/${path}` } }),
        remove: async (paths: string[]) => { log.removed.push(...paths); return { error: null }; },
      }) },
    },
  };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/components/Seo", () => ({ Seo: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from "sonner";
import LinkPagamento from "@/pages/vendas/LinkPagamento";
import { PaymentLinkList } from "@/features/payment-links/PaymentLinkList";
import type { PaymentLink } from "@/features/payment-links/types";

const { state, log, release } = h;
const link = (over: Row = {}): PaymentLink => ({
  id: "pl1", user_id: "u1", title: "Consultoria premium", description: null, amount: 450, slug: "consultoria-premium", cover_url: null, accept_pix: true, accept_card: true, accept_boleto: false,
  max_uses: null, current_uses: 0, clicks: 12, total_revenue: 0, expires_at: null, pix_expiration_minutes: 30, instructions: null, redirect_url: null, is_active: true, archived_at: null, admin_status: "clear", admin_block_reason: null, ...over,
}) as unknown as PaymentLink;
const pageOf = (items: PaymentLink[]) => ({ items, filtered_total: items.length, total: items.length, revenue: 0, clicks: 12, uses: 0, active: items.length });
const renderPage = () => render(<MemoryRouter><LinkPagamento /></MemoryRouter>);
const openMenu = async (title: string) => {
  const trigger = await screen.findByRole("button", { name: `Mais ações de ${title}` });
  await act(async () => { fireEvent.keyDown(trigger, { key: "Enter" }); });
};
const choose = async (name: RegExp | string) => { await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name })); }); };

beforeEach(() => {
  state.page = pageOf([link()]); state.pageError = null; state.profileError = null; state.holdUpdates = false;
  state.updateResult = { data: { id: "pl1", slug: "consultoria-premium" }, error: null };
  state.insertResult = { data: { id: "novo", slug: "aula-avulsa" }, error: null };
  state.deleteResult = { data: null, error: null };
  log.updates.length = 0; log.inserts.length = 0; log.deletes = 0; log.rpc.length = 0; log.uploads.length = 0; log.removed.length = 0; release.length = 0;
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
});

describe("Links de pagamento (seller): carregar", () => {
  it("avisa de frente que os links ainda não recebem pagamentos", async () => {
    renderPage();
    expect(await screen.findByText("Os links ainda não recebem pagamentos")).toBeTruthy();
    expect(await screen.findByText("Consultoria premium")).toBeTruthy();
  });

  it("falha ao carregar não vira \"crie o primeiro link\": mostra o erro com Tentar de novo", async () => {
    state.page = null; state.pageError = { message: "boom" };
    renderPage();
    expect(await screen.findByText("Não foi possível carregar os seus links")).toBeTruthy();
    expect(screen.queryByText("Cobre sem precisar de loja")).toBeNull();
    state.page = pageOf([link()]); state.pageError = null;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" })); });
    expect(await screen.findByText("Consultoria premium")).toBeTruthy();
  });

  it("sem conseguir ler as formas de pagamento da conta, avisa e deixa tentar de novo", async () => {
    state.profileError = { message: "boom" };
    renderPage();
    expect(await screen.findByText("Não conseguimos conferir as formas de pagamento da sua conta")).toBeTruthy();
  });
});

describe("Links de pagamento (seller): pausar, arquivar, remover, restaurar", () => {
  it("dois toques seguidos no interruptor mandam uma troca só", async () => {
    state.holdUpdates = true;
    renderPage();
    const toggle = await screen.findByRole("switch", { name: "Pausar Consultoria premium" });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await waitFor(() => expect((screen.getByRole("switch", { name: "Pausar Consultoria premium" }) as HTMLButtonElement).disabled).toBe(true));
    expect(log.updates).toEqual([{ is_active: false }]);
    state.holdUpdates = false;
    await act(async () => { release.forEach((go) => go()); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link pausado"));
  });

  it("erro do banco ao pausar chega em português, nunca o texto técnico", async () => {
    state.updateResult = { data: null, error: { message: "protected payment link fields cannot be changed" } };
    renderPage();
    fireEvent.click(await screen.findByRole("switch", { name: "Pausar Consultoria premium" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(vi.mocked(toast.error).mock.calls[0][0]).not.toMatch(/protected/);
  });

  it("remover: quando o banco recusa apagar por causa do histórico, o link é arquivado e a tela diz isso", async () => {
    state.deleteResult = { data: null, error: { code: "23503", message: 'update or delete on table "payment_links" violates foreign key constraint "payment_link_events_payment_link_id_fkey"' } };
    renderPage();
    await openMenu("Consultoria premium");
    await choose("Remover");
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Remover link" })); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("O link tinha histórico, então foi arquivado em vez de apagado."));
    expect(log.deletes).toBe(1);
    expect(log.updates).toHaveLength(1);
    expect(log.updates[0]).toMatchObject({ is_active: false });
    expect(typeof log.updates[0].archived_at).toBe("string");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("remover de verdade apaga também a capa do link", async () => {
    state.page = pageOf([link({ cover_url: "https://x.supabase.co/storage/v1/object/public/payment-link-covers/u1/capa.png" })]);
    state.deleteResult = { data: { id: "pl1" }, error: null };
    renderPage();
    await openMenu("Consultoria premium");
    await choose("Remover");
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Remover link" })); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link removido"));
    expect(log.removed).toEqual(["u1/capa.png"]);
    expect(log.updates).toHaveLength(0);
  });

  it("falha de conexão ao remover não arquiva por conta própria", async () => {
    state.deleteResult = { data: null, error: { message: "TypeError: Failed to fetch" } };
    renderPage();
    await openMenu("Consultoria premium");
    await choose("Remover");
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Remover link" })); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Sem conexão. Confira a internet e tente de novo."));
    expect(log.updates).toHaveLength(0);
  });

  it("link com pagamento só arquiva (não tenta apagar)", async () => {
    state.page = pageOf([link({ current_uses: 3 })]);
    renderPage();
    await openMenu("Consultoria premium");
    await choose("Arquivar");
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Arquivar link" })); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link arquivado"));
    expect(log.deletes).toBe(0);
  });

  it("arquivado pode ser restaurado e volta pausado", async () => {
    state.page = pageOf([link({ archived_at: "2026-12-01T10:00:00Z", is_active: false })]);
    renderPage();
    await openMenu("Consultoria premium");
    expect(screen.queryByRole("menuitem", { name: /Editar/ })).toBeNull();
    await choose(/Restaurar/);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link restaurado. Ele voltou pausado: ligue quando quiser."));
    expect(log.updates).toEqual([{ archived_at: null }]);
  });

  it("Compartilhar abre o endereço para copiar, o QR Code e o WhatsApp", async () => {
    renderPage();
    await openMenu("Consultoria premium");
    await choose(/Compartilhar/);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Compartilhar o link")).toBeTruthy();
    expect(within(dialog).getByText(/\/pl\/consultoria-premium$/)).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "WhatsApp" })).toBeTruthy();
    expect(within(dialog).getByTitle("QR Code do link Consultoria premium")).toBeTruthy();
  });
});

describe("Links de pagamento (seller): salvar", () => {
  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("criar grava só o que o seller pode definir e termina com o link pronto", async () => {
    renderPage();
    await screen.findByText("Consultoria premium");
    fireEvent.click(screen.getAllByRole("button", { name: "Criar link" })[0]);
    const dialog = await screen.findByRole("dialog");
    fill("Título", "Aula avulsa");
    fill("Valor", "9700");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Criar link" })); });
    expect(await screen.findByText("Seu link está pronto")).toBeTruthy();
    expect(log.inserts).toHaveLength(1);
    expect(log.inserts[0]).toMatchObject({ user_id: "u1", title: "Aula avulsa", amount: 97, slug: "aula-avulsa", accept_pix: true, accept_card: false, accept_boleto: false, cover_url: null });
    for (const forbidden of ["clicks", "current_uses", "total_revenue", "admin_status", "is_active"]) expect(Object.keys(log.inserts[0])).not.toContain(forbidden);
    expect(screen.getByText(/\/pl\/aula-avulsa$/)).toBeTruthy();
  });

  it("endereço já usado volta como erro do campo, em português", async () => {
    state.insertResult = { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "payment_links_slug_lower_key"' } };
    renderPage();
    await screen.findByText("Consultoria premium");
    fireEvent.click(screen.getAllByRole("button", { name: "Criar link" })[0]);
    const dialog = await screen.findByRole("dialog");
    fill("Título", "Aula avulsa");
    fill("Valor", "9700");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Criar link" })); });
    expect(await screen.findByText("Esse endereço já está em uso. Escolha outro endereço para o link.")).toBeTruthy();
    expect(screen.queryByText(/duplicate key/)).toBeNull();
    expect(screen.queryByText("Seu link está pronto")).toBeNull();
  });

  it("editar um link que já não existe avisa em vez de dizer \"atualizado\"", async () => {
    state.updateResult = { data: null, error: null };
    renderPage();
    await openMenu("Consultoria premium");
    await choose("Editar");
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Salvar alterações" })); });
    expect(await screen.findByText("Este link não existe mais. Feche e confira a lista.")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalledWith("Link atualizado");
  });

  it("tirar a capa ao editar grava sem capa e apaga o arquivo antigo", async () => {
    state.page = pageOf([link({ cover_url: "https://x.supabase.co/storage/v1/object/public/payment-link-covers/u1/capa.png" })]);
    renderPage();
    await openMenu("Consultoria premium");
    await choose("Editar");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Capa e endereço/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Remover capa" }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Salvar alterações" })); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link atualizado"));
    expect(log.updates[0]).toMatchObject({ cover_url: null, title: "Consultoria premium" });
    expect(log.removed).toEqual(["u1/capa.png"]);
  });
});

describe("PaymentLinkList", () => {
  const noop = () => {};
  const list = (links: PaymentLink[], over: Partial<Parameters<typeof PaymentLinkList>[0]> = {}) =>
    render(<PaymentLinkList links={links} loading={false} hasAny copiedId={null} onCopy={noop} onShare={noop} onRestore={noop} onEdit={noop} onToggle={noop} onRemove={noop} onCreate={noop} onClearFilters={noop} {...over} />);

  it("com uma troca em andamento o interruptor e o menu daquele link esperam", () => {
    list([link(), link({ id: "pl2", title: "Mentoria" })], { pendingId: "pl1" });
    expect((screen.getByRole("switch", { name: "Pausar Consultoria premium" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Mais ações de Consultoria premium" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "Pausar Mentoria" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("link arquivado não oferece copiar nem ligar", () => {
    list([link({ archived_at: "2026-12-01T10:00:00Z", is_active: false })]);
    expect((screen.getByRole("button", { name: "Copiar o link de Consultoria premium" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "Ativar Consultoria premium" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
