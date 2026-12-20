import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const state = { events: { data: [] } as Res, options: { data: [] } as Res };
function plain(result: () => Res) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "in", "eq"]) b[m] = () => b;
  b.then = (res: (v: Res) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return b;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: (t: string) => plain(() => (t === "payment_link_events" ? state.events : t === "payment_link_options" ? state.options : { data: [] })),
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const logAdminAction = vi.fn(async () => undefined);
vi.mock("@/lib/auditLog", () => ({ logAdminAction: (...a: unknown[]) => (logAdminAction as (...x: unknown[]) => unknown)(...a) }));
const askConfirm = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({ useConfirm: () => ({ ask: askConfirm, dialog: null }), useReason: () => ({ ask: vi.fn(), dialog: null }) }));
const passwordSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { passwordSpy(d); void a(); }, dialog: null }),
}));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog" aria-label="Ficha do seller">seller {userId}</div> : null) }));

import { toast } from "sonner";
import AdminPaymentLinksTab from "@/pages/admin/tabs/AdminPaymentLinksTab";
import {
  billingLabel, blockedByAccount, clickKey, dedupeEvents, linkError, linkSituation, methodsLabel, moderationActions, openLinkWithoutCounting, parseLinksPage,
  pricingLabel, publicLinkUrl, staffLinkUrl, type LinkEvent,
} from "@/features/admin-payment-links/linksModel";
import { isStaffPreview } from "@/features/public-checkout/staffPreview";

const NOW = Date.parse("2026-11-25T12:00:00Z");
const link = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "s1", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com", title: `Link ${id}`, slug: `link-${id}`, amount: 100, is_active: true, archived_at: null,
  admin_status: "clear", admin_block_reason: null, admin_blocked_at: null, expires_at: null, max_uses: null, current_uses: 1, clicks: 5, pricing_type: "fixed", billing_type: "single",
  accept_pix: true, accept_card: true, accept_boleto: false, description: "Mentoria de 1 hora", instructions: null, redirect_url: null, cover_url: null,
  net_revenue: 93, pending_count: 0, last_payment_at: null, created_at: "2026-11-20T12:00:00Z", updated_at: "2026-11-20T12:00:00Z", ...over,
});
const summary = { total: 40, active: 30, paused: 4, blocked: 3, review: 2, archived: 2, net_revenue: 1234.5 };
const pageOf = (items: unknown[], total = items.length) => ({ items, total, summary });
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name);
const lastList = () => calls("get_admin_payment_links_page").at(-1)?.[1] as Record<string, unknown>;

