import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = () => ch; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({}), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() }, storage: { from: () => ({}) } } };
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const askReason = vi.fn();
const askConfirm = vi.fn();
vi.mock("@/components/seller-ui/confirm", () => ({
  useReason: () => ({ ask: askReason, dialog: null }),
  useConfirm: () => ({ ask: askConfirm, dialog: null }),
}));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
const copySpy = vi.fn();
vi.mock("@/components/seller-ui/copy", () => ({ copyText: (...a: unknown[]) => copySpy(...a) }));

import { toast } from "sonner";
import GoalsCenter from "@/features/admin-goals/GoalsCenter";
import { useClock } from "@/features/admin-corridas/shared";
import {
  awardSteps, awardTag, brl, goalErrors, goalNeedsPassword, goalTag, heroStatus, historyEntry, matchesFilter, parseGoalDetail, parseGoals, pctOf, reachedText, statsOf,
  type GoalForm, type RankRow,
} from "@/features/admin-goals/goalsModel";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const G1 = "gggggggg-0000-4000-8000-000000000001";
const G2 = "gggggggg-0000-4000-8000-000000000002";
const NBSP = String.fromCharCode(160);
const nb = (s: string) => s.split(NBSP).join(" ");

const core = (over: Record<string, unknown> = {}) => ({
  id: G1, title: "Meta de novembro", description: "Quem somar R$ 10.000 líquidos leva o prêmio.", target: 10000, starts_at: ago(24 * 10), ends_at: ago(-24 * 20),
  reward_title: "iPhone 16 Pro", reward_description: "Entrega em até 15 dias úteis.", is_active: true, created_at: ago(24 * 12), ...over,
});
const item = (over: Record<string, unknown> = {}) => ({ ...core(), sellers: 3, reached: 2, to_deliver: 1, revenue: 29790.8, top: 12100, awards: { pending: 0, paid: 1, cancelled: 0 }, ...over });
const goals = (items: unknown[] = [item(), item({ id: G2, title: "Rascunho de teste", is_active: false, reached: 0, to_deliver: 0, sellers: 0, revenue: 0, top: 0, awards: { pending: 0, paid: 0, cancelled: 0 }, reward_title: "Brinde" })]) => ({ items, total: items.length });

