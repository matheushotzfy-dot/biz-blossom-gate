import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

type Res = { data?: unknown; error?: unknown };
const rpc = vi.fn();
const from = vi.fn(() => ({}));
vi.mock("@/integrations/supabase/client", () => {
  const ch: Record<string, unknown> = {};
  ch.on = () => ch; ch.subscribe = () => ch;
  return { supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => (from as (...x: unknown[]) => unknown)(...a), channel: () => ch, removeChannel: vi.fn(), functions: { invoke: vi.fn() } } };
});
vi.mock("@/components/transactions/TransactionTimeline", () => ({ default: () => null, TransactionTimeline: () => null }));
vi.mock("@/features/admin-finance/SellerSheet", () => ({ SellerSheet: ({ userId }: { userId: string | null }) => (userId ? <div>ficha do seller {userId}</div> : null) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const confirmSpy = vi.fn();
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (d: string, a: () => Promise<void>) => { confirmSpy(d); void a(); }, dialog: null }),
}));
const openExternalSpy = vi.fn((_url: string) => true);
vi.mock("@/lib/safeUrl", async (orig) => ({ ...(await orig<typeof import("@/lib/safeUrl")>()), openExternal: (u: string) => openExternalSpy(u) }));

import { toast } from "sonner";
import CoursesCenter from "@/features/admin-courses/CoursesCenter";
import {
  categoryLabel, checkReason, courseAttention, courseState, dripLabel, durationLabel, historyLabel, looksCut, parseCourseDetail, parseCoursesPage, productNote, videoKind,
} from "@/features/admin-courses/coursesModel";

/* ───────── dados ───────── */

const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const course = (over: Record<string, unknown> = {}) => ({
  id: "c1", title: "Método Lançamento 7D", category: "Marketing digital", thumbnail_url: null, is_published: true, hold_reason: null, hold_at: null,
  created_at: ago(300), updated_at: ago(5), product_id: "p1", product_name: "Método Lançamento 7D", product_status: "active", product_deleted: false,
  seller_user_id: "s1", seller_name: "Marina Duarte", seller_email: "marina@exemplo.com", modules: 4, lessons: 22, minutes: 187, students: 64, certificates: 11, ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({ all: 3, published: 2, draft: 0, held: 1, published_empty: 0, published_product_off: 0, ...over });
const pageOf = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, summary: summary(), generated_at: ago(0), ...over });

const lesson = (over: Record<string, unknown> = {}) => ({ id: "l1", title: "Boas-vindas", minutes: 8, is_free: true, video_url: "https://youtu.be/abc123", attachments: 2, ...over });
const detail = (over: Record<string, unknown> = {}) => ({
  course: { id: "c1", title: "Método Lançamento 7D", description: "Passo a passo para montar a oferta.", category: "Marketing digital", thumbnail_url: null, is_published: true, hold_reason: null, hold_at: null, created_at: ago(300), updated_at: ago(5) },
  product: { id: "p1", name: "Método Lançamento 7D", status: "active", deleted: false },
  seller: { user_id: "s1", name: "Marina Duarte", email: "marina@exemplo.com", account_status: "active" },
  stats: { modules: 2, lessons: 3, minutes: 30, free_lessons: 1, without_video: 1, students: 64, revoked: 2, with_progress: 41, active_7d: 17, certificates: 11, comments: 1 },
  modules: [
    { id: "m1", title: "Comece por aqui", lessons: [lesson(), lesson({ id: "l2", title: "Sem vídeo ainda", is_free: false, video_url: null, attachments: 0, minutes: 0 })] },
    { id: "m2", title: "Colocando no ar", lessons: [lesson({ id: "l3", title: "Aula enviada", is_free: false, video_url: "javascript:alert(1)", attachments: 0 })] },
  ],
  history: [{ id: "h1", action: "course_release", created_at: ago(50), admin_name: "Admin", details: { reason: "Seller corrigiu a promessa" } }],
  ...over,
});

const handlers: Record<string, (a: Record<string, unknown>) => Res> = {};
const calls = (n: string) => rpc.mock.calls.filter((c) => c[0] === n).map((c) => c[1] as Record<string, unknown>);

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const tableRows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