describe("linksModel", () => {
  it("situação: bloqueio vence tudo, depois arquivado, pausado, vencido, esgotado", () => {
    const base = link("a") as never;
    expect(linkSituation({ ...(base as object), admin_status: "blocked", archived_at: "x", is_active: false } as never, NOW).key).toBe("blocked");
    expect(linkSituation({ ...(base as object), archived_at: "2026-01-01" } as never, NOW).key).toBe("archived");
    expect(linkSituation({ ...(base as object), is_active: false } as never, NOW).key).toBe("paused");
    expect(linkSituation({ ...(base as object), expires_at: "2026-11-25T11:00:00Z" } as never, NOW).key).toBe("expired");
    expect(linkSituation({ ...(base as object), max_uses: 3, current_uses: 3 } as never, NOW).key).toBe("exhausted");
    expect(linkSituation({ ...(base as object), admin_status: "review" } as never, NOW).key).toBe("active");
  });
  it("ações dependem da moderação; arquivado não recebe revisão nem bloqueio novo", () => {
    expect(moderationActions({ admin_status: "clear", archived_at: null })).toEqual(["review", "block"]);
    expect(moderationActions({ admin_status: "review", archived_at: null })).toEqual(["clear", "block"]);
    expect(moderationActions({ admin_status: "blocked", archived_at: null })).toEqual(["unblock"]);
    expect(moderationActions({ admin_status: "clear", archived_at: "2026-11-01" })).toEqual([]);
    expect(moderationActions({ admin_status: "blocked", archived_at: "2026-11-01" })).toEqual(["unblock"]);
  });
  it("evento duplicado da regra do banco some quando existe o específico", () => {
    const ev = (id: string, event_type: string, created_at: string): LinkEvent => ({ id, event_type, actor_type: "admin", created_at, metadata: null });
    const out = dedupeEvents([ev("1", "admin_status_changed", "t1"), ev("2", "admin_status_blocked", "t1"), ev("3", "admin_status_changed", "t2")]);
    expect(out.map((e) => e.id)).toEqual(["2", "3"]);
  });
  it("página inesperada vira erro e números inválidos viram zero", () => {
    expect(() => parseLinksPage({})).toThrow();
    const p = parseLinksPage({ items: [link("a", { net_revenue: "x", pending_count: null })], total: "7", summary: { total: "oi" } });
    expect(p.items[0].net_revenue).toBe(0); expect(p.total).toBe(7); expect(p.summary.total).toBe(0);
  });
  it("endereço público é o da página do link (/pl/)", () => expect(publicLinkUrl("meu-link", "https://x.com")).toBe("https://x.com/pl/meu-link"));
  it("preço trata os três tipos (fixo, livre e opções)", () => {
    expect(pricingLabel({ pricing_type: "fixed", amount: 97, min_amount: null, max_amount: null, suggested_amount: null }).replace(/\s/g, " ")).toBe("R$ 97,00");
    expect(pricingLabel({ pricing_type: "customer_choice", amount: 0, min_amount: 10, max_amount: null, suggested_amount: null }).replace(/\s/g, " ")).toBe("Quem paga escolhe (mínimo de R$ 10,00)");
    expect(pricingLabel({ pricing_type: "fixed_options", amount: 0, min_amount: null, max_amount: null, suggested_amount: null })).toBe("Quem paga escolhe uma das opções");
  });
  it("formas de pagamento e cobrança em frase normal", () => {
    expect(methodsLabel({ accept_pix: true, accept_card: true, accept_boleto: true })).toBe("Pix, cartão e boleto");
    expect(methodsLabel({ accept_pix: false, accept_card: true, accept_boleto: false })).toBe("Cartão");
    expect(billingLabel({ billing_type: "single", recurrence_interval: null, recurrence_interval_count: 1, recurrence_cycles: null, trial_days: 0 })).toBe("Pagamento único");
    expect(billingLabel({ billing_type: "recurring_card", recurrence_interval: "monthly", recurrence_interval_count: 1, recurrence_cycles: 12, trial_days: 7 })).toBe("Recorrente no cartão, a cada mês, 12 cobranças, 7 dias grátis");
  });
  it("reconhece o bloqueio que veio do bloqueio da conta", () => {
    expect(blockedByAccount({ admin_status: "blocked", admin_block_reason: "Conta bloqueada pela equipe." })).toBe(true);
    expect(blockedByAccount({ admin_status: "blocked", admin_block_reason: "golpe" })).toBe(false);
  });
  it("erros do servidor antigo (em inglês) viram português", () => {
    expect(linkError({ message: "forbidden" })).toBe("Você não tem permissão para moderar links.");
    expect(linkError({ message: "reason required to block" })).toContain("mínimo 5");
    expect(linkError({ message: "explique o motivo do bloqueio (mínimo 5 caracteres)" })).toBe("Explique o motivo do bloqueio (mínimo 5 caracteres).");
  });
  it("o endereço do admin leva a marca da equipe; o copiado fica limpo", () => {
    expect(staffLinkUrl("meu-link", "https://x.com")).toBe("https://x.com/pl/meu-link?equipe=1");
    expect(isStaffPreview(new URL(staffLinkUrl("meu-link", "https://x.com")).search)).toBe(true);
    expect(publicLinkUrl("meu-link", "https://x.com")).not.toContain("equipe");
  });
  it("abrir a página marca a visita como contada e corta o opener", () => {
    const fake = { opener: {} as unknown };
    const open = vi.spyOn(window, "open").mockReturnValue(fake as Window);
    expect(openLinkWithoutCounting("meu-link")).toBe(true);
    expect(window.sessionStorage.getItem(clickKey("meu-link"))).toBe("1");
    expect(open.mock.calls[0][0]).toBe(`${window.location.origin}/pl/meu-link?equipe=1`);
    expect(open.mock.calls[0][1]).toBe("_blank");
    expect(open.mock.calls[0][2]).toBeUndefined();
    expect(fake.opener).toBeNull();
    open.mockRestore();
  });
});

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AdminPaymentLinksTab /></QueryClientProvider>);
}
const openRow = async (title: string) => {
  fireEvent.click(await screen.findByRole("button", { name: `Abrir link ${title}` }));
  return screen.findByRole("dialog", { name: title });
};