const row = (over: Record<string, unknown> = {}) => ({ seller_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com", revenue: 12100, sales: 120, reached: true, award: null, ...over });
const paidAward = { id: "a1", status: "paid", paid_at: ago(5), note: "Entregue pessoalmente no evento", amount: 12100, registered_at: ago(5) };
const detail = (over: Record<string, unknown> = {}) => ({
  goal: core(), totals: { sellers: 3, revenue: 29790.8, sales: 252 },
  ranking: {
    total: 3, items: [
      row({ award: paidAward }),
      row({ seller_id: "s2", name: "Loja do Caio", email: "caio@exemplo.com", revenue: 10480.5, sales: 133 }),
      row({ seller_id: "s3", name: "Estúdio Lume", email: "contato@lume.com.br", revenue: 7210.3, sales: 96, reached: false }),
    ],
  },
  history: [
    { at: ago(24 * 2), action: "goal_award_paid", by: "Admin", details: { seller_name: "Marina Duarte", amount: 12100, note: "Pix de reembolso enviado" } },
    { at: ago(24 * 10), action: "goal_activate", by: "Admin", details: {} },
    { at: ago(24 * 12), action: "goal_create", by: "Admin", details: { title: "Meta de novembro", target: 10000, reward: "iPhone 16 Pro" } },
  ],
  ...over,
});
/** Meta em andamento, sem nenhum prêmio registrado: valor e datas ainda podem mudar. */
const detailOpen = () => detail({ ranking: { total: 2, items: [row(), row({ seller_id: "s2", name: "Loja do Caio", email: "caio@exemplo.com", revenue: 10480.5, sales: 133 })] } });
const detailDraft = (over: Record<string, unknown> = {}) => detail({
  goal: core({ id: G2, title: "Rascunho de teste", is_active: false, reward_title: "Brinde", starts_at: ago(-24 * 5), ends_at: ago(-24 * 35) }),
  totals: { sellers: 0, revenue: 0, sales: 0 }, ranking: { total: 0, items: [] }, history: [], ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  rpc.mockReset(); askReason.mockReset(); askConfirm.mockReset(); confirmSpy.mockReset(); copySpy.mockReset();
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_goals = () => ({ data: goals(), error: null });
  handlers.get_admin_goal_detail = (a) => ({ data: a._id === G2 ? detailDraft() : detail(), error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { id: G1 }, error: null }));
});

const open = async () => { wrap(<GoalsCenter />); await screen.findByRole("button", { name: "Abrir a meta Meta de novembro" }); };
const openGoal = async (title: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Abrir a meta ${title}` }));
  const sheet = await screen.findByRole("dialog", { name: title });
  await within(sheet).findByRole("tab", { name: /Quem bateu/ });
  return sheet;
};
const openMenu = (name: string, scope: HTMLElement = document.body) => fireEvent.keyDown(within(scope).getByRole("button", { name }), { key: "Enter" });
const pick = async (name: string) => fireEvent.click(await screen.findByRole("menuitem", { name }));

/* ───────── modelo ───────── */

describe("modelo das metas do admin", () => {
  it("lê a lista e o detalhe com tolerância e recusa o que não vem do servidor", () => {
    const l = parseGoals({ items: [item({ target: "5000", sellers: "x" }), "lixo"], total: 7 });
    expect(l.items).toHaveLength(1);
    expect(l.items[0].target).toBe(5000);
    expect(l.items[0].sellers).toBe(0);
    expect(l.total).toBe(7);
    expect(() => parseGoals(null)).toThrow("Resposta inesperada");
    expect(() => parseGoalDetail({})).toThrow("Resposta inesperada");
    const d = parseGoalDetail(detail({ ranking: { total: 0, items: [row({ award: { ...paidAward, status: "qualquer" }, name: "" })] } }));
    expect(d.ranking.items[0].award?.status).toBe("pending");
    expect(d.ranking.items[0].name).toBe("Seller");
    expect(d.ranking.total).toBe(1);
  });

  it("rotula a meta sem prometer que os sellers veem, e inativa vence qualquer fase", () => {
    const now = Date.now();
    expect(goalTag({ is_active: false, starts_at: ago(5), ends_at: ago(-5) }, now)).toEqual({ label: "Inativa", tone: "neutral", key: "inactive" });
    expect(goalTag({ is_active: true, starts_at: ago(5), ends_at: ago(-5) }, now).label).toBe("Em andamento");
    expect(goalTag({ is_active: true, starts_at: ago(-5), ends_at: ago(-50) }, now).label).toBe("Agendada");
    expect(goalTag({ is_active: true, starts_at: ago(50), ends_at: ago(5) }, now)).toEqual({ label: "Encerrada", tone: "neutral", key: "ended" });
  });

  it("a etiqueta vira sozinha quando a meta termina, pelo relógio da tela", () => {
    const g = { is_active: true, starts_at: ago(5), ends_at: new Date(Date.now() + 60_000).toISOString() };
    expect(goalTag(g, Date.now()).label).toBe("Em andamento");
    expect(goalTag(g, Date.now() + 61_000).label).toBe("Encerrada");
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useClock(1000));
      const first = result.current;
      act(() => { vi.advanceTimersByTime(1000); });
      expect(result.current).toBeGreaterThan(first);
    } finally { vi.useRealTimers(); }
  });

  it("filtra por situação, sem que uma meta caia em duas abas", () => {
    const now = Date.now();
    const live = parseGoals(goals([item()])).items[0];
    const hidden = parseGoals(goals([item({ is_active: false })])).items[0];
    const done = parseGoals(goals([item({ starts_at: ago(24 * 40), ends_at: ago(24 * 10) })])).items[0];
    const next = parseGoals(goals([item({ starts_at: ago(-24), ends_at: ago(-24 * 9) })])).items[0];
    const hiddenDone = parseGoals(goals([item({ is_active: false, starts_at: ago(24 * 40), ends_at: ago(24 * 10) })])).items[0];
    expect(matchesFilter(live, "all", now)).toBe(true);
    expect(matchesFilter(live, "running", now)).toBe(true);
    expect(matchesFilter(hidden, "running", now)).toBe(false);
    expect(matchesFilter(hidden, "inactive", now)).toBe(true);
    expect(matchesFilter(done, "ended", now)).toBe(true);
    expect(matchesFilter(next, "upcoming", now)).toBe(true);
    expect(matchesFilter(next, "running", now)).toBe(false);
    const tabs = ["running", "upcoming", "ended", "inactive"] as const;
    expect(tabs.filter((t) => matchesFilter(hiddenDone, t, now))).toEqual(["inactive"]);
  });

  it("soma só o que está no ar e resume o topo", () => {
    const l = parseGoals(goals([item(), item({ id: G2, is_active: false, reached: 4, to_deliver: 3, awards: { pending: 0, paid: 2, cancelled: 0 } })]));
    expect(statsOf(l.items)).toEqual({ live: 1, reachedLive: 2, toDeliver: 4, delivered: 3 });
    expect(heroStatus(undefined, true)?.tone).toBe("bad");
    expect(heroStatus(undefined, false)).toBeNull();
    expect(heroStatus(parseGoals(goals([])), false)?.label).toBe("Nenhuma meta criada");
    expect(heroStatus(l, false)).toEqual({ tone: "warn", label: "4 prêmios a entregar" });
    expect(heroStatus(parseGoals(goals([item({ to_deliver: 0 })])), false)).toEqual({ tone: "good", label: "1 meta em andamento", pulse: true });
    expect(heroStatus(parseGoals(goals([item({ to_deliver: 0, is_active: false })])), false)?.label).toBe("Nenhuma meta em andamento");
  });

  it("mostra a porcentagem sem arredondar para cima antes de bater", () => {
    expect(pctOf(0, 0)).toBe(0);
    expect(pctOf(50, 10000)).toBe(0);
    expect(pctOf(5000, 10000)).toBe(50);
    expect(pctOf(9999.99, 10000)).toBe(99);
    expect(pctOf(10000, 10000)).toBe(100);
    expect(pctOf(25000, 10000)).toBe(100);
    expect(pctOf(-5, 100)).toBe(0);
  });

  it("valida a meta como o servidor", () => {
    const ok: GoalForm = { title: "Meta de dezembro", description: "", target: "10.000,00", starts: "2026-12-01T00:00", ends: "2026-12-31T23:59", reward_title: "AirPods", reward_description: "" };
    expect(goalErrors(ok)).toEqual({});
    expect(goalErrors({ ...ok, title: "  ab " }).title).toMatch(/3 a 80/);
    expect(goalErrors({ ...ok, description: "x".repeat(501) }).description).toMatch(/500/);
    expect(goalErrors({ ...ok, target: "" }).target).toBe("Informe o valor da meta.");
    expect(goalErrors({ ...ok, target: "0,00" }).target).toBe("Informe o valor da meta.");
    expect(goalErrors({ ...ok, target: "100.000.001,00" }).target).toMatch(/100\.000\.000/);
    expect(goalErrors({ ...ok, starts: "" }).starts).toBe("Informe o início.");
    expect(goalErrors({ ...ok, ends: "" }).ends).toBe("Informe o fim.");
    expect(goalErrors({ ...ok, ends: "2026-12-01T00:00" }).ends).toMatch(/depois do início/);
    expect(goalErrors({ ...ok, ends: "2028-12-31T23:59" }).ends).toMatch(/400 dias/);
    expect(goalErrors({ ...ok, reward_title: " a " }).reward_title).toMatch(/2 a 80/);
    expect(goalErrors({ ...ok, reward_description: "x".repeat(501) }).reward_description).toMatch(/500/);
  });

  it("pede senha só quando valor ou datas de uma meta que já começou mudam", () => {
    const started = { starts_at: "2026-11-01T03:00:00.000Z", ends_at: "2026-12-01T03:00:00.000Z", target: 10000 };
    const same = { target: "10.000,00", starts: "2026-11-01T00:00", ends: "2026-12-01T00:00" };
    const during = Date.parse("2026-11-10T00:00:00Z");
    expect(goalNeedsPassword(started, same, during)).toBe(false);
    expect(goalNeedsPassword(started, { ...same, target: "12.000,00" }, during)).toBe(true);
    expect(goalNeedsPassword(started, { ...same, ends: "2026-12-15T00:00" }, during)).toBe(true);
    expect(goalNeedsPassword(started, { ...same, starts: "2026-11-02T00:00" }, during)).toBe(true);
    expect(goalNeedsPassword(started, { ...same, target: "12.000,00" }, Date.parse("2026-10-10T00:00:00Z"))).toBe(false);
    expect(goalNeedsPassword(null, same)).toBe(false);
  });

  it("oferece só os passos que o servidor aceita para o prêmio", () => {
    expect(awardSteps(null).map((s) => s.to)).toEqual(["paid", "cancelled"]);
    expect(awardSteps("pending").map((s) => s.to)).toEqual(["paid", "cancelled"]);
    expect(awardSteps("cancelled").map((s) => s.to)).toEqual(["pending"]);
    expect(awardSteps("paid")).toEqual([]);
    const [pay] = awardSteps(null);
    expect(pay.title("Ana")).toBe("Marcar o prêmio de Ana como entregue?");
    expect(pay.description("AirPods")).toMatch(/AirPods/);
    const [, cancel] = awardSteps(null);
    const [reopen] = awardSteps("cancelled");
    expect(pay.password("Ana", "AirPods", "Meta X")).toMatch(/^Marcar como entregue/);
    expect(cancel.password("Ana", "AirPods", "Meta X")).toMatch(/^Cancelar o prêmio/);
    expect(reopen.password("Ana", "AirPods", "Meta X")).toMatch(/^Reabrir o prêmio/);
  });

  it("rotula o prêmio de quem bateu", () => {
    const r = (reached: boolean, status?: string) => ({ reached, award: status ? { ...paidAward, status } : null }) as Pick<RankRow, "reached" | "award">;
    expect(awardTag(r(false))).toBeNull();
    expect(awardTag(r(true))?.label).toBe("A entregar");
    expect(awardTag(r(true, "pending"))?.label).toBe("A entregar");
    expect(awardTag(r(true, "paid"))?.label).toBe("Entregue");
    expect(awardTag(r(true, "cancelled"))?.label).toBe("Cancelado");
    expect(awardTag(r(false, "paid"))?.tone).toBe("good");
  });

  it("conta o histórico em português", () => {
    expect(historyEntry({ at: ago(1), action: "goal_activate", by: null, details: {} }).title).toBe("Meta ativada");
    expect(historyEntry({ at: ago(1), action: "goal_deactivate", by: null, details: {} }).title).toBe("Meta desativada");
    const c = historyEntry({ at: ago(1), action: "goal_create", by: null, details: { title: "Meta X", target: 8000, reward: "iPad" } });
    expect(nb(c.text ?? "")).toBe("“Meta X”\nMeta de R$ 8.000,00\nPrêmio: iPad\nNasceu inativa.");
    const u = historyEntry({ at: ago(1), action: "goal_update", by: null, details: { title: "Meta X", target_from: 8000, target_to: 10000, reward_from: "iPad", reward_to: "iPhone" } });
    expect(nb(u.text ?? "")).toContain("Valor: R$ 8.000,00 para R$ 10.000,00");
    expect(u.text).toContain("Prêmio: iPad para iPhone");
    const p = historyEntry({ at: ago(1), action: "goal_award_paid", by: null, details: { seller_name: "Ana", amount: 12100, note: "Pix enviado" } });
    expect(p.title).toBe("Prêmio entregue");
    expect(nb(p.text ?? "")).toBe("Ana, R$ 12.100,00 na meta\nEntrega: Pix enviado");
    expect(historyEntry({ at: ago(1), action: "goal_award_cancelled", by: null, details: { seller_name: "Ana", note: "Pediu para não receber" } }).text).toContain("Motivo: Pediu para não receber");
    expect(historyEntry({ at: ago(1), action: "goal_award_pending", by: null, details: {} }).title).toBe("Prêmio reaberto");
    expect(historyEntry({ at: ago(1), action: "goal_delete", by: null, details: { title: "Meta X", reason: "Duplicada" } }).text).toContain("Motivo: Duplicada");
    expect(historyEntry({ at: ago(1), action: "qualquer", by: null, details: {} }).title).toBe("Alteração na meta");
  });

  it("monta a lista de quem bateu para copiar", () => {
    const d = parseGoalDetail(detail({ ranking: { total: 3, items: [row({ award: paidAward }), row({ seller_id: "s2", name: "Loja do Caio", email: null, revenue: 10480.5 }), row({ seller_id: "s3", name: "Estúdio Lume", reached: false, revenue: 7000 })] } }));
    const text = nb(reachedText(d.goal, d.ranking.items));
    expect(text).toContain("Meta de novembro (meta de R$ 10.000,00, prêmio: iPhone 16 Pro)");
    expect(text).toContain("Marina Duarte <marina@exemplo.com>, R$ 12.100,00, entregue");
    expect(text).toContain("Loja do Caio, R$ 10.480,50, a entregar");
    expect(text).not.toContain("Estúdio Lume");
    expect(reachedText(d.goal, [])).toContain("Ninguém bateu a meta ainda.");
  });

  it("formata reais com centavos e nunca devolve NaN", () => {
    expect(nb(brl(10000))).toBe("R$ 10.000,00");
    expect(nb(brl(0.5))).toBe("R$ 0,50");
    expect(nb(brl(Number.NaN))).toBe("R$ 0,00");
  });
});

/* ───────── tela ───────── */

describe("Metas do admin", () => {
  it("só o administrador abre e nada é consultado sem a permissão", () => {
    wrap(<GoalsCenter isAdmin={false} />);
    expect(screen.getByText("A gestão das metas é do administrador")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("tem um cabeçalho só, diz de frente que os sellers não veem e resume no topo", async () => {
    await open();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Metas"]);
    expect(screen.getByText(/Os sellers ainda não têm tela para ver as metas/)).toBeInTheDocument();
    expect(screen.getByText("1 prêmio a entregar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nova meta" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Todas 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Inativas 1" })).toBeInTheDocument();
    expect(screen.queryByText(/no ar/i)).toBeNull();
  });

  it("filtra por situação e por nome", async () => {
    await open();
    fireEvent.click(screen.getByRole("tab", { name: "Inativas 1" }));
    expect(screen.getByRole("button", { name: "Abrir a meta Rascunho de teste" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir a meta Meta de novembro" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Todas 2" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar meta" }), { target: { value: "NOVEMBRO" } });
    expect(screen.getByRole("button", { name: "Abrir a meta Meta de novembro" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir a meta Rascunho de teste" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar meta" }), { target: { value: "nada disso" } });
    expect(screen.getByText("Nenhuma meta com esses filtros")).toBeInTheDocument();
  });

  it("mostra erro com nova tentativa quando a lista falha", async () => {
    handlers.get_admin_goals = () => ({ error: { message: "falhou" } });
    wrap(<GoalsCenter />);
    expect(await screen.findByText("Não foi possível carregar as metas.")).toBeInTheDocument();
    handlers.get_admin_goals = () => ({ data: goals(), error: null });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Abrir a meta Meta de novembro" })).toBeInTheDocument();
  });

  it("sem meta criada, convida a criar a primeira", async () => {
    handlers.get_admin_goals = () => ({ data: goals([]), error: null });
    wrap(<GoalsCenter />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar a primeira meta" }));
    expect(await screen.findByRole("dialog", { name: "Nova meta" })).toBeInTheDocument();
  });

  it("a ficha abre só com quem bateu, avisa do prêmio a entregar e mostra todos quando pedido", async () => {
    await open();
    const sheet = await openGoal("Meta de novembro");
    expect(calls("get_admin_goal_detail")[0]).toEqual({ _id: G1 });
    expect(within(sheet).getByText(/1 seller bateu a meta e ainda não tem/)).toBeInTheDocument();
    expect(within(sheet).getByText("Marina Duarte")).toBeInTheDocument();
    expect(within(sheet).getByText("Loja do Caio")).toBeInTheDocument();
    expect(within(sheet).queryByText("Estúdio Lume")).toBeNull();
    expect(within(sheet).getByText(/não credita saldo nem avisa o seller/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: /Todos com venda/ }));
    expect(within(sheet).getByText("Estúdio Lume")).toBeInTheDocument();
    expect(within(sheet).getByText("72% da meta")).toBeInTheDocument();
    expect(within(sheet).queryByRole("progressbar")).toBeNull();
  });

  it("mostra erro com nova tentativa quando o detalhe falha", async () => {
    handlers.get_admin_goal_detail = () => ({ error: { message: "falhou" } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Abrir a meta Meta de novembro" }));
    const sheet = await screen.findByRole("dialog", { name: "Meta de novembro" });
    expect(await within(sheet).findByText("Não foi possível carregar a meta.")).toBeInTheDocument();
  });

  it("cria uma meta com as datas em horário de Brasília e avisa que nasce inativa", async () => {
    handlers.admin_save_goal = () => ({ data: { id: G2 }, error: null });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Nova meta" }));
    const dlg = await screen.findByRole("dialog", { name: "Nova meta" });
    fireEvent.change(within(dlg).getByLabelText("Nome da meta"), { target: { value: "Meta de dezembro" } });
    fireEvent.change(within(dlg).getByLabelText("Valor da meta"), { target: { value: "1500000" } });
    fireEvent.change(within(dlg).getByLabelText("Início"), { target: { value: "2026-12-01T00:00" } });
    fireEvent.change(within(dlg).getByLabelText("Fim"), { target: { value: "2026-12-31T23:59" } });
    fireEvent.change(within(dlg).getByLabelText("Prêmio"), { target: { value: "AirPods" } });
    expect(within(dlg).queryByText(/Só a equipe vê/)).toBeNull();
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar meta" }));
    await waitFor(() => expect(calls("admin_save_goal")).toHaveLength(1));
    expect(calls("admin_save_goal")[0]).toMatchObject({ _id: null, _title: "Meta de dezembro", _target: 15000, _starts_at: "2026-12-01T03:00:00.000Z", _ends_at: "2027-01-01T02:59:00.000Z", _reward_title: "AirPods" });
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/inativa/)));
  });

  it("não envia a meta com dados inválidos e mostra o motivo", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Nova meta" }));
    const dlg = await screen.findByRole("dialog", { name: "Nova meta" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar meta" }));
    expect(await within(dlg).findByText(/Dê um nome à meta/)).toBeInTheDocument();
    expect(within(dlg).getByText("Informe o valor da meta.")).toBeInTheDocument();
    expect(calls("admin_save_goal")).toHaveLength(0);
  });

  it("editar o valor de uma meta que já começou pede a senha; editar só o nome, não", async () => {
    handlers.get_admin_goal_detail = () => ({ data: detailOpen(), error: null });
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar meta" }));
    let dlg = await screen.findByRole("dialog", { name: "Editar meta" });
    fireEvent.change(within(dlg).getByLabelText("Nome da meta"), { target: { value: "Meta de novembro 2" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar meta" }));
    await waitFor(() => expect(calls("admin_save_goal")).toHaveLength(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Editar meta" })).toBeNull());
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar meta" }));
    dlg = await screen.findByRole("dialog", { name: "Editar meta" });
    fireEvent.change(within(dlg).getByLabelText("Valor da meta"), { target: { value: "1200000" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar meta" }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/quem bateu a meta/);
    await waitFor(() => expect(calls("admin_save_goal")).toHaveLength(2));
    expect(calls("admin_save_goal")[1]._target).toBe(12000);
  });

  it("com prêmio registrado, valor e datas ficam travados e a tela explica", async () => {
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar meta" }));
    const dlg = await screen.findByRole("dialog", { name: "Editar meta" });
    expect(within(dlg).getByText(/já tem prêmio registrado/)).toBeInTheDocument();
    expect(within(dlg).getByLabelText("Valor da meta")).toBeDisabled();
    expect(within(dlg).getByLabelText("Início")).toBeDisabled();
  });

  it("mostra o erro do servidor ao salvar e não diz que salvou", async () => {
    handlers.admin_save_goal = () => ({ error: { message: "com prêmio registrado, o valor e as datas não mudam" } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Nova meta" }));
    const dlg = await screen.findByRole("dialog", { name: "Nova meta" });
    fireEvent.change(within(dlg).getByLabelText("Nome da meta"), { target: { value: "Meta de dezembro" } });
    fireEvent.change(within(dlg).getByLabelText("Valor da meta"), { target: { value: "100000" } });
    fireEvent.change(within(dlg).getByLabelText("Prêmio"), { target: { value: "AirPods" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar meta" }));
    expect(await within(dlg).findByText(/o valor e as datas não mudam/)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("desativa a meta ativa e ativa a inativa", async () => {
    await open();
    let sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Desativar meta" }));
    await waitFor(() => expect(calls("admin_set_goal_active")).toEqual([{ _id: G1, _active: false }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Meta desativada."));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Meta de novembro" })).toBeNull());
    sheet = await openGoal("Rascunho de teste");
    fireEvent.click(within(sheet).getByRole("button", { name: "Ativar meta" }));
    await waitFor(() => expect(calls("admin_set_goal_active")[1]).toEqual({ _id: G2, _active: true }));
  });

  it("mostra o erro do servidor se a mudança de situação falhar, sem fingir que deu certo", async () => {
    handlers.admin_set_goal_active = () => ({ error: { message: "meta não encontrada" } });
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Desativar meta" }));
    expect(await within(sheet).findByText("Meta não encontrada.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("a meta ativa não pode ser apagada e o motivo aparece", async () => {
    await open();
    const sheet = await openGoal("Meta de novembro");
    openMenu("Mais ações da meta", sheet);
    await pick("Apagar meta");
    expect(await within(sheet).findByText(/Desative a meta antes de apagar/)).toBeInTheDocument();
    expect(askReason).not.toHaveBeenCalled();
  });

  it("meta inativa com prêmios registrados não pode ser apagada", async () => {
    handlers.get_admin_goal_detail = () => ({ data: detailDraft({ ranking: { total: 1, items: [row({ award: paidAward })] } }), error: null });
    await open();
    const sheet = await openGoal("Rascunho de teste");
    openMenu("Mais ações da meta", sheet);
    await pick("Apagar meta");
    expect(await within(sheet).findByText(/mantenha inativa em vez de apagar/)).toBeInTheDocument();
  });

  it("apagar pede o motivo (até 300), depois a senha, tira a meta da lista e não relê o que sumiu", async () => {
    askReason.mockResolvedValue("Meta criada por engano");
    await open();
    const sheet = await openGoal("Rascunho de teste");
    const reads = calls("get_admin_goal_detail").length;
    handlers.get_admin_goals = () => ({ data: goals([item()]), error: null });
    openMenu("Mais ações da meta", sheet);
    await pick("Apagar meta");
    await waitFor(() => expect(calls("admin_delete_goal")).toEqual([{ _id: G2, _reason: "Meta criada por engano" }]));
    expect(askReason.mock.calls[0][0]).toMatchObject({ minLength: 5, maxLength: 300, tone: "danger" });
    expect(confirmSpy.mock.calls[0][0]).toMatch(/Apagar “Rascunho de teste”/);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Abrir a meta Rascunho de teste" })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rascunho de teste" })).toBeNull());
    expect(calls("get_admin_goal_detail").length).toBe(reads);
  });

  it("não apaga se a pessoa cancelar o motivo", async () => {
    askReason.mockResolvedValue(null);
    await open();
    const sheet = await openGoal("Rascunho de teste");
    openMenu("Mais ações da meta", sheet);
    await pick("Apagar meta");
    await waitFor(() => expect(askReason).toHaveBeenCalled());
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls("admin_delete_goal")).toHaveLength(0);
  });

  it("marca o prêmio como entregue pedindo como foi entregue e a senha, com a frase da entrega", async () => {
    askReason.mockResolvedValue("Pix enviado em 25/11");
    await open();
    const sheet = await openGoal("Meta de novembro");
    expect(within(sheet).queryByRole("button", { name: /Marina Duarte/ })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Marcar como entregue: Loja do Caio" }));
    await waitFor(() => expect(calls("admin_set_goal_award")).toHaveLength(1));
    expect(askReason.mock.calls[0][0]).toMatchObject({ label: "Como foi entregue", minLength: 5, maxLength: 300 });
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Marcar como entregue o prêmio “iPhone 16 Pro” de Loja do Caio/);
    expect(calls("admin_set_goal_award")[0]).toEqual({ _goal_id: G1, _seller_id: "s2", _status: "paid", _note: "Pix enviado em 25/11" });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Prêmio marcado como entregue."));
  });

  it("cancela o prêmio pelo menu da linha como ação de risco", async () => {
    askReason.mockResolvedValue("Pediu para não receber");
    await open();
    const sheet = await openGoal("Meta de novembro");
    openMenu("Mais ações de Loja do Caio", sheet);
    await pick("Não vai receber");
    await waitFor(() => expect(calls("admin_set_goal_award")).toHaveLength(1));
    expect(askReason.mock.calls[0][0].tone).toBe("danger");
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Cancelar o prêmio/);
    expect(calls("admin_set_goal_award")[0]._status).toBe("cancelled");
  });

  it("reabre um prêmio cancelado", async () => {
    askReason.mockResolvedValue("O seller voltou atrás");
    handlers.get_admin_goal_detail = () => ({ data: detail({ ranking: { total: 1, items: [row({ award: { ...paidAward, status: "cancelled", paid_at: null } })] } }), error: null });
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Reabrir: Marina Duarte" }));
    await waitFor(() => expect(calls("admin_set_goal_award")).toHaveLength(1));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/^Reabrir o prêmio/);
    expect(calls("admin_set_goal_award")[0]._status).toBe("pending");
  });

  it("não registra nada se a pessoa desistir do motivo", async () => {
    askReason.mockResolvedValue(null);
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Marcar como entregue: Loja do Caio" }));
    await waitFor(() => expect(askReason).toHaveBeenCalled());
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls("admin_set_goal_award")).toHaveLength(0);
  });

  it("mostra o erro do servidor ao registrar o prêmio e não diz que registrou", async () => {
    askReason.mockResolvedValue("Pix enviado");
    handlers.admin_set_goal_award = () => ({ error: { message: "este seller está abaixo da meta" } });
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Marcar como entregue: Loja do Caio" }));
    expect(await within(sheet).findByText("Este seller está abaixo da meta.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("copia a lista de quem bateu", async () => {
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Copiar quem bateu" }));
    expect(copySpy).toHaveBeenCalledTimes(1);
    expect(nb(copySpy.mock.calls[0][0])).toContain("Loja do Caio <caio@exemplo.com>, R$ 10.480,50, a entregar");
  });

  it("sem ninguém pontuando, a ficha diz isso", async () => {
    await open();
    const sheet = await openGoal("Rascunho de teste");
    expect(within(sheet).getByText(/Ninguém pontuou ainda/)).toBeInTheDocument();
  });

  it("histórico da meta carrega mais pelo servidor quando há mais de 40", async () => {
    handlers.get_admin_goal_detail = () => ({ data: detail({ history_has_more: true }), error: null });
    handlers.get_admin_goal_history = (a) => ({
      data: a._before
        ? { items: [{ id: "h9", at: ago(24 * 90), action: "goal_create", by: "Admin", details: { title: "Meta antiga" } }], has_more: false, next: null }
        : { items: [{ id: "h1", at: ago(24 * 2), action: "goal_activate", by: "Admin", details: {} }], has_more: true, next: { before: ago(24 * 2), before_id: "h1" } },
      error: null,
    });
    await open();
    const sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("tab", { name: "Histórico" }));
    fireEvent.click(await within(sheet).findByRole("button", { name: "Carregar mais" }));
    await waitFor(() => expect(calls("get_admin_goal_history")[0]).toEqual({ _goal_id: G1, _before: null, _before_id: null, _limit: 43 }));
    fireEvent.click(await within(sheet).findByRole("button", { name: "Carregar mais" }));
    await waitFor(() => expect(calls("get_admin_goal_history")[1]).toMatchObject({ _goal_id: G1, _before_id: "h1", _limit: 40 }));
    expect(await within(sheet).findByText("Meta criada")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Carregar mais" })).toBeNull();
    expect(parseGoalDetail(detail()).history_has_more).toBeNull();
  });

  it("mostra o histórico da meta, e explica quando não há nada", async () => {
    await open();
    let sheet = await openGoal("Meta de novembro");
    fireEvent.click(within(sheet).getByRole("tab", { name: "Histórico" }));
    expect(await within(sheet).findByText("Prêmio entregue")).toBeInTheDocument();
    expect(within(sheet).getByText("Meta ativada")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Meta de novembro" })).toBeNull());
    sheet = await openGoal("Rascunho de teste");
    fireEvent.click(within(sheet).getByRole("tab", { name: "Histórico" }));
    expect(within(sheet).getByText(/Nenhuma alteração registrada/)).toBeInTheDocument();
  });
});
