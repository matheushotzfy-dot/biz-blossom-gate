import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const bucket = vi.hoisted(() => ({
  createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://assinado.exemplo.com/${p}` }, error: null }),
  upload: vi.fn(async () => ({ error: null })), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/race-assets/${p}` } }),
  list: vi.fn(async () => ({ data: [], error: null })), remove: vi.fn(async (_paths: string[]) => ({ error: null as null })),
}));
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = () => ch; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({}), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() }, storage: { from: () => bucket } } };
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
import RaceCenter from "@/features/admin-race/RaceCenter";
import { parseHistoryPage } from "@/features/admin-race/historyPages";
import {
  assetPath, entryErrors, raceDates, timeLeft, matchesView, fromSpInput, heroStatus, historyEntry, holdersFor, imageProblem, parseRaceDetail, parseRaces, phaseLine, phaseOf, prizeErrors, prizeHolders,
  prizeNeedsPassword, raceErrors, raceNeedsPassword, raceTag, toSpInput, winnersText, type BoardRow, type PrizeItem, type RaceForm,
} from "@/features/admin-race/raceModel";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const R1 = "aaaaaaaa-0000-4000-8000-000000000001";
const R2 = "aaaaaaaa-0000-4000-8000-000000000002";

const race = (over: Record<string, unknown> = {}) => ({
  id: R1, title: "Corrida Hotzfy", description: "Quem faturar mais leva.", starts_at: ago(24 * 100), ends_at: ago(24 * 3), is_active: true, is_live: true,
  banner_url: null, logo_url: null, created_at: ago(24 * 110), prizes: 4, entries: 2, fictional: 1, participants: 2, revenue_cents: 1_284_000, sales: 31, ...over,
});
const races = (items: unknown[] = [race(), race({ id: R2, title: "Corrida de Dezembro", starts_at: ago(-24 * 12), ends_at: ago(-24 * 42), is_active: false, is_live: false, prizes: 0, entries: 0, fictional: 0, participants: 0, revenue_cents: 0, sales: 0 })]) => ({
  items, live_id: (items as Array<{ id: string; is_live: boolean }>).find((r) => r.is_live)?.id ?? null, generated_at: ago(0),
});
const prize = (over: Record<string, unknown> = {}) => ({ id: "pz1", title: "MacBook Air", description: "", image_url: null, kind: "place", position: 1, goal_cents: 0, sort_order: 0, ...over });
const board = () => [
  { rank: 1, seller_id: null, name: "Bryan G.", revenue_cents: 87_500_000, sales_count: 912, is_manual: true, has_account: false, email: null },
  { rank: 2, seller_id: "s1", name: "Marina Duarte", revenue_cents: 824_000, sales_count: 19, is_manual: false, has_account: true, email: "marina@exemplo.com" },
  { rank: 3, seller_id: "s2", name: "Loja do Caio", revenue_cents: 460_000, sales_count: 12, is_manual: false, has_account: true, email: "caio@exemplo.com" },
];
const entry = (over: Record<string, unknown> = {}) => ({ id: "e1", seller_id: null, display_name: "Bryan G.", avatar_url: null, revenue_cents: 87_500_000, sales_count: 912, updated_at: ago(24 * 90), seller: null, real_revenue_cents: 0, real_sales: 0, ...over });
const detail = (over: Record<string, unknown> = {}) => ({
  race: race(), live_title: "Corrida Hotzfy", totals: { participants: 2, revenue_cents: 1_284_000, sales: 31 },
  prizes: [prize(), prize({ id: "pz2", title: "iPhone", position: 2, sort_order: 1 }), prize({ id: "pz3", title: "Kit de boas-vindas", kind: "goal", position: null, goal_cents: 500_000, sort_order: 2 })],
  entries: [entry()], board: board(),
  history: [{ at: ago(24 * 50), action: "race_entry_create", by: "Admin", details: { name: "Bryan G.", linked: false, revenue_cents: 87_500_000, sales_count: 912, reason: "Demonstração do lançamento" } }, { at: ago(24 * 100), action: "race_activate", by: "Admin", details: {} }],
  generated_at: ago(0), ...over,
});
const detailDec = () => detail({
  race: race({ id: R2, title: "Corrida de Dezembro", starts_at: ago(-24 * 12), ends_at: ago(-24 * 42), is_active: false, is_live: false }),
  totals: { participants: 0, revenue_cents: 0, sales: 0 }, prizes: [], entries: [], board: [], history: [],
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  rpc.mockReset(); askReason.mockReset(); askConfirm.mockReset(); confirmSpy.mockReset(); copySpy.mockReset(); bucket.remove.mockClear(); bucket.upload.mockClear();
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_races = () => ({ data: races(), error: null });
  handlers.get_admin_race_detail = (a) => ({ data: a._id === R2 ? detailDec() : detail(), error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { id: R1 }, error: null }));
});

const open = async () => { wrap(<RaceCenter />); await screen.findByRole("button", { name: "Abrir a corrida Corrida Hotzfy" }); };
const openRace = async (title: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Abrir a corrida ${title}` }));
  const sheet = await screen.findByRole("dialog", { name: title });
  await within(sheet).findByRole("tab", { name: /^Ranking/ });
  return sheet;
};
const tab = (sheet: HTMLElement, name: RegExp) => fireEvent.click(within(sheet).getByRole("tab", { name }));
const openMenu = (name: string, scope: HTMLElement = document.body) => fireEvent.keyDown(within(scope).getByRole("button", { name }), { key: "Enter" });
const pick = async (name: string) => fireEvent.click(await screen.findByRole("menuitem", { name }));

/* ───────── modelo ───────── */

