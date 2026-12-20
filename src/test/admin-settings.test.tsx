import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = () => ch; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: vi.fn(() => ({})), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() } } };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));

vi.mock("@/features/admin-finance/SellerSheet", () => ({
  SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div role="dialog" aria-label="Ficha do seller">ficha {userId}</div> : null),
}));

import { toast } from "sonner";
import SettingsCenter from "@/features/admin-settings/SettingsCenter";
import {
  changedBy, checkFee, checkFeeDraft, checkReason, checkTicket, describeHistory, feeDraft, feeInputText, feeLimit, feeRows, fmtFee, groupFees, mergeHistory,
  parseSettings, releaseLabel, ticketSavedText, topicMatches, visibleFees, whenLabel,
} from "@/features/admin-settings/settingsModel";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const fee = (id: string, name: string, fee_type: string, value: number) => ({ id, name, fee_type, value });

const settings = (over: Record<string, unknown> = {}) => ({
  fees: [
    fee("f1", "Taxa PIX", "percentage", 5.99), fee("f2", "Taxa Fixa PIX", "fixed", 0), fee("f3", "Taxa Cartão", "percentage", 5.99), fee("f4", "Taxa Fixa Cartão", "fixed", 1),
    fee("f5", "Taxa Boleto Percentual", "percentage", 3.49), fee("f6", "Taxa Fixa Boleto", "fixed", 3.49), fee("f7", "Taxa Boleto", "fixed", 3.49),
    fee("f8", "Taxa de Saque", "fixed", 5), fee("f9", "Taxa Fixa por Transação", "fixed", 0), fee("f10", "Taxa Antecipação", "percentage", 2.5),
  ],
  individual_fee_sellers: 3,
  max_ticket: { value: 200, configured: true, updated_at: ago(30), updated_by: "Admin", individual: 2 },
  release: {
    global_days: 7, updated_at: ago(80), updated_by: "Admin", overrides_total: 2,
    overrides: [
      { user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com", days: 15, updated_at: ago(40) },
      { user_id: "s2", name: "Loja do Caio", email: "caio@exemplo.com", days: 1, updated_at: ago(5) },
    ],
  },
  signup: { require_email_verification: false, configured: true, updated_at: ago(1200), updated_by: "Admin" },
  history: [
    { id: "h1", action: "platform_fee_update", created_at: ago(0.2), admin_name: "Admin", details: { name: "Taxa PIX", fee_type: "percentage", from: 4.99, to: 5.99 } },
    { id: "h2", action: "max_ticket_set", created_at: ago(30), admin_name: "Admin", details: { reason: "Reduzir o risco de fraude", scope: "new", from: 10000, to: 200 } },
    { id: "h3", action: "card_release_set", created_at: ago(40), admin_name: "Admin", entity_id: "s1", seller_name: "Marina Duarte", details: { reason: "Seller com histórico limpo", scope: "seller", from: 7, to: 15 } },
    { id: "h4", action: "dispute_fee_policy_set", created_at: ago(50), admin_name: "Admin", entity_id: "dispute_returns_platform_fee", seller_name: null, details: { reason: "Taxa fica em MED", return_fee: false, previous: true } },
    { id: "h5", action: "crypto_terms_set", created_at: ago(60), admin_name: "Admin", entity_id: "global", seller_name: null, details: { reason: "Novo spread", before: { fee_pct: 5, spread: 0.03, daily_limit: 6000 }, after: { fee_pct: 5, spread: 0.05, daily_limit: 8000 } } },
  ],
  generated_at: ago(0),
  ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
async function open(props: { isAdmin?: boolean } = {}) {
  wrap(<SettingsCenter {...props} />);
  await screen.findByText("Taxas da plataforma");
}
const feeInput = (row: string, label: string) => screen.getByLabelText(`${row}: ${label}`) as HTMLInputElement;
const openMenu = async (label: string) => {
  for (let i = 0; i < 4 && !screen.queryByRole("menu"); i += 1) {
    await act(async () => { fireEvent.keyDown(screen.getAllByRole("button", { name: label })[0], { key: "Enter" }); });
    if (!screen.queryByRole("menu")) await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  }
};
const goTo = async (name: RegExp) => { fireEvent.click(screen.getByRole("tab", { name })); };

const reserve = {
  global: { general_pct: 10, general_days: 30, pix_pct: 5, pix_days: 14, card_pct: null, card_days: null, boleto_pct: null, boleto_days: null, updated_at: ago(500) },
  sellers: [{ general_pct: 25, general_days: 45, pix_pct: null, pix_days: null, card_pct: null, card_days: null, boleto_pct: null, boleto_days: null, user_id: "u3", name: "Loja Reserva", email: "r@exemplo.com", updated_at: ago(3) }],
  kept_count: 0, held_total: 300, held_count: 3, seller: null,
  history: [{ id: "rh1", action: "reserve_set", entity_id: "global", created_at: ago(2), admin: "Ana", seller: null, details: { reason: "Ajuste de risco", scope: "all", from: { general_pct: 0, general_days: 30 }, to: { general_pct: 10, general_days: 30 } } }],
};

beforeEach(() => {
  rpc.mockReset(); confirmSpy.mockClear();
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_settings = () => ({ data: settings(), error: null });
  handlers.get_admin_reserve = () => ({ data: reserve, error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { ok: true }, error: null }));
});

/* ───────── modelo ───────── */

describe("settingsModel", () => {
  it("lê as configurações e usa os padrões de fábrica quando falta valor", () => {
    const s = parseSettings(settings());
    expect(s.fees).toHaveLength(10);
    expect(s.individualFeeSellers).toBe(3);
    expect(s.maxTicket).toMatchObject({ value: 200, configured: true, individual: 2, updatedBy: "Admin" });
    expect(s.release).toMatchObject({ globalDays: 7, overridesTotal: 2 });
    expect(s.release.overrides[0]).toMatchObject({ user_id: "s1", days: 15 });
    expect(s.signup.requireEmailVerification).toBe(false);

    const bare = parseSettings({ fees: [{ id: "x", name: "Taxa PIX", fee_type: "percentage", value: "4.5" }, { nope: true }] });
    expect(bare.fees).toEqual([{ id: "x", name: "Taxa PIX", fee_type: "percentage", value: 4.5 }]);
    expect(bare.maxTicket).toMatchObject({ value: 10000, configured: false });
    expect(bare.release.globalDays).toBe(7);
    expect(bare.signup.requireEmailVerification).toBe(true);
    expect(bare.history).toEqual([]);
    expect(() => parseSettings(null)).toThrow();
    expect(() => parseSettings({})).toThrow();
  });

  it("agrupa as taxas por meio de pagamento, com rótulo próprio, e deixa taxa desconhecida em outras", () => {
    const g = groupFees(parseSettings(settings()).fees);
    expect(g.map((x) => x.title)).toEqual(["Pix", "Cartão de crédito", "Boleto", "Saque", "Outros meios", "Outras taxas"]);
    expect(g[0].lines.map((l) => l.label)).toEqual(["Percentual por venda", "Valor fixo por venda"]);
    expect(g[2].lines.map((l) => l.name)).toEqual(["Taxa Boleto Percentual", "Taxa Fixa Boleto", "Taxa Boleto"]);
    // com o fixo por venda, a reserva do boleto nunca vale e sai da tela
    expect(visibleFees(parseSettings(settings()).fees).map((f) => f.name)).not.toContain("Taxa Boleto");
    expect(visibleFees([fee("x", "Taxa Boleto", "fixed", 2)].map((f) => ({ ...f, fee_type: "fixed" as const }))).map((f) => f.name)).toEqual(["Taxa Boleto"]);
    expect(g[2].lines[2].label).toBe("Valor fixo de reserva");
    expect(g[5].lines[0]).toMatchObject({ name: "Taxa Antecipação", label: "Taxa Antecipação" });
    // grupo sem taxa some
    expect(groupFees([fee("a", "Taxa PIX", "percentage", 1)].map((f) => ({ ...f, fee_type: "percentage" as const }))).map((x) => x.id)).toEqual(["pix"]);
  });

  it("valida o valor digitado da taxa conforme o tipo e o limite", () => {
    const pct = { fee_type: "percentage" as const, name: "Taxa PIX" };
    const fix = { fee_type: "fixed" as const, name: "Taxa Fixa PIX" };
    const saque = { fee_type: "fixed" as const, name: "Taxa de Saque" };
    expect(feeLimit(pct)).toBe(50); expect(feeLimit(fix)).toBe(100); expect(feeLimit(saque)).toBe(500);
    expect(checkFee("5", pct)).toEqual({ value: 5 });
    expect(checkFee(" 5,5 ", pct)).toEqual({ value: 5.5 });
    expect(checkFee("5.49", pct)).toEqual({ value: 5.49 });
    expect(checkFee("0", pct)).toEqual({ value: 0 });
    expect(checkFee("50", pct)).toEqual({ value: 50 });
    expect(checkFee("51", pct)).toEqual({ error: "O máximo é 50,00%." });
    expect(checkFee("100", fix)).toEqual({ value: 100 });
    expect(checkFee("101", fix)).toEqual({ error: expect.stringContaining("O máximo é R$") });
    expect(checkFee("500", saque)).toEqual({ value: 500 });
    expect(checkFee("501", saque)).toHaveProperty("error");
    expect(checkFee("", pct)).toEqual({ error: "Informe o valor." });
    for (const bad of ["abc", "5,555", "-1", "1.234,56", "5%", "1e3"]) expect(checkFee(bad, pct)).toEqual({ error: "Use só números, com até 2 casas decimais." });
  });

  it("formata taxas e prazos", () => {
    expect(fmtFee("percentage", 5.99)).toBe("5,99%");
    expect(fmtFee("fixed", 5)).toMatch(/R\$\s5,00/);
    expect(feeInputText(5)).toBe("5,00");
    expect(feeInputText(1234.5)).toBe("1234,50");
    expect(releaseLabel(15)).toBe("D+15");
  });

  it("valida o limite por venda e o motivo", () => {
    expect(checkTicket(null)).toBe("Informe o limite.");
    expect(checkTicket(0)).toBe("Informe o limite.");
    expect(checkTicket(200)).toBeNull();
    expect(checkTicket(1_000_000)).toBeNull();
    expect(checkTicket(1_000_000.01)).toMatch(/O limite fica entre/);
    expect(checkReason("1234")).toMatch(/mínimo 5/);
    expect(checkReason("  abc  ")).not.toBeNull();
    expect(checkReason("12345")).toBeNull();
  });

  it("descreve cada ação do histórico em português, com o motivo", () => {
    const h = (action: string, details: Record<string, unknown> = {}) => describeHistory({ id: "1", action, created_at: ago(1), admin_name: "Admin", details });
    expect(h("platform_fee_update", { name: "Taxa PIX", fee_type: "percentage", from: 4.99, to: 5.99 })).toEqual({ title: "Taxa alterada", detail: "Pix, percentual: de 4,99% para 5,99%", reason: null, topic: "fees" });
    expect(h("platform_fee_update", { name: "Taxa de Saque", fee_type: "fixed", from: 5, to: 7 }).detail).toMatch(/^Saque: de R\$\s5,00 para R\$\s7,00$/);
    expect(h("custom_fees_reset", { sellers: 1, reason: " Voltar ao padrão " })).toEqual({ title: "Taxas próprias zeradas", detail: "1 seller voltou às taxas da plataforma", reason: "Voltar ao padrão", topic: "fees" });
    expect(h("custom_fees_reset", { sellers: 4 }).detail).toBe("4 sellers voltaram às taxas da plataforma");
    expect(h("max_ticket_set", { scope: "all", from: 200, to: 500 }).detail).toMatch(/para todos$/);
    expect(h("max_ticket_set", { scope: "new", from: 200, to: 500 }).detail).toMatch(/só para quem criar conta depois$/);
    expect(h("card_release_set", { scope: "seller", from: 7, to: 15 })).toMatchObject({ title: "Prazo do cartão de um seller", detail: "De D+7 para D+15", topic: "release" });
    expect(h("card_release_set", { from: 7, to: 15 }).title).toBe("Prazo padrão do cartão");
    expect(h("card_release_clear", { from: 15, to: 7 }).detail).toBe("Voltou ao padrão, de D+15 para D+7");
    expect(h("email_verification_set", { enabled: true }).title).toBe("Confirmação de e-mail ligada");
    expect(h("email_verification_set", { enabled: false }).title).toBe("Confirmação de e-mail desligada");
    expect(h("algo_novo")).toEqual({ title: "Mudança registrada", detail: null, reason: null, topic: "fees" });
    // ações que o servidor passou a mandar (sem seta em nenhuma)
    expect(h("refund_fee_policy_set", { return_fee: false }).title).toBe("Taxa fica com a plataforma no reembolso");
    expect(h("dispute_fee_policy_set", { return_fee: true }).topic).toBe("refunds");
    expect(h("crypto_terms_set").title).toBe("Condições do saque em cripto alteradas");
    expect(h("crypto_terms_set", { before: { fee_pct: 5, spread: 0.03, daily_limit: 6000 }, after: { fee_pct: 5, spread: 0.05, daily_limit: 8000 } }).detail).toBe("Mudou: margem sobre a cotação e limite por dia.");
    expect(h("crypto_terms_set", { before: { fee_pct: 5 }, after: { fee_pct: 5 } }).detail).toBeNull();
    // mudança de um seller com o nome dele (`seller_name`)
    const withSeller = (action: string, details: Record<string, unknown>) => describeHistory({ id: "1", action, created_at: ago(1), admin_name: "Admin", details, entity_id: "s1", seller_name: "Marina Duarte" });
    expect(withSeller("card_release_set", { scope: "seller", from: 7, to: 15 }).title).toBe("Prazo do cartão de Marina Duarte");
    expect(withSeller("card_release_clear", { from: 15, to: 7 }).title).toBe("Prazo próprio de Marina Duarte removido");
    expect(topicMatches("fees", "refunds")).toBe(true);
    expect(topicMatches("crypto", "crypto")).toBe(true);
    expect(topicMatches("limits", "crypto")).toBe(false);
    for (const a of ["platform_fee_update", "max_ticket_set", "card_release_set", "card_release_clear"]) expect(String(h(a, { from: 1, to: 2 }).detail)).not.toMatch(/→/);
  });

  it("escreve quando aconteceu", () => {
    const now = Date.parse("2026-11-25T12:00:00Z");
    expect(whenLabel(null)).toBe("—");
    expect(whenLabel("lixo")).toBe("—");
    expect(whenLabel("2026-11-25T11:59:40Z", now)).toBe("agora há pouco");
    expect(whenLabel("2026-11-25T11:30:00Z", now)).toBe("há 30 min");
    expect(whenLabel("2026-11-25T09:00:00Z", now)).toBe("há 3 h");
    expect(whenLabel("2026-11-20T15:30:00Z", now)).toBe("20/11/2026 às 12:30");
    expect(changedBy("Alterado", "2026-01-02T15:30:00Z", "Ana")).toBe("Alterado em 02/01/2026 às 12:30, por Ana.");
    expect(changedBy("Alterada", new Date().toISOString(), null)).toBe("Alterada agora há pouco.");
  });

  it("monta as linhas de taxa e confere o rascunho inteiro", () => {
    const fees = parseSettings(settings()).fees;
    const rows = feeRows(fees);
    expect(rows.map((r) => r.title)).toEqual(["Pix", "Cartão de crédito", "Boleto", "Saque", "Outros meios", "Taxa Antecipação"]);
    expect(rows[2]).toMatchObject({ pct: { name: "Taxa Boleto Percentual" }, fixed: { name: "Taxa Fixa Boleto" } });
    expect(rows[3]).toMatchObject({ pct: null, fixed: { name: "Taxa de Saque" } });
    const d = feeDraft(fees);
    expect(checkFeeDraft(fees, d)).toEqual({ errors: {}, changes: [] });
    const out = checkFeeDraft(fees, { ...d, f1: "4,99", f8: "7", f3: "abc" });
    expect(out.changes.map((c) => [c.fee.id, c.to])).toEqual([["f1", 4.99], ["f8", 7]]);
    expect(out.errors).toEqual({ f3: "Use só números, com até 2 casas decimais." });
  });

  it("junta o histórico de configurações e de retenção do mais novo para o mais antigo", () => {
    const a = { id: "s-1", at: ago(5), admin: null, title: "a", detail: null, reason: null, topic: "fees" as const };
    const b = { id: "r-1", at: ago(1), admin: null, title: "b", detail: null, reason: null, topic: "reserve" as const };
    expect(mergeHistory([a], [b, a]).map((e) => e.id)).toEqual(["r-1", "s-1"]);
    expect(topicMatches("release", "reserve")).toBe(true);
    expect(topicMatches("fees", "reserve")).toBe(false);
    expect(topicMatches("all", "crypto")).toBe(true);
  });
});

/* ───────── tela ───────── */

describe("Configurações: carregamento e visões", () => {
  it("só o administrador vê; os outros não chamam nada", () => {
    wrap(<SettingsCenter isAdmin={false} />);
    expect(screen.getByText("As configurações são do administrador")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("um cabeçalho, quatro números e o aviso do cadastro sem confirmação de e-mail", async () => {
    await open();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Configurações"]);
    const stats = screen.getByRole("group", { name: "Regras principais" });
    expect(within(stats).getAllByText("5,99%")).toHaveLength(2);
    expect(within(stats).getByText("D+7")).toBeInTheDocument();
    expect(within(stats).getByText(/^R\$\s200,00$/)).toBeInTheDocument();
    expect(within(stats).getByText("2 com prazo próprio")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/recebe o acesso aos cursos dele/);
    expect(feeInput("Pix", "percentual por venda").value).toBe("5,99");
    expect(feeInput("Saque", "valor por saque").value).toBe("5,00");
    // a reserva do boleto não aparece mais (o fixo por venda existe)
    expect(screen.queryByText("Valor fixo de reserva")).toBeNull();
    expect(await screen.findByRole("tab", { name: "Exceções 3" })).toBeInTheDocument();
  });

  it("os números levam à visão certa e o aviso leva ao cadastro", async () => {
    await open();
    fireEvent.click(within(screen.getByRole("group", { name: "Regras principais" })).getByRole("button", { name: /Prazo do cartão/ }));
    expect(screen.getByRole("tab", { name: "Prazo e retenção" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("button", { name: "Revisar" }));
    expect(screen.getByRole("tab", { name: "Limite e cadastro" })).toHaveAttribute("aria-selected", "true");
    // na visão do cadastro o aviso aparece uma vez só, junto do interruptor
    expect(screen.getAllByText(/recebe o acesso aos cursos dele/)).toHaveLength(1);
  });

  it("com a confirmação ligada não há aviso", async () => {
    handlers.get_admin_settings = () => ({ data: settings({ signup: { require_email_verification: true, configured: true, updated_at: null, updated_by: null } }), error: null });
    await open();
    expect(screen.queryByText(/recebe o acesso aos cursos dele/)).toBeNull();
    await goTo(/Limite e cadastro/);
    expect(screen.getByRole("switch", { name: "Exigir confirmação de e-mail" })).toBeChecked();
  });

  it("falha de carga mostra o erro com 'Tentar de novo', nunca valores falsos", async () => {
    handlers.get_admin_settings = () => ({ data: null, error: { message: "boom" } });
    wrap(<SettingsCenter />);
    expect(await screen.findByText("Não foi possível carregar as configurações.")).toBeInTheDocument();
    expect(screen.queryByText("Taxas da plataforma")).toBeNull();
    expect(screen.getAllByText("Indisponível").length).toBeGreaterThan(0);
    handlers.get_admin_settings = () => ({ data: settings(), error: null });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Taxas da plataforma")).toBeInTheDocument();
  });

  it("resposta em formato inesperado vira erro", async () => {
    handlers.get_admin_settings = () => ({ data: { fees: "x" }, error: null });
    wrap(<SettingsCenter />);
    expect(await screen.findByText("Não foi possível carregar as configurações.")).toBeInTheDocument();
  });

  it("o histórico junta configurações e retenção, filtra por assunto e não tem seta", async () => {
    await open();
    await screen.findByRole("tab", { name: "Exceções 3" });
    fireEvent.click(screen.getByRole("button", { name: "Histórico" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Taxa alterada")).toBeInTheDocument();
    expect(within(sheet).getByText("Regra da plataforma alterada")).toBeInTheDocument();
    expect(within(sheet).getByText("Motivo: Reduzir o risco de fraude")).toBeInTheDocument();
    // mudanças novas na lista: seller pelo nome, taxa em MED e condições do cripto
    expect(within(sheet).getByText("Prazo do cartão de Marina Duarte")).toBeInTheDocument();
    expect(within(sheet).getByText("Taxa fica com a plataforma em MED e chargeback")).toBeInTheDocument();
    expect(within(sheet).getByText("Mudou: margem sobre a cotação e limite por dia.")).toBeInTheDocument();
    expect(within(sheet).queryByText(/ficam registradas na Auditoria/)).toBeNull();
    expect(sheet.textContent).not.toMatch(/→/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Taxas" }));
    expect(within(sheet).queryByText("Regra da plataforma alterada")).toBeNull();
    expect(within(sheet).getByText("Taxa alterada")).toBeInTheDocument();
    expect(within(sheet).getByText("Taxa fica com a plataforma em MED e chargeback")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Cripto" }));
    expect(within(sheet).getByText("Condições do saque em cripto alteradas")).toBeInTheDocument();
    expect(within(sheet).queryByText("Taxa alterada")).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Prazo e retenção" }));
    expect(within(sheet).getByText("Regra da plataforma alterada")).toBeInTheDocument();
  });
});

describe("Configurações: taxas", () => {
  it("salvar fica desligado até mudar; desfazer volta ao valor do servidor", async () => {
    await open();
    const save = screen.getByRole("button", { name: "Salvar taxas" });
    expect(save).toBeDisabled();
    fireEvent.change(feeInput("Pix", "percentual por venda"), { target: { value: "4,99" } });
    expect(save).toBeEnabled();
    expect(screen.getByText("1 taxa alterada, ainda não salvas.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(feeInput("Pix", "percentual por venda").value).toBe("5,99");
    expect(save).toBeDisabled();
  });

  it("várias taxas de uma vez: um motivo, uma senha, uma chamada por taxa, na ordem da tela", async () => {
    await open();
    fireEvent.change(feeInput("Saque", "valor por saque"), { target: { value: "7" } });
    fireEvent.change(feeInput("Pix", "percentual por venda"), { target: { value: "4,99" } });
    fireEvent.change(feeInput("Pix", "valor fixo por venda"), { target: { value: "0,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    const dlg = await screen.findByRole("dialog", { name: /Salvar 3 taxas\?/ });
    expect(within(dlg).getByText("Pix, percentual: de 5,99% para 4,99%")).toBeInTheDocument();
    // sem motivo não envia nada
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar taxas" }));
    expect(await within(dlg).findByText("Escreva o motivo (mínimo 5 caracteres).")).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "  Novo preço da plataforma  " } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar taxas" }));
    await waitFor(() => expect(calls("admin_set_platform_fee")).toHaveLength(3));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    const why = "Novo preço da plataforma";
    expect(calls("admin_set_platform_fee")).toEqual([{ _id: "f1", _value: 4.99, _reason: why }, { _id: "f2", _value: 0.5, _reason: why }, { _id: "f8", _value: 7, _reason: why }]);
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Pix, percentual: de 5,99% para 4,99%; Pix, valor fixo: de R\$\s0,00 para R\$\s0,50; Saque: de R\$\s5,00 para R\$\s7,00\. A taxa de saque vale para os próximos saques/);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("3 taxas salvas."));
    await waitFor(() => expect(calls("get_admin_settings").length).toBeGreaterThan(1));
  });

  it("valor inválido marca o campo e nunca chama o servidor", async () => {
    await open();
    fireEvent.change(feeInput("Pix", "percentual por venda"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    expect(await screen.findByText("Use só números, com até 2 casas decimais.")).toBeInTheDocument();
    expect(feeInput("Pix", "percentual por venda")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Salvar taxas" })).toBeDisabled();
    fireEvent.change(feeInput("Pix", "percentual por venda"), { target: { value: "60" } });
    expect(await screen.findByText("O máximo é 50,00%.")).toBeInTheDocument();
    expect(calls("admin_set_platform_fee")).toHaveLength(0);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("falha no meio diz o que ficou salvo e o que não mudou", async () => {
    let n = 0;
    handlers.admin_set_platform_fee = () => (++n === 2 ? { data: null, error: { message: "reautenticação necessária: confirme sua senha" } } : { data: {}, error: null });
    await open();
    fireEvent.change(feeInput("Pix", "percentual por venda"), { target: { value: "4,99" } });
    fireEvent.change(feeInput("Cartão de crédito", "percentual por venda"), { target: { value: "6,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    const dlg = await screen.findByRole("dialog", { name: /Salvar 2 taxas\?/ });
    fireEvent.click(within(dlg).getByRole("button", { name: "Novo preço da plataforma" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar taxas" }));
    const alert = await screen.findByText(/Ficaram salvas: Pix, percentual: de 5,99% para 4,99%\. As outras não mudaram\./);
    expect(alert).toHaveAttribute("role", "alert");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("primeira chamada falhando: o popup fica aberto com a mensagem do servidor e nada mudou", async () => {
    handlers.admin_set_platform_fee = () => ({ data: null, error: { message: "a taxa já está com esse valor" } });
    await open();
    fireEvent.change(feeInput("Boleto", "percentual por venda"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar taxas" }));
    const dlg = await screen.findByRole("dialog", { name: "Salvar a taxa?" });
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Correção de valor" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar taxa" }));
    expect(await within(dlg).findByText("a taxa já está com esse valor")).toBeInTheDocument();
    expect(calls("admin_set_platform_fee")).toEqual([{ _id: "f5", _value: 2, _reason: "Correção de valor" }]);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("Configurações: exceções", () => {
  it("voltar todos ao padrão exige motivo e chama o servidor", async () => {
    await open();
    await goTo(/Exceções/);
    fireEvent.click(screen.getByRole("button", { name: "Voltar todos ao padrão" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("3 sellers com taxa própria")).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Voltar ao padrão" }));
    expect(await within(dlg).findByText("Escreva o motivo (mínimo 5 caracteres).")).toBeInTheDocument();
    expect(calls("admin_reset_custom_fees")).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole("button", { name: "Voltar ao padrão da plataforma" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Voltar ao padrão" }));
    await waitFor(() => expect(calls("admin_reset_custom_fees")).toEqual([{ _reason: "Voltar ao padrão da plataforma" }]));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/Zerar as taxas próprias de 3 sellers/);
  });

  it("sem taxa própria o botão fica desligado", async () => {
    handlers.get_admin_settings = () => ({ data: settings({ individual_fee_sellers: 0 }), error: null });
    await open();
    await goTo(/Exceções/);
    expect(screen.getByRole("button", { name: "Voltar todos ao padrão" })).toBeDisabled();
  });

  it("tabela de prazo próprio: a linha abre a ficha do seller, Alterar e Remover pedem motivo", async () => {
    await open();
    await goTo(/Exceções/);
    expect(screen.getByLabelText("Prazo de Marina Duarte: D+15")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Abrir ficha de Marina Duarte" }));
    expect(screen.getByRole("dialog", { name: "Ficha do seller" })).toHaveTextContent("ficha s1");
  });

  it("alterar a exceção: o mesmo prazo é barrado antes da senha", async () => {
    await open();
    await goTo(/Exceções/);
    fireEvent.click(screen.getByRole("button", { name: "Alterar prazo de Loja do Caio" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Seller de alto risco" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar prazo" }));
    expect(await within(dlg).findByText("Esse já é o prazo deste seller.")).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByRole("button", { name: "D+30" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar prazo" }));
    await waitFor(() => expect(calls("admin_set_card_release")).toEqual([{ _user_id: "s2", _days: 30, _reason: "Seller de alto risco" }]));
  });

  it("adicionar uma exceção: busca o seller no servidor, escolhe o prazo e envia", async () => {
    handlers.admin_search_sellers = () => ({ data: [{ user_id: "s9", name: "Nova Loja", email: "nova@exemplo.com" }], error: null });
    await open();
    await goTo(/Exceções/);
    fireEvent.click(screen.getByRole("button", { name: "Adicionar exceção" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar prazo" }));
    expect(await within(dlg).findByText("Escolha o seller.")).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Seller"), { target: { value: "nov" } });
    fireEvent.click(await within(dlg).findByRole("button", { name: /Nova Loja/ }));
    fireEvent.click(within(dlg).getByRole("button", { name: "D+15" }));
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Primeiras vendas altas" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar prazo" }));
    await waitFor(() => expect(calls("admin_set_card_release")).toEqual([{ _user_id: "s9", _days: 15, _reason: "Primeiras vendas altas" }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prazo de Nova Loja agora é D+15. O seller foi avisado."));
  });

  it("remover a exceção pelo menu da linha", async () => {
    await open();
    await goTo(/Exceções/);
    await openMenu("Mais ações do prazo de Marina Duarte");
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Remover prazo próprio" })); });
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText(/volta ao prazo padrão \(D\+7\)/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Voltar ao padrão" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Remover prazo" }));
    await waitFor(() => expect(calls("admin_clear_card_release")).toEqual([{ _user_id: "s1", _reason: "Voltar ao padrão" }]));
  });

  it("avisa quando só parte das exceções está na lista", async () => {
    handlers.get_admin_settings = () => ({ data: settings({ release: { ...settings().release, overrides_total: 60 } }), error: null });
    await open();
    await goTo(/Exceções/);
    expect(screen.getByText("Mostrando os 2 mais recentes de 60.")).toBeInTheDocument();
  });

  it("retenção própria conta pelo `sellers_total` do servidor, não pela lista cortada", async () => {
    handlers.get_admin_reserve = () => ({ data: { ...reserve, sellers_total: 130 }, error: null });
    await open();
    // exceções = 2 prazos próprios + 130 regras de retenção
    expect(await screen.findByRole("tab", { name: "Exceções 132" })).toBeInTheDocument();
    await goTo(/Exceções/);
    expect(await screen.findByText("Mostrando 1 de 130, as mudadas por último.")).toBeInTheDocument();
  });
});

describe("Configurações: prazo e retenção", () => {
  it("prazo padrão: o atual vem marcado, clicar nele não faz nada, outro pede motivo", async () => {
    await open();
    await goTo(/Prazo e retenção/);
    const g = screen.getByRole("group", { name: "Prazo padrão do cartão" });
    expect(within(g).getByRole("button", { name: "D+7" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(g).getByRole("button", { name: "D+7" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(g).getByRole("button", { name: "D+15" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("De D+7 para D+15")).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Reduzir o risco" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Mudar prazo" }));
    await waitFor(() => expect(calls("admin_set_card_release")).toEqual([{ _user_id: null, _days: 15, _reason: "Reduzir o risco" }]));
  });

  it("retenção: a data vem do histórico, não da criação da linha", async () => {
    await open();
    await goTo(/Prazo e retenção/);
    expect(await screen.findByText("Alterada há 2 h, por Ana.")).toBeInTheDocument();
    expect(screen.getByText(/^R\$\s300,00 em 3 vendas$/)).toBeInTheDocument();
  });

  it("retenção: quem mudou vem de `global.updated_by_name`; sem `updated_by` é 'Ainda não alterada'", async () => {
    handlers.get_admin_reserve = () => ({ data: { ...reserve, global: { ...reserve.global, updated_at: ago(5), updated_by: "u9", updated_by_name: "Bia Lima" }, sellers_total: 1 }, error: null });
    await open();
    await goTo(/Prazo e retenção/);
    expect(await screen.findByText("Alterada há 5 h, por Bia Lima.")).toBeInTheDocument();
  });

  it("retenção nunca alterada diz isso, mesmo com a data da criação da linha", async () => {
    handlers.get_admin_reserve = () => ({ data: { ...reserve, global: { ...reserve.global, updated_by: null, updated_by_name: null }, sellers_total: 1 }, error: null });
    await open();
    await goTo(/Prazo e retenção/);
    expect(await screen.findByText("Ainda não alterada. Vale para quem não tem regra própria.")).toBeInTheDocument();
    expect(screen.queryByText(/^Alterada/)).toBeNull();
  });

  it("retenção sem mudança no histórico não diz 'Alterada'", async () => {
    handlers.get_admin_reserve = () => ({ data: { ...reserve, history: [] }, error: null });
    await open();
    await goTo(/Prazo e retenção/);
    expect(await screen.findByText("Vale para quem não tem regra própria.")).toBeInTheDocument();
    expect(screen.queryByText(/^Alterada/)).toBeNull();
  });
});

describe("Configurações: limite por venda", () => {
  const openTicket = async () => {
    await open();
    await goTo(/Limite e cadastro/);
    fireEvent.click(screen.getByRole("button", { name: "Alterar limite" }));
    return await screen.findByRole("dialog");
  };

  it("mostra o limite e começa com 'só para quem criar conta depois'", async () => {
    const dlg = await openTicket();
    expect((within(dlg).getByLabelText("Novo limite") as HTMLInputElement).value).toBe("200,00");
    expect(within(dlg).getByRole("radio", { name: /Só para quem criar conta depois/ })).toBeChecked();
    expect(within(dlg).getByText("Apaga 2 limites próprios.")).toBeInTheDocument();
  });

  it("não deixa salvar o mesmo limite, nem sem motivo", async () => {
    const dlg = await openTicket();
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar limite" }));
    expect(await within(dlg).findByText("Esse já é o limite atual.")).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Novo limite"), { target: { value: "50000" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar limite" }));
    expect(await within(dlg).findByText("Escreva o motivo (mínimo 5 caracteres).")).toBeInTheDocument();
    expect(calls("admin_set_max_ticket")).toHaveLength(0);
  });

  it("o aviso do limite usa as duas contagens do servidor", () => {
    expect(ticketSavedText("new", { sellers_kept: 14, sellers_got_old_limit: 12, sellers_had_own_limit: 2 })).toBe("Novo limite salvo para contas novas. 12 sellers ficaram com o limite antigo como próprio; 2 já tinham limite próprio e não mudaram.");
    expect(ticketSavedText("new", { sellers_got_old_limit: 1, sellers_had_own_limit: 0 })).toBe("Novo limite salvo para contas novas. 1 seller ficou com o limite antigo como próprio.");
    expect(ticketSavedText("new", { sellers_got_old_limit: 0, sellers_had_own_limit: 1 })).toBe("Novo limite salvo para contas novas. 1 já tinha limite próprio e não mudou.");
    expect(ticketSavedText("all", { overrides_cleared: 3 })).toBe("Limite aplicado a todos os sellers. 3 limites próprios foram apagados.");
    expect(ticketSavedText("all", {})).toBe("Limite aplicado a todos os sellers.");
  });

  it("envia valor, alcance e motivo e avisa com as contagens separadas", async () => {
    handlers.admin_set_max_ticket = () => ({ data: { sellers_kept: 14, overrides_cleared: 0, sellers_got_old_limit: 12, sellers_had_own_limit: 2 }, error: null });
    const dlg = await openTicket();
    fireEvent.change(within(dlg).getByLabelText("Novo limite"), { target: { value: "50000" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Reduzir o risco de fraude" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar limite" }));
    await waitFor(() => expect(calls("admin_set_max_ticket")).toEqual([{ _value: 500, _scope: "new", _reason: "Reduzir o risco de fraude" }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Novo limite salvo para contas novas. 12 sellers ficaram com o limite antigo como próprio; 2 já tinham limite próprio e não mudaram."));
  });

  it("servidor sem as contagens novas: o aviso não cita número", async () => {
    handlers.admin_set_max_ticket = () => ({ data: { sellers_kept: 14, overrides_cleared: 0 }, error: null });
    const dlg = await openTicket();
    fireEvent.change(within(dlg).getByLabelText("Novo limite"), { target: { value: "50000" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Reduzir o risco de fraude" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar limite" }));
    await waitFor(() => expect(calls("admin_set_max_ticket")).toEqual([{ _value: 500, _scope: "new", _reason: "Reduzir o risco de fraude" }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Novo limite salvo. Quem já tinha conta continua com o limite que tinha."));
  });

  it("'para todos' com o mesmo valor: deixa quando há limite próprio para apagar, barra quando não há", async () => {
    const dlg = await openTicket();
    fireEvent.click(within(dlg).getByRole("radio", { name: /Para todos os sellers/ }));
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Padronizar para todos" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar limite" }));
    await waitFor(() => expect(calls("admin_set_max_ticket")).toEqual([{ _value: 200, _scope: "all", _reason: "Padronizar para todos" }]));
  });

  it("'para todos' com o mesmo valor e ninguém com limite próprio é barrado antes da senha", async () => {
    handlers.get_admin_settings = () => ({ data: settings({ max_ticket: { value: 200, configured: true, updated_at: ago(30), updated_by: "Admin", individual: 0 } }), error: null });
    const dlg = await openTicket();
    fireEvent.click(within(dlg).getByRole("radio", { name: /Para todos os sellers/ }));
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Padronizar para todos" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar limite" }));
    expect(await within(dlg).findByText("Nada muda: ninguém tem limite próprio e o valor é o mesmo.")).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});

describe("Configurações: cadastro", () => {
  it("desligado: ligar não pede motivo e envia a confirmação", async () => {
    await open();
    await goTo(/Limite e cadastro/);
    fireEvent.click(screen.getByRole("switch", { name: "Exigir confirmação de e-mail" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).queryByLabelText("Motivo")).toBeNull();
    fireEvent.click(within(dlg).getByRole("button", { name: "Ligar confirmação" }));
    await waitFor(() => expect(calls("admin_set_email_verification")).toEqual([{ _enabled: true, _reason: "" }]));
  });

  it("ligado: desligar exige motivo", async () => {
    handlers.get_admin_settings = () => ({ data: settings({ signup: { require_email_verification: true, configured: true, updated_at: null, updated_by: null } }), error: null });
    await open();
    await goTo(/Limite e cadastro/);
    fireEvent.click(screen.getByRole("switch", { name: "Exigir confirmação de e-mail" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "Desligar confirmação" }));
    expect(await within(dlg).findByText("Escreva o motivo (mínimo 5 caracteres).")).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Teste interno" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Desligar confirmação" }));
    await waitFor(() => expect(calls("admin_set_email_verification")).toEqual([{ _enabled: false, _reason: "Teste interno" }]));
  });

  it("fechar o diálogo sem confirmar não muda nada", async () => {
    await open();
    await goTo(/Limite e cadastro/);
    fireEvent.click(screen.getByRole("switch", { name: "Exigir confirmação de e-mail" }));
    const dlg = await screen.findByRole("dialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "Voltar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls("admin_set_email_verification")).toHaveLength(0);
    expect(screen.getByRole("switch", { name: "Exigir confirmação de e-mail" })).not.toBeChecked();
  });
});