beforeEach(() => {
  rpc.mockReset(); from.mockClear(); confirmSpy.mockClear(); openExternalSpy.mockClear();
  for (const k of Object.keys(handlers)) delete handlers[k];
  vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  handlers.get_admin_courses_page = (a) => (a._page_size === 1 ? { data: pageOf([], { total: 9, summary: summary({ all: 9, published: 6, published_empty: 2, published_product_off: 1 }) }), error: null } : {
    data: pageOf([
      course(),
      course({ id: "c2", title: "Planilha em vídeo", lessons: 0, modules: 0, minutes: 0, students: 3, certificates: 0, seller_name: "Loja do Caio" }),
      course({ id: "c3", title: "Promessa de renda", is_published: false, hold_at: ago(30), hold_reason: "Promessa irreal de resultado", seller_name: "Loja do Caio" }),
    ], { summary: summary({ published_empty: 1 }) }),
    error: null,
  });
  handlers.get_admin_course_detail = () => ({ data: detail(), error: null });
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => (handlers[name] ? handlers[name](args) : { data: { ok: true }, error: null }));
});

/* ───────── modelo ───────── */

describe("coursesModel", () => {
  it("lê a lista e o raio-X; drip só quando o servidor manda", () => {
    expect(parseCoursesPage(pageOf([course()])).items[0].title).toBe("Método Lançamento 7D");
    expect(() => parseCoursesPage(null)).toThrow();
    const d = parseCourseDetail(detail({ modules: [{ id: "m", title: "M", lessons: [lesson({ drip_days: 7 }), lesson({ id: "l9" })] }] }));
    expect(d.modules[0].lessons[0].drip_days).toBe(7);
    expect("drip_days" in d.modules[0].lessons[1]).toBe(false);
  });

  it("atenção só para curso no ar sem aula; produto fora do ar é só informação", () => {
    expect(courseAttention({ is_published: true, lessons: 0, hold_at: null })).toBe("No ar sem nenhuma aula");
    expect(courseAttention({ is_published: true, lessons: 3, hold_at: null })).toBeNull();
    expect(courseAttention({ is_published: true, lessons: 0, hold_at: ago(1) })).toBeNull();
    expect(productNote({ is_published: true, product_id: "p", product_status: "inactive", product_deleted: false })).toMatch(/ninguém novo consegue comprar/);
    expect(productNote({ is_published: true, product_id: "p", product_status: "active", product_deleted: false })).toBeNull();
    expect(productNote({ is_published: true, product_id: null, product_status: null, product_deleted: false })).toBeNull();
  });

  it("textos legíveis: categoria, liberação, descrição cortada, situação", () => {
    expect(categoryLabel("desenvolvimento-pessoal")).toBe("Desenvolvimento pessoal");
    expect(categoryLabel(null)).toBe("Sem categoria");
    expect(dripLabel(1)).toBe("Libera no dia 1");
    expect(dripLabel(0)).toBe("Na hora");
    expect(dripLabel(undefined)).toBeNull();
    expect(dripLabel(null)).toBeNull();
    expect(looksCut("a".repeat(600))).toBe(true);
    expect(looksCut("curta")).toBe(false);
    expect(courseState({ is_published: false, hold_at: ago(1) }).label).toBe("Tirado do ar");
    expect(durationLabel(187)).toBe("3 h 7 min");
    expect(historyLabel("course_hold")).toBe("Tirado do ar");
    expect(videoKind("javascript:alert(1)").label).toBe("Link inválido");
    expect(checkReason("ab")).toMatch(/mínimo 5/);
  });
});

/* ───────── tela ───────── */