describe("modelo das corridas do admin", () => {
  it("lê a lista e o detalhe com tolerância e recusa o que não vem do servidor", () => {
    const l = parseRaces({ items: [race({ revenue_cents: "100", banner_url: "  " }), "lixo"], live_id: R1 });
    expect(l.items).toHaveLength(1);
    expect(l.items[0].revenue_cents).toBe(100);
    expect(l.items[0].banner_url).toBeNull();
    expect(() => parseRaces(null)).toThrow("Resposta inesperada");
    expect(() => parseRaceDetail({})).toThrow("Resposta inesperada");
    const d = parseRaceDetail(detail({ prizes: [prize({ kind: "qualquer", position: 0 })] }));
    expect(d.prizes[0].kind).toBe("goal");
    expect(d.race.prizes).toBe(1);
    expect(d.race.fictional).toBe(1);
  });

  it("separa início, andamento e fim e descreve a situação", () => {
    const now = Date.now();
    expect(phaseOf({ starts_at: ago(-5), ends_at: ago(-50) }, now)).toBe("upcoming");
    expect(phaseOf({ starts_at: ago(5), ends_at: ago(-50) }, now)).toBe("running");
    expect(phaseOf({ starts_at: ago(50), ends_at: ago(5) }, now)).toBe("ended");
    expect(phaseLine({ starts_at: ago(5), ends_at: ago(-24 * 12) }, now)).toBe("Termina em 12 dias");
    expect(phaseLine({ starts_at: ago(-30), ends_at: ago(-60) }, now)).toBe("Começa em 30 horas");
    expect(phaseLine({ starts_at: ago(50), ends_at: ago(5) }, now)).toMatch(/^Terminou em /);
  });

  it("rotula a corrida pela situação para os sellers", () => {
    const now = Date.now();
    expect(raceTag({ is_live: false, starts_at: ago(5), ends_at: ago(-5) }, now)).toEqual({ label: "Oculta", tone: "neutral" });
    expect(raceTag({ is_live: true, starts_at: ago(5), ends_at: ago(-5) }, now).tone).toBe("good");
    expect(raceTag({ is_live: true, starts_at: ago(5), ends_at: ago(-5) }, now).label).toBe("No ar");
    expect(raceTag({ is_live: true, starts_at: ago(-5), ends_at: ago(-50) }, now).label).toBe("Agendada");
    expect(raceTag({ is_live: true, starts_at: ago(50), ends_at: ago(5) }, now)).toEqual({ label: "Encerrada, visível", tone: "warn" });
  });

  it("separa as abas por fase, sem que uma corrida caia em duas, e diz quanto falta", () => {
    const now = Date.now();
    const hiddenEnded = { starts_at: ago(50), ends_at: ago(5) };
    expect((["running", "upcoming", "ended"] as const).filter((v) => matchesView(hiddenEnded, v, now))).toEqual(["ended"]);
    expect(matchesView(hiddenEnded, "all", now)).toBe(true);
    expect(timeLeft({ starts_at: ago(5), ends_at: ago(-24 * 30) }, now).value).toBe("30 dias");
    expect(timeLeft({ starts_at: ago(50), ends_at: ago(5) }, now)).toMatchObject({ value: "Encerrada", tone: "warn" });
  });

  it("devolve as datas que a pessoa não mexeu com o instante exato de antes", () => {
    const race = { starts_at: "2026-07-14T15:42:17.123456+00:00", ends_at: "2026-08-13T15:42:17.123456+00:00" };
    const same = { starts: toSpInput(race.starts_at), ends: toSpInput(race.ends_at) };
    expect(raceDates(race, same)).toEqual({ starts: race.starts_at, ends: race.ends_at });
    expect(raceDates(race, { ...same, ends: "2026-08-20T00:00" })).toEqual({ starts: race.starts_at, ends: "2026-08-20T03:00:00.000Z" });
    expect(raceDates(null, { starts: "2026-12-01T00:00", ends: "2026-12-31T00:00" })).toEqual({ starts: "2026-12-01T03:00:00.000Z", ends: "2026-12-31T03:00:00.000Z" });
    expect(raceNeedsPassword(race, same, Date.parse("2026-08-01T00:00:00Z"))).toBe(false);
  });

  it("trata as datas no horário de Brasília", () => {
    expect(fromSpInput("2026-11-25T00:00")).toBe("2026-11-25T03:00:00.000Z");
    expect(toSpInput("2026-11-25T03:00:00.000Z")).toBe("2026-11-25T00:00");
    expect(toSpInput("2026-11-25T02:59:00.000Z")).toBe("2026-11-24T23:59");
    expect(fromSpInput("2026-11-25")).toBeNull();
    expect(fromSpInput("")).toBeNull();
    expect(toSpInput("lixo")).toBe("");
  });

  it("valida a corrida como o servidor", () => {
    const ok: RaceForm = { title: "Corrida de verão", description: "", starts: "2026-12-01T00:00", ends: "2026-12-31T23:59", banner_url: "", logo_url: "" };
    expect(raceErrors(ok)).toEqual({});
    expect(raceErrors({ ...ok, title: "  ab " }).title).toMatch(/3 a 80/);
    expect(raceErrors({ ...ok, description: "x".repeat(501) }).description).toMatch(/500/);
    expect(raceErrors({ ...ok, starts: "" }).starts).toBe("Informe o início.");
    expect(raceErrors({ ...ok, ends: "2026-12-01T00:00" }).ends).toMatch(/depois do início/);
    expect(raceErrors({ ...ok, ends: "2028-12-31T23:59" }).ends).toMatch(/400 dias/);
  });

  it("pede senha só quando mexer nas datas de uma corrida que já começou", () => {
    const started = { starts_at: "2026-11-01T03:00:00.000Z", ends_at: "2026-12-01T03:00:00.000Z" };
    const same = { starts: "2026-11-01T00:00", ends: "2026-12-01T00:00" };
    expect(raceNeedsPassword(started, same, Date.parse("2026-11-10T00:00:00Z"))).toBe(false);
    expect(raceNeedsPassword(started, { ...same, ends: "2026-12-15T00:00" }, Date.parse("2026-11-10T00:00:00Z"))).toBe(true);
    expect(raceNeedsPassword(started, { ...same, ends: "2026-12-15T00:00" }, Date.parse("2026-10-10T00:00:00Z"))).toBe(false);
    expect(raceNeedsPassword(null, same)).toBe(false);
  });

  it("valida o prêmio, a colocação repetida e a meta", () => {
    const f = { title: "MacBook", description: "", kind: "place" as const, position: "1", goal: "", image_url: "" };
    expect(prizeErrors(f, [2, 3])).toEqual({});
    expect(prizeErrors(f, [1]).position).toMatch(/1º lugar já tem/);
    expect(prizeErrors({ ...f, position: "0" }, []).position).toMatch(/1º a 100º/);
    expect(prizeErrors({ ...f, position: "abc" }, []).position).toBeTruthy();
    expect(prizeErrors({ ...f, title: "x" }, []).title).toBeTruthy();
    expect(prizeErrors({ ...f, kind: "goal", goal: "" }, []).goal).toMatch(/meta/);
    expect(prizeErrors({ ...f, kind: "goal", goal: "5.000,00" }, [])).toEqual({});
    expect(prizeErrors({ ...f, image_url: "javascript:alert(1)" }, []).image_url).toMatch(/http/);
  });

  it("o prêmio de corrida em andamento pede senha ao criar e ao mudar colocação ou meta", () => {
    const f = { title: "iPhone", description: "", kind: "place" as const, position: "2", goal: "", image_url: "" };
    const p = parseRaceDetail(detail()).prizes[1];
    expect(prizeNeedsPassword(false, null, f)).toBe(false);
    expect(prizeNeedsPassword(true, null, f)).toBe(true);
    expect(prizeNeedsPassword(true, p, f)).toBe(false);
    expect(prizeNeedsPassword(true, p, { ...f, title: "iPhone 16" })).toBe(false);
    expect(prizeNeedsPassword(true, p, { ...f, position: "3" })).toBe(true);
    expect(prizeNeedsPassword(true, p, { ...f, kind: "goal", goal: "100,00" })).toBe(true);
  });

  it("exige motivo e, para quem não tem conta, o nome", () => {
    const f = { mode: "fictional" as const, name: "Bryan G.", revenue: "100,00", sales: "3", reason: "Demonstração" };
    expect(entryErrors(f, true, false)).toEqual({});
    expect(entryErrors({ ...f, reason: "curto" }, true, false).reason).toBeUndefined();
    expect(entryErrors({ ...f, reason: "  ab " }, true, false).reason).toMatch(/motivo/i);
    expect(entryErrors({ ...f, name: "" }, true, false).name).toBeTruthy();
    expect(entryErrors({ ...f, mode: "account", name: "" }, true, false).seller).toBe("Escolha o seller.");
    expect(entryErrors({ ...f, mode: "account", name: "" }, true, true).name).toBeUndefined();
    expect(entryErrors({ ...f, sales: "1,5" }, true, false).sales).toBeTruthy();
    expect(entryErrors({ ...f, revenue: "" }, true, false).revenue).toMatch(/Informe o faturamento/);
    expect(entryErrors({ ...f, mode: "account", name: "" }, true, true, true).seller).toMatch(/já tem valor fixo/);
  });

  it("descobre quem leva cada prêmio pelo ranking", () => {
    const b = board() as BoardRow[];
    const [p1, p2, p3] = parseRaceDetail(detail({ prizes: [prize(), prize({ id: "pz9", title: "Terceiro", position: 9 }), prize({ id: "pz3", kind: "goal", position: null, goal_cents: 500_000 })] })).prizes as PrizeItem[];
    expect(holdersFor(p1, b).map((h) => h.name)).toEqual(["Bryan G."]);
    expect(holdersFor(p2, b)).toEqual([]);
    expect(holdersFor(p3, b).map((h) => h.rank)).toEqual([1, 2]);
    const text = winnersText("Corrida", prizeHolders([p1, p2, p3], b));
    expect(text).toContain("1º lugar: MacBook Air");
    expect(text).toContain("Bryan G. (sem conta)");
    expect(text).toContain("ninguém ainda");
    expect(text).toContain("marina@exemplo.com");
    expect(text).not.toContain("100 primeiros");
    expect(winnersText("Corrida", prizeHolders([p3], b), true)).toContain("fora deles não está nesta lista");
  });

  it("lê goal_winners, board_total e history_has_more; sem as chaves, fica nulo", () => {
    const d = parseRaceDetail(detail({ board_total: "250", history_has_more: true, goal_winners: [{ prize_id: "pz3", total: 1, truncated: false, winners: [board()[2]] }, { total: 3 }, "x"] }));
    expect(d.board_total).toBe(250);
    expect(d.history_has_more).toBe(true);
    expect(Object.keys(d.goal_winners ?? {})).toEqual(["pz3"]);
    const goal = d.prizes.find((p) => p.id === "pz3") as PrizeItem;
    const r = prizeHolders([goal], d.board, d.goal_winners)[0];
    expect(r.holders.map((h) => h.name)).toEqual(["Loja do Caio"]);
    expect(r.partial).toBe(false);
    const old = parseRaceDetail(detail());
    expect(old.goal_winners).toBeNull();
    expect(old.board_total).toBeNull();
    expect(old.history_has_more).toBeNull();
  });

  it("página do histórico sem cursor não promete mais", () => {
    expect(parseHistoryPage({ items: [{ at: ago(1), action: "race_activate" }], has_more: true, next: null }).has_more).toBe(false);
    expect(parseHistoryPage({ items: [], has_more: true, next: { before: ago(1), before_id: "h1" } })).toMatchObject({ has_more: true, next: { before_id: "h1" } });
    expect(() => parseHistoryPage({ has_more: true })).toThrow("Resposta inesperada");
  });

  it("conta o histórico em português", () => {
    expect(historyEntry({ at: ago(1), action: "race_activate", by: null, details: {} }).title).toBe("Colocada no ar");
    expect(historyEntry({ at: ago(1), action: "race_deactivate", by: null, details: { replaced_by: R2 } }).text).toMatch(/Outra corrida/);
    const e = historyEntry({ at: ago(1), action: "race_entry_update", by: null, details: { name: "Bryan", revenue_from: 1000, revenue_to: 5000, reason: "Corrigido" } });
    expect(e.title).toBe("Valor fixo alterado");
    expect(e.text).toContain("Motivo: Corrigido");
    expect(historyEntry({ at: ago(1), action: "qualquer", by: null, details: {} }).title).toBe("Alteração na corrida");
  });

  it("reconhece só imagens do bucket e barra arquivo errado", () => {
    expect(assetPath(`https://x.supabase.co/storage/v1/object/public/race-assets/${R1}/banner-1.png?t=1`)).toBe(`${R1}/banner-1.png`);
    expect(assetPath("https://exemplo.com/foto.png")).toBeNull();
    expect(assetPath(null)).toBeNull();
    expect(imageProblem({ type: "image/svg+xml", size: 10 })).toMatch(/PNG, JPG/);
    expect(imageProblem({ type: "image/png", size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
    expect(imageProblem({ type: "image/webp", size: 1000 })).toBeNull();
  });

  it("resume a corrida no topo", () => {
    expect(heroStatus(undefined, true)?.tone).toBe("bad");
    expect(heroStatus(undefined, false)).toBeNull();
    expect(heroStatus(parseRaces(races([])), false)?.label).toBe("Nenhuma corrida criada");
    expect(heroStatus(parseRaces(races([race({ is_live: false })])), false)?.label).toBe("Nenhuma corrida no ar");
    expect(heroStatus(parseRaces(races()), false)?.tone).toBe("warn");
    expect(heroStatus(parseRaces(races([race({ ends_at: ago(-24 * 5) })])), false)?.tone).toBe("good");
  });
});

/* ───────── tela ───────── */

describe("Corridas do admin", () => {
  it("só o administrador abre e nada é consultado sem a permissão", () => {
    wrap(<RaceCenter isAdmin={false} />);
    expect(screen.getByText("A gestão das corridas é do administrador")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("tem um cabeçalho só, a ação principal no topo, os números da corrida no ar e a tabela", async () => {
    await open();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Corridas"]);
    expect(screen.getByText("A corrida no ar já terminou")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nova corrida" })).toBeInTheDocument();
    expect(screen.getByText("Tempo restante")).toBeInTheDocument();
    expect(screen.getByText("Encerrada")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Todas 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Agendadas 1" })).toBeInTheDocument();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getAllByText("Encerrada, visível").length).toBeGreaterThan(0);
    expect(within(rows[1]).getByText("1 sem conta")).toBeInTheDocument();
  });

  it("a lista relê sozinha a cada minuto", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open();
      const before = calls("get_admin_races").length;
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(calls("get_admin_races").length).toBeGreaterThan(before);
    } finally { vi.useRealTimers(); }
  });

  it("filtra por fase e por nome", async () => {
    await open();
    fireEvent.click(screen.getByRole("tab", { name: "Agendadas 1" }));
    expect(screen.getByRole("button", { name: "Abrir a corrida Corrida de Dezembro" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir a corrida Corrida Hotzfy" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Todas 2" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar corrida" }), { target: { value: "hotzfy" } });
    expect(screen.queryByRole("button", { name: "Abrir a corrida Corrida de Dezembro" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar corrida" }), { target: { value: "nada" } });
    expect(screen.getByText("Nenhuma corrida com esses filtros")).toBeInTheDocument();
  });

  it("mostra erro com nova tentativa quando a lista falha", async () => {
    handlers.get_admin_races = () => ({ error: { message: "falhou" } });
    wrap(<RaceCenter />);
    expect(await screen.findByText("Não foi possível carregar as corridas.")).toBeInTheDocument();
    handlers.get_admin_races = () => ({ data: races(), error: null });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Abrir a corrida Corrida Hotzfy" })).toBeInTheDocument();
  });

  it("sem corrida criada, convida a criar a primeira", async () => {
    handlers.get_admin_races = () => ({ data: races([]), error: null });
    wrap(<RaceCenter />);
    fireEvent.click(await screen.findByRole("button", { name: "Criar a primeira corrida" }));
    expect(await screen.findByRole("dialog", { name: "Nova corrida" })).toBeInTheDocument();
  });

  it("a ficha mostra a corrida, os avisos e o ranking com valores exatos", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    expect(calls("get_admin_race_detail")[0]._id).toBe(R1);
    expect(within(sheet).getByText(/continua visível para os sellers/)).toBeInTheDocument();
    expect(within(sheet).getByText(/1 participante sem conta aparece/)).toBeInTheDocument();
    expect(within(sheet).getAllByText(/R\$\s875\.000,00/).length).toBeGreaterThan(0);
    expect(within(sheet).getByText("marina@exemplo.com")).toBeInTheDocument();
    expect(within(sheet).getByRole("tab", { name: "Ranking 3" })).toBeInTheDocument();
    expect(within(sheet).getByRole("tab", { name: "Prêmios 3" })).toBeInTheDocument();
  });

  it("mostra erro com nova tentativa quando o detalhe de uma corrida falha", async () => {
    handlers.get_admin_race_detail = () => ({ error: { message: "falhou" } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Abrir a corrida Corrida de Dezembro" }));
    const sheet = await screen.findByRole("dialog", { name: "Corrida de Dezembro" });
    expect(await within(sheet).findByText("Não foi possível carregar a corrida.")).toBeInTheDocument();
  });

  it("cria uma corrida com as datas em horário de Brasília e avisa que nasce oculta", async () => {
    handlers.admin_save_race = () => ({ data: { id: R2 }, error: null });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Nova corrida" }));
    const dlg = await screen.findByRole("dialog", { name: "Nova corrida" });
    fireEvent.change(within(dlg).getByLabelText("Nome da corrida"), { target: { value: "Corrida de verão" } });
    fireEvent.change(within(dlg).getByLabelText("Início"), { target: { value: "2026-12-01T00:00" } });
    fireEvent.change(within(dlg).getByLabelText("Fim"), { target: { value: "2026-12-31T23:59" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar corrida" }));
    await waitFor(() => expect(calls("admin_save_race")).toHaveLength(1));
    expect(calls("admin_save_race")[0]).toMatchObject({ _id: null, _title: "Corrida de verão", _starts_at: "2026-12-01T03:00:00.000Z", _ends_at: "2027-01-01T02:59:00.000Z" });
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/oculta/)));
  });

  it("não envia a corrida com dados inválidos e mostra o motivo", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Nova corrida" }));
    const dlg = await screen.findByRole("dialog", { name: "Nova corrida" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar corrida" }));
    expect(await within(dlg).findByText(/Dê um nome à corrida/)).toBeInTheDocument();
    expect(calls("admin_save_race")).toHaveLength(0);
  });

  it("editar só o nome não pede senha e devolve as datas exatas de antes (com segundos)", async () => {
    const d = detail({ race: race({ starts_at: "2026-07-14T15:42:17.123456+00:00", ends_at: "2026-08-13T15:42:17.123456+00:00" }) });
    handlers.get_admin_race_detail = () => ({ data: d, error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar corrida" }));
    const dlg = await screen.findByRole("dialog", { name: "Editar corrida" });
    expect(within(dlg).queryByText("Banner")).toBeNull();
    fireEvent.change(within(dlg).getByLabelText("Nome da corrida"), { target: { value: "Temporada Premium" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar corrida" }));
    await waitFor(() => expect(calls("admin_save_race")).toHaveLength(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls("admin_save_race")[0]).toMatchObject({ _id: R1, _title: "Temporada Premium", _starts_at: "2026-07-14T15:42:17.123456+00:00", _ends_at: "2026-08-13T15:42:17.123456+00:00" });
  });

  it("editar as datas de uma corrida que já começou pede a senha", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar corrida" }));
    const dlg = await screen.findByRole("dialog", { name: "Editar corrida" });
    fireEvent.change(within(dlg).getByLabelText("Fim"), { target: { value: "2027-01-10T12:00" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar corrida" }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/quem vence/);
    await waitFor(() => expect(calls("admin_save_race")).toHaveLength(1));
    expect(calls("admin_save_race")[0]._ends_at).toBe("2027-01-10T15:00:00.000Z");
  });

  it("logo enviado e não salvo sai do bucket ao cancelar; o trocado sai depois de salvar", async () => {
    const old = `https://x.supabase.co/storage/v1/object/public/race-assets/${R1}/logo-1-antigo.png`;
    handlers.get_admin_race_detail = () => ({ data: detail({ race: race({ logo_url: old }) }), error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    const file = () => new File(["x"], "logo.png", { type: "image/png" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar corrida" }));
    let dlg = await screen.findByRole("dialog", { name: "Editar corrida" });
    fireEvent.change(within(dlg).getByLabelText("Enviar imagem: Logo"), { target: { files: [file()] } });
    await waitFor(() => expect(bucket.upload).toHaveBeenCalledTimes(1));
    await within(dlg).findByRole("button", { name: "Remover" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(bucket.remove).toHaveBeenCalledTimes(1));
    expect(bucket.remove.mock.calls[0][0]).toEqual([expect.stringMatching(new RegExp(`^${R1}/logo-\\d+-logo\\.png$`))]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Editar corrida" })).toBeNull());
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar corrida" }));
    dlg = await screen.findByRole("dialog", { name: "Editar corrida" });
    fireEvent.change(within(dlg).getByLabelText("Enviar imagem: Logo"), { target: { files: [file()] } });
    await waitFor(() => expect(bucket.upload).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(dlg).getByRole("button", { name: "Salvar corrida" })).toBeEnabled());
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar corrida" }));
    await waitFor(() => expect(calls("admin_save_race")).toHaveLength(1));
    expect(String(calls("admin_save_race")[0]._logo_url)).toMatch(/logo-\d+-logo\.png$/);
    await waitFor(() => expect(bucket.remove).toHaveBeenCalledTimes(2));
    expect(bucket.remove.mock.calls[1][0]).toEqual([`${R1}/logo-1-antigo.png`]);
  });

  it("tira a corrida do ar depois de confirmar, e não tira se a pessoa desistir", async () => {
    askConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    fireEvent.click(within(sheet).getByRole("button", { name: "Tirar do ar" }));
    await waitFor(() => expect(askConfirm).toHaveBeenCalledTimes(1));
    expect(calls("admin_set_race_active")).toHaveLength(0);
    fireEvent.click(within(sheet).getByRole("button", { name: "Tirar do ar" }));
    await waitFor(() => expect(calls("admin_set_race_active")).toEqual([{ _id: R1, _active: false, _replace: false }]));
    expect(askConfirm.mock.calls[1][0].description).toMatch(/dá para colocar no ar de novo/);
  });

  it("colocar outra corrida no ar avisa que a atual sai e pede a troca explícita", async () => {
    askConfirm.mockResolvedValue(true);
    await open();
    const sheet = await openRace("Corrida de Dezembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Colocar no ar" }));
    await waitFor(() => expect(calls("admin_set_race_active")).toEqual([{ _id: R2, _active: true, _replace: true }]));
    const opts = askConfirm.mock.calls[0][0];
    expect(opts.title).toMatch(/Trocar a corrida no ar/);
    expect(opts.description).toMatch(/“Corrida Hotzfy”/);
    expect(opts.description).toMatch(/ainda não tem prêmios/);
  });

  it("mostra o erro do servidor se a troca falhar, sem fingir que deu certo", async () => {
    askConfirm.mockResolvedValue(true);
    handlers.admin_set_race_active = () => ({ error: { message: "já existe uma corrida no ar" } });
    await open();
    const sheet = await openRace("Corrida de Dezembro");
    fireEvent.click(within(sheet).getByRole("button", { name: "Colocar no ar" }));
    expect(await within(sheet).findByText("Já existe uma corrida no ar.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("a corrida no ar e a com vendas reais não podem ser apagadas, e o motivo aparece", async () => {
    await open();
    let sheet = await openRace("Corrida Hotzfy");
    openMenu("Mais ações da corrida", sheet);
    await pick("Apagar corrida");
    expect(await within(sheet).findByText(/Tire a corrida do ar antes de apagar/)).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Corrida Hotzfy" })).toBeNull());
    handlers.get_admin_race_detail = () => ({ data: detail({ race: race({ id: R2, title: "Corrida de Dezembro", is_active: false, is_live: false }) }), error: null });
    sheet = await openRace("Corrida de Dezembro");
    openMenu("Mais ações da corrida", sheet);
    await pick("Apagar corrida");
    expect(await within(sheet).findByText(/31 vendas reais no período: oculte em vez de apagar/)).toBeInTheDocument();
  });

  it("apagar uma corrida oculta pede a senha, tira da lista e não relê o que sumiu", async () => {
    await open();
    const sheet = await openRace("Corrida de Dezembro");
    const reads = calls("get_admin_race_detail").length;
    handlers.get_admin_races = () => ({ data: races([race()]), error: null });
    openMenu("Mais ações da corrida", sheet);
    await pick("Apagar corrida");
    await waitFor(() => expect(calls("admin_delete_race")).toEqual([{ _id: R2 }]));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/não pode ser desfeito/);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/foi apagada/)));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Abrir a corrida Corrida de Dezembro" })).toBeNull());
    expect(calls("get_admin_race_detail").length).toBe(reads);
  });

  it("adiciona alguém sem conta ao ranking com motivo e senha", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Valores fixos/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Novo valor fixo" }));
    const dlg = await screen.findByRole("dialog", { name: "Novo valor fixo" });
    fireEvent.click(within(dlg).getByRole("radio", { name: /Alguém sem conta/ }));
    expect(within(dlg).getByText(/como se fosse real/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Adicionar ao ranking" }));
    expect(await within(dlg).findByText(/Explique o motivo/)).toBeInTheDocument();
    expect(within(dlg).getByText(/Informe o faturamento/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Nome exibido"), { target: { value: "Larissa M." } });
    fireEvent.change(within(dlg).getByLabelText("Faturamento"), { target: { value: "100000" } });
    fireEvent.change(within(dlg).getByLabelText("Vendas"), { target: { value: "42" } });
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Participante de demonstração" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Adicionar ao ranking" }));
    await waitFor(() => expect(calls("admin_save_race_entry")).toHaveLength(1));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/como se fosse real/);
    expect(calls("admin_save_race_entry")[0]).toMatchObject({ _id: null, _race_id: R1, _seller_id: null, _display_name: "Larissa M.", _revenue_cents: 100000, _sales_count: 42 });
  });

  it("fixa o valor de um seller direto da linha do ranking, com o seller já escolhido", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    openMenu("Mais ações de Marina Duarte", sheet);
    await pick("Fixar valor");
    const dlg = await screen.findByRole("dialog", { name: "Novo valor fixo" });
    expect(within(dlg).getByText("Marina Duarte")).toBeInTheDocument();
    expect(within(dlg).getByText("Em branco, usa o nome do seller.")).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Faturamento"), { target: { value: "50000" } });
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Venda fora da plataforma" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Adicionar ao ranking" }));
    await waitFor(() => expect(calls("admin_save_race_entry")).toHaveLength(1));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/no lugar do faturamento real/);
    expect(calls("admin_save_race_entry")[0]).toMatchObject({ _seller_id: "s1", _revenue_cents: 50000, _display_name: "" });
  });

  it("nome em branco de seller com nome comprido vai cortado em 40", async () => {
    const long = "Comércio Digital de Produtos Naturais e Orgânicos Ltda";
    handlers.get_admin_race_detail = () => ({ data: detail({ board: [...board().slice(0, 1), { ...board()[1], name: long }] }), error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    openMenu(`Mais ações de ${long}`, sheet);
    await pick("Fixar valor");
    const dlg = await screen.findByRole("dialog", { name: "Novo valor fixo" });
    fireEvent.change(within(dlg).getByLabelText("Faturamento"), { target: { value: "50000" } });
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Venda fora da plataforma" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Adicionar ao ranking" }));
    await waitFor(() => expect(calls("admin_save_race_entry")).toHaveLength(1));
    expect(String(calls("admin_save_race_entry")[0]._display_name).length).toBeLessThanOrEqual(40);
    expect(calls("admin_save_race_entry")[0]._display_name).toBe(long.slice(0, 40).trim());
  });

  it("barra antes do motivo e da senha o seller que já tem valor fixo", async () => {
    handlers.get_admin_race_detail = () => ({ data: detail({ entries: [entry(), entry({ id: "e2", seller_id: "s9", display_name: "Marina", seller: { name: "Marina Duarte", email: "marina@exemplo.com" } })] }), error: null });
    handlers.admin_search_sellers = () => ({ data: [{ user_id: "s9", name: "Marina Duarte", email: "marina@exemplo.com" }], error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Valores fixos/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Novo valor fixo" }));
    const dlg = await screen.findByRole("dialog", { name: "Novo valor fixo" });
    fireEvent.change(within(dlg).getByPlaceholderText(/Nome ou e-mail/), { target: { value: "mari" } });
    fireEvent.click(await within(dlg).findByRole("button", { name: /Marina Duarte/ }, { timeout: 2000 }));
    expect(await within(dlg).findByText(/já tem valor fixo nesta corrida/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Faturamento"), { target: { value: "50000" } });
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Venda fora da plataforma" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Adicionar ao ranking" }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(calls("admin_save_race_entry")).toHaveLength(0);
  });

  it("ao editar, a dica do nome em branco não aparece e o erro do servidor fica no diálogo", async () => {
    handlers.admin_save_race_entry = () => ({ error: { message: "este seller já tem valor fixo nesta corrida" } });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Valores fixos/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Editar Bryan G." }));
    const dlg = await screen.findByRole("dialog", { name: "Editar valor fixo" });
    expect(within(dlg).queryByText("Em branco, usa o nome do seller.")).toBeNull();
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Ajuste do valor" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Salvar valor" }));
    expect(await within(dlg).findByText(/já tem valor fixo/)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("tira do ranking pedindo motivo (até 300) e depois a senha; cancelar o motivo não faz nada", async () => {
    askReason.mockResolvedValueOnce(null).mockResolvedValueOnce("Participante de teste");
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Valores fixos/);
    openMenu("Mais ações de Bryan G.", sheet);
    await pick("Tirar do ranking");
    await waitFor(() => expect(askReason).toHaveBeenCalledTimes(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    openMenu("Mais ações de Bryan G.", sheet);
    await pick("Tirar do ranking");
    await waitFor(() => expect(calls("admin_delete_race_entry")).toEqual([{ _id: "e1", _reason: "Participante de teste" }]));
    expect(askReason.mock.calls[1][0]).toMatchObject({ minLength: 5, maxLength: 300, tone: "danger" });
    expect(confirmSpy.mock.calls[0][0]).toMatch(/pode mudar quem recebe os prêmios/);
  });

  it("cria um prêmio por colocação e recusa a colocação repetida", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Prêmios/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Novo prêmio" }));
    const dlg = await screen.findByRole("dialog", { name: "Novo prêmio" });
    expect(within(dlg).getByLabelText("Colocação")).toHaveValue("3");
    fireEvent.change(within(dlg).getByLabelText("Colocação"), { target: { value: "1" } });
    fireEvent.change(within(dlg).getByLabelText("Nome do prêmio"), { target: { value: "AirPods" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar prêmio" }));
    expect(await within(dlg).findByText(/1º lugar já tem um prêmio/)).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText("Colocação"), { target: { value: "3" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar prêmio" }));
    await waitFor(() => expect(calls("admin_save_race_prize")).toHaveLength(1));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(calls("admin_save_race_prize")[0]).toMatchObject({ _id: null, _race_id: R1, _title: "AirPods", _kind: "place", _position: 3, _goal_cents: null });
  });

  it("cria um prêmio por meta de faturamento", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Prêmios/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Novo prêmio" }));
    const dlg = await screen.findByRole("dialog", { name: "Novo prêmio" });
    fireEvent.click(within(dlg).getByRole("radio", { name: /meta de faturamento/i }));
    fireEvent.change(within(dlg).getByLabelText("Nome do prêmio"), { target: { value: "Placa 1 milhão" } });
    fireEvent.change(within(dlg).getByLabelText("Meta de faturamento"), { target: { value: "10000000" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Criar prêmio" }));
    await waitFor(() => expect(calls("admin_save_race_prize")).toHaveLength(1));
    expect(calls("admin_save_race_prize")[0]).toMatchObject({ _kind: "goal", _position: null, _goal_cents: 10_000_000 });
  });

  it("reordena e apaga prêmios pelo menu da linha, com o nome escrito", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Prêmios/);
    openMenu("Mais ações de MacBook Air", sheet);
    expect(await screen.findByRole("menuitem", { name: "Mover para cima" })).toHaveAttribute("data-disabled");
    await pick("Mover para baixo");
    await waitFor(() => expect(calls("admin_move_race_prize")).toEqual([{ _id: "pz1", _dir: "down" }]));
    openMenu("Mais ações de iPhone", sheet);
    await pick("Apagar prêmio");
    await waitFor(() => expect(calls("admin_delete_race_prize")).toEqual([{ _id: "pz2" }]));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/já começou/);
  });

  it("mostra quem leva cada prêmio, avisa de quem não tem conta e copia a lista", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Quem leva/);
    expect(within(sheet).getByText(/Resultado pelo ranking de agora; a corrida terminou em/)).toBeInTheDocument();
    expect(within(sheet).getByText(/Um prêmio está com alguém sem conta|prêmios estão com alguém sem conta/)).toBeInTheDocument();
    expect(within(sheet).getAllByText("Sem conta, ninguém para receber").length).toBeGreaterThan(0);
    expect(within(sheet).queryByText(/traz todos/)).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Copiar lista" }));
    expect(copySpy.mock.calls[0][0]).toContain("MacBook Air");
    expect(copySpy.mock.calls[0][0]).toContain("Bryan G. (sem conta)");
  });

  it("avisa quando o ranking veio cortado em 100 e há prêmio por meta", async () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ rank: i + 1, seller_id: `x${i}`, name: `Seller ${i + 1}`, revenue_cents: 1_000_000 - i, sales_count: 1, is_manual: false, has_account: true, email: null }));
    handlers.get_admin_race_detail = () => ({ data: detail({ board: many, entries: [] }), error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    expect(within(sheet).getByText(/Mostrando os 100 primeiros/)).toBeInTheDocument();
    tab(sheet, /^Quem leva/);
    expect(within(sheet).getByText(/Quem bateu uma meta fora dos 100 primeiros não aparece aqui/)).toBeInTheDocument();
    expect(within(sheet).getByText(/a lista copiada traz os 100/)).toBeInTheDocument();
  });

  it("quem leva e a lista copiada dos prêmios por meta usam goal_winners, com o total real", async () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ rank: i + 1, seller_id: `x${i}`, name: `Seller ${i + 1}`, revenue_cents: 1_000_000 - i, sales_count: 1, is_manual: false, has_account: true, email: null }));
    const winners = Array.from({ length: 12 }, (_, i) => ({ rank: i + 1, seller_id: `w${i}`, name: `Premiado ${i + 1}`, revenue_cents: 900_000 - i, sales_count: 3, is_manual: false, has_account: true, email: `p${i}@exemplo.com` }));
    handlers.get_admin_race_detail = () => ({ data: detail({ board: many, entries: [], board_total: 2600, goal_winners: [{ prize_id: "pz3", total: 2500, truncated: true, winners }] }), error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    expect(within(sheet).getByText(/Mostrando os 100 primeiros de 2\.600/)).toBeInTheDocument();
    tab(sheet, /^Prêmios/);
    expect(within(sheet).getByText("2.500 participantes bateram")).toBeInTheDocument();
    tab(sheet, /^Quem leva/);
    // o servidor contou o ranking inteiro: o aviso do corte de 100 não vale mais
    expect(within(sheet).queryByText(/fora dos 100 primeiros/)).toBeNull();
    const kit = within(sheet).getByRole("region", { name: "Kit de boas-vindas" });
    expect(within(kit).getByText("Premiado 1")).toBeInTheDocument();
    expect(within(kit).queryByText("Seller 1")).toBeNull();
    expect(within(kit).getByText(/E mais 2\.492; a lista copiada traz os 12 primeiros/)).toBeInTheDocument();
    expect(within(sheet).getByText(/mais de 12 pessoas que bateram a meta/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Copiar lista" }));
    const text = copySpy.mock.calls[0][0] as string;
    expect(text).toContain("2.500 bateram a meta; esta lista traz os 12 primeiros do ranking.");
    expect(text).toContain("Premiado 12 <p11@exemplo.com>");
    expect(text).not.toContain("fora deles não está nesta lista");
  });

  it("histórico com mais de 40 alterações carrega mais pelo servidor, seguindo o cursor", async () => {
    const page1 = { items: Array.from({ length: 4 }, (_, i) => ({ id: `h${i}`, at: ago(24 * (i + 1)), action: "race_activate", by: "Admin", details: {} })), has_more: true, next: { before: ago(24 * 4), before_id: "h3" } };
    const page2 = { items: [{ id: "h9", at: ago(24 * 300), action: "race_create", by: "Admin", details: { title: "Corrida Hotzfy" } }], has_more: false, next: null };
    handlers.get_admin_race_detail = () => ({ data: detail({ history_has_more: true }), error: null });
    handlers.get_admin_race_history = (a) => ({ data: a._before ? page2 : page1, error: null });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Histórico/);
    expect(within(sheet).getByText("Mostrando as 2 alterações mais recentes.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Carregar mais" }));
    await waitFor(() => expect(calls("get_admin_race_history")).toHaveLength(1));
    expect(calls("get_admin_race_history")[0]).toEqual({ _race_id: R1, _before: null, _before_id: null, _limit: 42 });
    expect(await within(sheet).findByText("Mostrando as 4 alterações mais recentes.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Carregar mais" }));
    expect(await within(sheet).findByText("Corrida criada")).toBeInTheDocument();
    expect(calls("get_admin_race_history")[1]).toEqual({ _race_id: R1, _before: page1.next.before, _before_id: "h3", _limit: 40 });
    expect(within(sheet).queryByRole("button", { name: "Carregar mais" })).toBeNull();
    expect(within(sheet).queryByText(/alterações mais recentes/)).toBeNull();
  });

  it("falha ao carregar mais histórico avisa e deixa tentar de novo", async () => {
    handlers.get_admin_race_detail = () => ({ data: detail({ history_has_more: true }), error: null });
    handlers.get_admin_race_history = () => ({ data: null, error: { message: "falhou" } });
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Histórico/);
    fireEvent.click(within(sheet).getByRole("button", { name: "Carregar mais" }));
    expect(await within(sheet).findByText("Falhou.")).toBeInTheDocument();
    expect(within(sheet).getByText("Colocada no ar")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Carregar mais" })).toBeInTheDocument();
  });

  it("sem history_has_more (servidor antigo) não oferece carregar mais", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Histórico/);
    expect(within(sheet).queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("mostra o histórico da corrida", async () => {
    await open();
    const sheet = await openRace("Corrida Hotzfy");
    tab(sheet, /^Histórico/);
    expect(within(sheet).getByText("Colocada no ar")).toBeInTheDocument();
    expect(within(sheet).getByText("Participante sem conta adicionado")).toBeInTheDocument();
    expect(within(sheet).getByText(/Motivo: Demonstração do lançamento/)).toBeInTheDocument();
  });
});
