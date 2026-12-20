/* eslint-disable @typescript-eslint/no-explicit-any -- banco de mentira do teste */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes } from "react-router-dom";

type Row = Record<string, any>;
const h = vi.hoisted(() => {
  const db = { tables: {} as Record<string, Row[]>, fail: {} as Record<string, { message: string }>, removed: [] as string[], uploads: [] as string[], writes: [] as Array<[string, string, any]>, rpcs: {} as Record<string, (a: any) => { data: any; error: any }> };
  let seq = 0;
  const from = (table: string) => {
    const st: { mode: string; payload?: any; f: Array<(r: Row) => boolean>; single: boolean; returning: boolean; nested: boolean } = { mode: "select", f: [], single: false, returning: false, nested: false };
    const run = () => {
      if (db.fail[`${table}:${st.mode}`]) return { data: null, error: db.fail[`${table}:${st.mode}`] };
      const rows = (db.tables[table] ??= []);
      const hit = rows.filter((r) => st.f.every((fn) => fn(r)));
      let out = hit;
      if (st.mode === "insert") {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload];
        out = list.map((p: Row) => ({ id: `${table}-n${++seq}`, created_at: "2026-12-19T00:00:00Z", ...p }));
        rows.push(...out);
        db.writes.push([table, "insert", st.payload]);
      } else if (st.mode === "update") { hit.forEach((r) => Object.assign(r, st.payload)); db.writes.push([table, "update", st.payload]); }
      else if (st.mode === "delete") {
        db.tables[table] = rows.filter((r) => !hit.includes(r));
        if (table === "courses") { const ids = hit.map((r) => r.id); const mods = db.tables.modules.filter((m) => ids.includes(m.course_id)).map((m) => m.id); db.tables.modules = db.tables.modules.filter((m) => !mods.includes(m.id)); const ls = db.tables.lessons.filter((l) => mods.includes(l.module_id)).map((l) => l.id); db.tables.lessons = db.tables.lessons.filter((l) => !ls.includes(l.id)); db.tables.lesson_attachments = db.tables.lesson_attachments.filter((a) => !ls.includes(a.lesson_id)); }
        db.writes.push([table, "delete", hit.map((r) => r.id)]);
      }
      let data: any = st.mode === "select" || st.returning ? JSON.parse(JSON.stringify(out)) : null;
      if (data && table === "courses" && st.nested) data = data.map((c: Row) => ({ ...c, modules: db.tables.modules.filter((m) => m.course_id === c.id).map((m) => ({ ...m, lessons: db.tables.lessons.filter((l) => l.module_id === m.id).map((l) => ({ id: l.id })) })) }));
      return { data: st.single ? (data?.[0] ?? null) : data, error: null };
    };
    const b: any = {
      select: (cols?: string) => { if (st.mode !== "select") st.returning = true; if (cols?.includes("modules")) st.nested = true; return b; },
      insert: (p: any) => { st.mode = "insert"; st.payload = p; return b; },
      update: (p: any) => { st.mode = "update"; st.payload = p; return b; },
      delete: () => { st.mode = "delete"; return b; },
      eq: (c: string, v: any) => { st.f.push((r) => r[c] === v); return b; },
      is: (c: string, v: any) => { st.f.push((r) => (r[c] ?? null) === v); return b; },
      in: (c: string, v: any[]) => { st.f.push((r) => v.includes(r[c])); return b; },
      order: () => b, limit: () => b,
      maybeSingle: () => { st.single = true; return b; },
      then: (res: any, rej: any) => Promise.resolve().then(run).then(res, rej),
    };
    return b;
  };
  const supabase = {
    from,
    rpc: (name: string, args: any) => Promise.resolve(db.rpcs[name]?.(args) ?? { data: null, error: { message: `Could not find the function public.${name}`, code: "PGRST202" } }),
    storage: { from: (bucket: string) => ({
      upload: async (p: string) => { db.uploads.push(`${bucket}/${p}`); return { data: {}, error: null }; },
      getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/${bucket}/${p}` } }),
      remove: async (paths: string[]) => { db.removed.push(...paths.map((p) => `${bucket}/${p}`)); return { error: null }; },
    }) },
  };
  return { db, supabase, navigate: vi.fn() };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: h.supabase }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useSellerSkin", () => ({ useSellerSkin: () => {} }));

import Conteudo from "@/pages/vendas/Conteudo";
import CourseAnalytics from "@/pages/membros/CourseAnalytics";

const BUCKET = "https://x.supabase.co/storage/v1/object/public";
const course = (id: string, extra: Row = {}) => ({ id, user_id: "u1", title: `Área ${id}`, description: null, category: "marketing", thumbnail_url: null, product_id: null, is_published: false, admin_hold_at: null, admin_hold_reason: null, sort_order: 0, created_at: "2026-11-01T00:00:00Z", ...extra });

function seed() {
  h.db.fail = {}; h.db.removed = []; h.db.uploads = []; h.db.writes = [];
  h.db.tables = {
    courses: [
      course("k1", { title: "Método Escala", product_id: "p1", is_published: true, thumbnail_url: `${BUCKET}/product-images/u1/thumbnails/capa.png` }),
      course("k2", { title: "Mentoria Black" }),
      course("k3", { title: "Comunidade", admin_hold_at: "2026-12-01T00:00:00Z", admin_hold_reason: "Direitos autorais" }),
    ],
    modules: [{ id: "m1", course_id: "k1", title: "Boas-vindas", sort_order: 0 }],
    lessons: [{ id: "l1", module_id: "m1", title: "Aula 1", sort_order: 0, video_url: `${BUCKET}/course-content/u1/k1/videos/v.mp4` }],
    lesson_attachments: [{ id: "a1", lesson_id: "l1", file_url: `${BUCKET}/course-content/u1/k1/attachments/g.pdf` }],
    products: [{ id: "p1", user_id: "u1", name: "Método Escala 10x", price: 297, status: "active", deleted_at: null }],
    user_access: [],
  };
  h.db.rpcs = {
    get_seller_product_revenue: () => ({ data: [{ product_id: "p1", net_revenue: 1000 }], error: null }),
    get_seller_course_students: () => ({ data: [{ course_id: "k1", students: 12 }, { course_id: "k2", students: 0 }], error: null }),
  };
}

function page(path = "/vendas/conteudo", state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[{ pathname: path, state }]}>
          <Routes>
            <Route path="/vendas/conteudo" element={<Conteudo />} />
            <Route path="/vendas/conteudo/:courseId/builder" element={<p>Construtor aberto</p>} />
            <Route path="/vendas/conteudo/:courseId/analytics" element={<CourseAnalytics />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

beforeEach(() => {
  seed();
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  (Element.prototype as unknown as { hasPointerCapture: () => boolean }).hasPointerCapture = () => false;
  (Element.prototype as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => undefined;
});
afterEach(() => cleanup());

const openMenu = async (title: string) => {
  for (let i = 0; i < 4 && !screen.queryByRole("menu"); i += 1) {
    await act(async () => { fireEvent.keyDown(screen.getByRole("button", { name: `Mais ações de ${title}` }), { key: "Enter" }); });
    if (!screen.queryByRole("menu")) await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  }
};

describe("lista de áreas", () => {
  it("conta alunos pelo servidor e separa rascunho de tirada do ar", async () => {
    page();
    await screen.findByText("Método Escala");
    expect((await screen.findAllByText("12")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Rascunhos/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /Tiradas do ar/ })).toHaveTextContent("1");
    fireEvent.click(screen.getByRole("button", { name: /Tiradas do ar/ }));
    expect(screen.getByText("Comunidade")).toBeInTheDocument();
    expect(screen.queryByText("Mentoria Black")).toBeNull();
  });

  it("sem a função de contagem mostra traço, nunca zero alunos", async () => {
    delete h.db.rpcs.get_seller_course_students;
    page();
    await screen.findByText("Método Escala");
    await waitFor(() => expect(screen.getByText("Contagem indisponível agora")).toBeInTheDocument());
    // cada cartão e a faixa do topo mostram "—" no lugar do número
    expect(screen.getAllByText("—").length).toBe(4);
  });

  it("área sem aula e sem produto mostra o que falta", async () => {
    page();
    await screen.findByText("Mentoria Black");
    expect(screen.getAllByRole("list", { name: /0 de 3 passos/ }).length).toBeGreaterThan(0);
  });

  it("lembra a forma de exibição", async () => {
    const view = page();
    await screen.findByText("Método Escala");
    fireEvent.click(screen.getByRole("button", { name: "Lista" }));
    expect(window.localStorage.getItem("vp-courses-view")).toBe("list");
    view.unmount();
    page();
    await screen.findByRole("list", { name: "Áreas de membros" });
  });

  it("excluir: apaga a área numa instrução e só depois remove vídeos, materiais e capa", async () => {
    page();
    await screen.findByText("Método Escala");
    await openMenu("Método Escala");
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Excluir área" })); });
    const box = await screen.findByRole("alertdialog");
    expect(within(box).getByText(/12 alunos perdem o acesso agora/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(box).getByRole("button", { name: "Excluir área" })); });
    await waitFor(() => expect(h.db.tables.courses.find((c) => c.id === "k1")).toBeUndefined());
    expect(h.db.writes.filter(([, m]) => m === "delete")).toEqual([["courses", "delete", ["k1"]]]);
    await waitFor(() => expect(h.db.removed).toEqual(expect.arrayContaining([
      "course-content/u1/k1/videos/v.mp4", "course-content/u1/k1/attachments/g.pdf", "product-images/u1/thumbnails/capa.png",
    ])));
  });

  it("excluir que falha não apaga arquivo nenhum", async () => {
    h.db.fail["courses:delete"] = { message: "rede" };
    page();
    await screen.findByText("Método Escala");
    await openMenu("Método Escala");
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Excluir área" })); });
    await act(async () => { fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Excluir área" })); });
    await new Promise((r) => setTimeout(r, 20));
    expect(h.db.removed).toEqual([]);
    expect(h.db.tables.courses).toHaveLength(3);
  });

  it("publicar pela lista passa pelo popup com o trilho", async () => {
    page();
    await screen.findByText("Mentoria Black");
    await openMenu("Mentoria Black");
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Publicar" })); });
    const dialog = await screen.findByRole("dialog", { name: "Publicar a área" });
    expect(within(dialog).getByText(/ainda não tem aulas/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Publicar área" })); });
    await waitFor(() => expect(h.db.tables.courses.find((c) => c.id === "k2")!.is_published).toBe(true));
  });
});

describe("criar área", () => {
  it("só o nome é obrigatório; o modelo cria os módulos e abre o construtor", async () => {
    page();
    await screen.findByText("Método Escala");
    fireEvent.click(screen.getByRole("button", { name: "Nova área" }));
    const dialog = await screen.findByRole("dialog", { name: "Nova área de membros" });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Criar área" })); });
    expect(within(dialog).getByText("Dê um nome para a área.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Nome da área"), { target: { value: "Ab" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Criar área" })); });
    expect(within(dialog).getByText("Use pelo menos 3 letras.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Nome da área"), { target: { value: "Curso de vendas" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Curso rápido/ }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Criar área" })); });
    expect(await screen.findByText("Construtor aberto")).toBeInTheDocument();
    const created = h.db.tables.courses.find((c) => c.title === "Curso de vendas")!;
    expect(created).toMatchObject({ user_id: "u1", is_published: false, product_id: null, thumbnail_url: null });
    expect(h.db.tables.modules.filter((m) => m.course_id === created.id).map((m) => [m.title, m.sort_order])).toEqual([["Comece aqui", 0], ["O método", 1], ["Aplicação", 2], ["Próximos passos", 3]]);
  });

  it("capa sobe só ao salvar e a recusada nem sobe", async () => {
    page();
    await screen.findByText("Método Escala");
    fireEvent.click(screen.getByRole("button", { name: "Nova área" }));
    const dialog = await screen.findByRole("dialog", { name: "Nova área de membros" });
    const input = within(dialog).getByLabelText("Escolher imagem da capa");
    const original = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:capa");
    URL.revokeObjectURL = vi.fn();
    try {
      fireEvent.change(input, { target: { files: [new File(["x"], "c.gif", { type: "image/gif" })] } });
      expect(within(dialog).getByText("Use uma imagem JPG, PNG ou WebP.")).toBeInTheDocument();
      fireEvent.change(input, { target: { files: [new File(["x"], "c.png", { type: "image/png" })] } });
      expect(h.db.uploads).toEqual([]);
      fireEvent.change(within(dialog).getByLabelText("Nome da área"), { target: { value: "Com capa" } });
      await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Criar área" })); });
      await screen.findByText("Construtor aberto");
      expect(h.db.uploads).toHaveLength(1);
      expect(h.db.uploads[0]).toMatch(/^product-images\/u1\/thumbnails\/[0-9a-f-]{36}\.png$/);
      expect(h.db.tables.courses.find((c) => c.title === "Com capa")!.thumbnail_url).toContain("/product-images/u1/thumbnails/");
    } finally {
      URL.createObjectURL = original;
    }
  });

  it("editar detalhes vincula o produto", async () => {
    page();
    await screen.findByText("Mentoria Black");
    await openMenu("Mentoria Black");
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: /^Editar detalhes/ })); });
    const dialog = await screen.findByRole("dialog", { name: "Detalhes da área" });
    await act(async () => { fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Produto vinculado" }), { key: "Enter" }); });
    await act(async () => { fireEvent.keyDown(await screen.findByRole("option", { name: /Método Escala 10x/ }), { key: "Enter" }); });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Salvar detalhes" })); });
    await waitFor(() => expect(h.db.tables.courses.find((c) => c.id === "k2")!.product_id).toBe("p1"));
  });
});

describe("estatísticas", () => {
  it("mostra onde os alunos param e os mais avançados sem identificação", async () => {
    h.db.rpcs.get_course_insights = () => ({
      data: {
        summary: { total_lessons: 3, enrolled: 10, started: 8, active_7d: 3, certificates: 1, comments: 2, quiz_attempts: 5, quiz_avg: 72.5 },
        lessons: [
          { lesson_id: "l1", title: "Boas-vindas", module_id: "m1", module_title: "Início", completed: 8 },
          { lesson_id: "l2", title: "O método", module_id: "m1", module_title: "Início", completed: 7 },
          { lesson_id: "l3", title: "Aplicação", module_id: "m2", module_title: "Prática", completed: 2 },
        ],
        top: [{ rank: 1, completed: 3, last_activity: "2026-12-10T00:00:00Z" }],
      },
      error: null,
    });
    page("/vendas/conteudo/k1/analytics", { from: "list" });
    expect(await screen.findByText("Onde os alunos param")).toBeInTheDocument();
    expect(screen.getByText(/A maior queda é entre/)).toHaveTextContent("O método (Início) e Aplicação (Prática): 5 alunos");
    expect(screen.getByText("Aluno 1")).toBeInTheDocument();
    expect(screen.getByText("80% de quem tem acesso")).toBeInTheDocument();
    expect(screen.getByText("72,5%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Voltar para as áreas de membros" })).toBeInTheDocument();
  });

  it("sem a função nova cai para o resumo antigo e avisa que falta o detalhe", async () => {
    h.db.rpcs.get_course_analytics = () => ({ data: { total_lessons: 4, total_students: 2, active_7d: 1, completions: 0, total_comments: 0, avg_quiz_score: 0 }, error: null });
    page("/vendas/conteudo/k1/analytics");
    expect(await screen.findByText("Onde os alunos param")).toBeInTheDocument();
    expect(screen.getAllByText(/atualização do servidor da área de membros/).length).toBe(2);
    expect(screen.getByText("12")).toBeInTheDocument(); // alunos com acesso pela outra função
    expect(screen.getByRole("button", { name: "Voltar para o construtor" })).toBeInTheDocument();
  });

  it("curso de outra conta: acesso negado", async () => {
    h.db.rpcs.get_course_insights = () => ({ data: null, error: { message: "Access denied" } });
    page("/vendas/conteudo/zz/analytics");
    expect(await screen.findByText("Você não tem acesso a esta área")).toBeInTheDocument();
  });
});