describe("CoursesCenter", () => {
  it("números e selo vêm da leitura global; lista e abas, da busca", async () => {
    wrap(<CoursesCenter isAdmin />);
    expect(await screen.findByText("2 no ar sem aula")).toBeInTheDocument();
    expect(screen.getByText("1 com produto fora do ar")).toBeInTheDocument();
    const rows = tableRows();
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getAllByText("No ar sem nenhuma aula").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Buscar curso"), { target: { value: "planilha" } });
    await waitFor(() => expect(calls("get_admin_courses_page").at(-1)).toMatchObject({ _search: "planilha", _page: 1, _page_size: 25 }));
    expect(calls("get_admin_courses_page").filter((a) => a._page_size === 1).every((a) => a._search === null && a._status === "all")).toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  it("filtro por aba vai ao servidor; vazio com filtro oferece limpar", async () => {
    wrap(<CoursesCenter isAdmin />);
    await screen.findByRole("table");
    handlers.get_admin_courses_page = (a) => ({ data: pageOf([], { summary: summary() }), error: null, ...(a._page_size === 1 ? {} : {}) });
    fireEvent.click(screen.getByRole("tab", { name: /Tirados do ar/ }));
    await waitFor(() => expect(calls("get_admin_courses_page").at(-1)).toMatchObject({ _status: "held" }));
    expect(await screen.findByText("Nenhum curso aqui")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Limpar filtros" }).length).toBeGreaterThan(0);
  });

  it("ficha mostra conteúdo com aula grátis, liberação programada e só abre link seguro", async () => {
    handlers.get_admin_course_detail = () => ({ data: detail({ modules: [{ id: "m1", title: "Comece por aqui", lessons: [lesson({ drip_days: 0 }), lesson({ id: "l2", title: "Bônus", is_free: false, drip_days: 7 }), lesson({ id: "l3", title: "Ruim", is_free: false, video_url: "javascript:alert(1)" })] }] }), error: null });
    wrap(<CoursesCenter isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Método Lançamento 7D, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("Com acesso")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("tab", { name: /Conteúdo/ }));
    expect(within(sheet).getByText("Grátis na vitrine")).toBeInTheDocument();
    expect(within(sheet).getByText("Libera no dia 7")).toBeInTheDocument();
    expect(within(sheet).getByText("Na hora")).toBeInTheDocument(); // drip_days 0; a aula sem a chave não diz nada
    expect(within(sheet).queryByRole("button", { name: "Abrir o vídeo de Ruim" })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Abrir o vídeo de Boas-vindas" }));
    expect(openExternalSpy).toHaveBeenCalledWith("https://youtu.be/abc123");
  });

  it("produto fora do ar não vira problema de acesso", async () => {
    handlers.get_admin_course_detail = () => ({ data: detail({ product: { id: "p1", name: "Método", status: "inactive", deleted: false } }), error: null });
    wrap(<CoursesCenter isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Método Lançamento 7D, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText(/ninguém novo consegue comprar\. Quem já comprou continua com acesso/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/pode ficar sem acesso/)).not.toBeInTheDocument();
  });

  it("tirar do ar: exige motivo, pede senha, chama a RPC e avisa", async () => {
    wrap(<CoursesCenter isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Método Lançamento 7D, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(await within(sheet).findByRole("button", { name: "Tirar do ar" }));
    const dlg = await screen.findByRole("dialog", { name: "Tirar do ar?" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Tirar do ar" }));
    expect(await within(dlg).findByText(/mínimo 5/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Direitos autorais" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Tirar do ar" }));
    await waitFor(() => expect(calls("admin_set_course_hold")).toEqual([{ _id: "c1", _hold: true, _reason: "Direitos autorais" }]));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/^Tirar do ar: Método Lançamento 7D, de Marina Duarte/));
    expect(toast.success).toHaveBeenCalledWith("Curso tirado do ar. O seller não consegue publicar de novo.");
  });

  it("liberar: curso retido mostra o motivo e libera com motivo pronto", async () => {
    handlers.get_admin_course_detail = () => ({ data: detail({ course: { ...detail().course, is_published: false, hold_at: ago(30), hold_reason: "Promessa irreal de resultado" } }), error: null });
    wrap(<CoursesCenter isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Método Lançamento 7D, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText(/Motivo: Promessa irreal de resultado/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Liberar curso" }));
    const dlg = await screen.findByRole("dialog", { name: "Liberar curso?" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Seller corrigiu o conteúdo" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Liberar curso" }));
    await waitFor(() => expect(calls("admin_set_course_hold")).toEqual([{ _id: "c1", _hold: false, _reason: "Seller corrigiu o conteúdo" }]));
  });

  it("erro do servidor fica no diálogo e nada fecha", async () => {
    handlers.admin_set_course_hold = () => ({ data: null, error: { message: "A equipe já tirou este curso do ar" } });
    wrap(<CoursesCenter isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Método Lançamento 7D, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(await within(sheet).findByRole("button", { name: "Tirar do ar" }));
    const dlg = await screen.findByRole("dialog", { name: "Tirar do ar?" });
    fireEvent.change(within(dlg).getByLabelText("Motivo"), { target: { value: "Denúncia de aluno" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Tirar do ar" }));
    expect(await within(dlg).findByRole("alert")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("ficha que falha mostra erro com nova tentativa", async () => {
    handlers.get_admin_course_detail = () => ({ data: null, error: { message: "boom" } });
    wrap(<CoursesCenter isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Método Lançamento 7D, de Marina Duarte" }));
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("Não foi possível abrir este curso.")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });
});