beforeEach(() => {
  rpc.mockReset(); askConfirm.mockReset(); passwordSpy.mockReset(); logAdminAction.mockClear();
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  state.events = { data: [] }; state.options = { data: [] };
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "get_admin_payment_links_page") return { data: pageOf([link("a"), link("b", { admin_status: "review" }), link("c", { admin_status: "blocked", admin_block_reason: "golpe" })], 40), error: null };
    if (name === "admin_set_payment_link_status") return { data: { id: args._payment_link_id, admin_status: args._status, updated_at: "2026-11-25T12:00:00Z" }, error: null };
    return { data: {}, error: null };
  });
});

describe("AdminPaymentLinksTab", () => {
  it("números e contagens das abas vêm do resumo do banco", async () => {
    renderTab();
    await screen.findByRole("table");
    expect(screen.getByRole("tab", { name: "Abertos 30" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Em revisão 2" })).toBeTruthy();
    expect(screen.getByText(/1\.234,50/)).toBeTruthy();
    expect(screen.getByText("2 em revisão")).toBeTruthy();
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(4);
  });

  it("aba e busca pedem ao banco e voltam para a página 1", async () => {
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("tab", { name: "Bloqueados 3" }));
    await waitFor(() => expect(lastList()._status).toBe("blocked"));
    fireEvent.change(screen.getByLabelText("Buscar link"), { target: { value: "  mentoria " } });
    await waitFor(() => expect(lastList()._search).toBe("mentoria"));
    expect(lastList()._page).toBe(1);
  });

  it("número clicável filtra a lista", async () => {
    renderTab();
    await screen.findByRole("table");
    fireEvent.click(screen.getByTitle("Ver os links em revisão"));
    await waitFor(() => expect(lastList()._status).toBe("review"));
  });

  it("ficha mostra o que o link vende e não tem botão por linha repetido", async () => {
    renderTab();
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /Histórico/ })).toBeNull();
    const dlg = await openRow("Link a");
    expect(within(dlg).getByText("Mentoria de 1 hora")).toBeTruthy();
    expect(within(dlg).getByText("Pix e cartão")).toBeTruthy();
    expect(within(dlg).getByText("Pagamento único")).toBeTruthy();
  });

  it("\"Abrir a página do link\" da ficha abre como visita da equipe", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({ opener: {} } as unknown as Window);
    renderTab();
    await screen.findByRole("table");
    const dlg = await openRow("Link a");
    const trigger = within(dlg).getByRole("button", { name: "Mais ações do link" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Abrir a página do link" }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(String(open.mock.calls[0][0])).toMatch(/\/pl\/link-a\?equipe=1$/);
    open.mockRestore();
  });

  it("bloquear pede motivo e senha, manda o motivo e não grava auditoria pelo navegador", async () => {
    renderTab();
    await screen.findByRole("table");
    const sheet = await openRow("Link a");
    fireEvent.click(within(sheet).getByRole("button", { name: "Bloquear link" }));
    const dlg = await screen.findByRole("dialog", { name: /Bloquear este link/ });
    fireEvent.click(within(dlg).getByRole("button", { name: "Bloquear link" }));
    expect(await within(dlg).findByRole("alert")).toBeTruthy();
    expect(passwordSpy).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "Promete resultado garantido" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Bloquear link" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_payment_link_status", { _payment_link_id: "a", _status: "blocked", _reason: "Promete resultado garantido" }));
    expect(passwordSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link bloqueado."));
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("desbloquear pede a senha (sem motivo) e manda limpar", async () => {
    renderTab();
    await screen.findByRole("table");
    const sheet = await openRow("Link c");
    expect(within(sheet).getByText("golpe")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Desbloquear link" }));
    const dlg = await screen.findByRole("dialog", { name: /Desbloquear este link/ });
    expect(within(dlg).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(dlg).getByRole("button", { name: "Desbloquear link" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_payment_link_status", { _payment_link_id: "c", _status: "clear", _reason: null }));
    expect(passwordSpy).toHaveBeenCalledTimes(1);
  });

  it("link bloqueado junto com a conta avisa na ficha e no desbloqueio", async () => {
    rpc.mockImplementation(async (name: string) => (name === "get_admin_payment_links_page"
      ? { data: pageOf([link("d", { admin_status: "blocked", admin_block_reason: "Conta bloqueada pela equipe." })]), error: null } : { data: {}, error: null }));
    renderTab();
    const sheet = await openRow("Link d");
    expect(within(sheet).getByText(/a conta do seller foi bloqueada/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Desbloquear link" }));
    const dlg = await screen.findByRole("dialog", { name: /Desbloquear este link/ });
    expect(within(dlg).getByText(/desbloqueie a conta na ficha do seller/)).toBeTruthy();
  });

  it("marcar para revisão confirma (avisa que o vendedor vê) e não pede senha", async () => {
    askConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderTab();
    await screen.findByRole("table");
    const sheet = await openRow("Link a");
    const btn = within(sheet).getByRole("button", { name: "Marcar para revisão" });
    fireEvent.click(btn);
    await waitFor(() => expect(askConfirm).toHaveBeenCalledTimes(1));
    expect(String(askConfirm.mock.calls[0][0].description)).toContain("O vendedor passa a ver");
    expect(calls("admin_set_payment_link_status")).toHaveLength(0);
    fireEvent.click(btn);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_payment_link_status", { _payment_link_id: "a", _status: "review", _reason: null }));
    expect(passwordSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Link marcado para revisão."));
  });

  it("link em revisão é liberado pela ficha", async () => {
    askConfirm.mockResolvedValue(true);
    renderTab();
    await screen.findByRole("table");
    const sheet = await openRow("Link b");
    fireEvent.click(within(sheet).getByRole("button", { name: "Liberar da revisão" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("admin_set_payment_link_status", { _payment_link_id: "b", _status: "clear", _reason: null }));
  });

  it("falha ao bloquear mostra a frase em português dentro do diálogo e nada fecha", async () => {
    rpc.mockImplementation(async (name: string) => (name === "admin_set_payment_link_status" ? { data: null, error: { message: "forbidden" } } : { data: pageOf([link("a")]), error: null }));
    renderTab();
    const sheet = await openRow("Link a");
    fireEvent.click(within(sheet).getByRole("button", { name: "Bloquear link" }));
    const dlg = await screen.findByRole("dialog", { name: /Bloquear este link/ });
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "motivo válido" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Bloquear link" }));
    expect(await within(dlg).findByText("Você não tem permissão para moderar links.")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("arquivado não oferece moderação na ficha", async () => {
    rpc.mockImplementation(async () => ({ data: pageOf([link("e", { archived_at: "2026-11-10T10:00:00Z", is_active: false })]), error: null }));
    renderTab();
    const sheet = await openRow("Link e");
    expect(within(sheet).queryByRole("button", { name: "Bloquear link" })).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "Marcar para revisão" })).toBeNull();
  });

  it("erro ao listar mostra mensagem e permite tentar de novo", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    renderTab();
    expect(await screen.findByText("Não foi possível carregar os links.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByRole("table");
  });

  it("lista vazia com filtro oferece limpar; sem filtro explica que não há links", async () => {
    rpc.mockResolvedValue({ data: pageOf([], 0), error: null });
    renderTab();
    expect(await screen.findByText("Os vendedores ainda não criaram links de pagamento.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Pausados/ }));
    expect(await screen.findByText("Nenhum link bate com esses filtros.")).toBeTruthy();
  });

  it("histórico mostra rótulos em português, motivo, e esconde o evento duplicado", async () => {
    state.events = { data: [
      { id: "e1", event_type: "admin_status_changed", actor_type: "admin", created_at: "2026-11-24T10:00:00Z", metadata: { operation: "UPDATE" } },
      { id: "e2", event_type: "admin_status_blocked", actor_type: "admin", created_at: "2026-11-24T10:00:00Z", metadata: { reason: "golpe" } },
      { id: "e3", event_type: "created", actor_type: "seller", created_at: "2026-11-20T10:00:00Z", metadata: {} },
    ] };
    renderTab();
    const dlg = await openRow("Link a");
    expect(await within(dlg).findByText("Bloqueado pela equipe")).toBeTruthy();
    expect(within(dlg).getByText("Motivo: golpe")).toBeTruthy();
    expect(within(dlg).getByText("Link criado")).toBeTruthy();
    expect(within(dlg).queryByText("Moderação alterada")).toBeNull();
    expect(within(dlg).queryByText(/UPDATE/)).toBeNull();
  });
});
