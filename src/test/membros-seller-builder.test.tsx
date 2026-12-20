/* eslint-disable @typescript-eslint/no-explicit-any -- banco de mentira do teste */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/* Banco de mentira, em memória, com as cascatas do banco real (curso → módulos → aulas → materiais/questionário). */
type Row = Record<string, any>;
const h = vi.hoisted(() => {
  const db: { tables: Record<string, Row[]>; fail: Record<string, { message: string }>; uploads: string[]; removed: string[]; rpc: Array<[string, any]>; writes: Array<[string, string, any]> } =
    { tables: {}, fail: {}, uploads: [], removed: [], rpc: [], writes: [] };
  let seq = 0;
  const cascade = (table: string, rows: Row[]) => {
    const ids = rows.map((r) => r.id);
    if (table === "courses") { const mods = db.tables.modules.filter((m) => ids.includes(m.course_id)); db.tables.modules = db.tables.modules.filter((m) => !ids.includes(m.course_id)); cascade("modules", mods); }
    if (table === "modules") { const ls = db.tables.lessons.filter((l) => ids.includes(l.module_id)); db.tables.lessons = db.tables.lessons.filter((l) => !ids.includes(l.module_id)); cascade("lessons", ls); }
    if (table === "lessons") { db.tables.lesson_attachments = db.tables.lesson_attachments.filter((a) => !ids.includes(a.lesson_id)); db.tables.quizzes = db.tables.quizzes.filter((q) => !ids.includes(q.lesson_id)); }
  };
  const from = (table: string) => {
    const st: { mode: string; payload?: any; f: Array<(r: Row) => boolean>; single: boolean; returning: boolean } = { mode: "select", f: [], single: false, returning: false };
    const run = () => {
      const key = `${table}:${st.mode}`;
      if (db.fail[key]) return { data: null, error: db.fail[key] };
      const rows = (db.tables[table] ??= []);
      const hit = rows.filter((r) => st.f.every((fn) => fn(r)));
      let out: Row[] = hit;
      if (st.mode === "insert") {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload];
        out = list.map((p: Row) => ({ id: `${table}-n${++seq}`, created_at: new Date(2026, 11, 19, 0, 0, seq).toISOString(), description: null, video_url: null, duration_minutes: 0, is_free: false, drip_days: 0, ...p }));
        rows.push(...out);
        db.writes.push([table, "insert", st.payload]);
      } else if (st.mode === "update") {
        hit.forEach((r) => Object.assign(r, st.payload));
        db.writes.push([table, "update", st.payload]);
      } else if (st.mode === "delete") {
        db.tables[table] = rows.filter((r) => !hit.includes(r));
        cascade(table, hit);
        db.writes.push([table, "delete", hit.map((r) => r.id)]);
      }
      const data = st.mode === "select" || st.returning ? JSON.parse(JSON.stringify(out)) : null;
      return { data: st.single ? (data?.[0] ?? null) : data, error: null };
    };
    const b: any = {
      select: () => { if (st.mode !== "select") st.returning = true; return b; },
      insert: (p: any) => { st.mode = "insert"; st.payload = p; return b; },
      update: (p: any) => { st.mode = "update"; st.payload = p; return b; },
      delete: () => { st.mode = "delete"; return b; },
      eq: (c: string, v: any) => { st.f.push((r) => r[c] === v); return b; },
      is: (c: string, v: any) => { st.f.push((r) => (r[c] ?? null) === v); return b; },
      in: (c: string, v: any[]) => { st.f.push((r) => v.includes(r[c])); return b; },
      order: () => b,
      limit: () => b,
      maybeSingle: () => { st.single = true; return b; },
      single: () => { st.single = true; return b; },
      then: (res: any, rej: any) => Promise.resolve().then(run).then(res, rej),
    };
    return b;
  };
  const rpcHandlers: Record<string, (a: any) => any> = {
    get_member_area_capabilities: () => ({ data: { students: true, insights: true, quiz: true, drip: false }, error: null }),
    get_seller_course_students: () => ({ data: [{ course_id: "k1", students: 3 }], error: null }),
    get_lesson_quiz_for_owner: () => ({ data: null, error: null }),
  };
  const supabase = {
    from,
    rpc: (name: string, args: any) => { db.rpc.push([name, args]); return Promise.resolve(rpcHandlers[name]?.(args) ?? { data: null, error: { message: `Could not find the function public.${name}` } }); },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => { if (db.fail["storage:upload"]) return { data: null, error: db.fail["storage:upload"] }; db.uploads.push(`${bucket}/${path}`); return { data: {}, error: null }; },
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x.supabase.co/storage/v1/object/public/${bucket}/${p}` } }),
        remove: async (paths: string[]) => { db.removed.push(...paths.map((p) => `${bucket}/${p}`)); return { error: null }; },
        createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://signed/${p}` }, error: null }),
      }),
    },
    auth: { getSession: async () => ({ data: { session: null } }) },
  };
  return { db, supabase, rpcHandlers };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: h.supabase }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useSellerSkin", () => ({ useSellerSkin: () => {} }));

import CourseBuilder from "@/pages/vendas/CourseBuilder";

const BUCKET = "https://x.supabase.co/storage/v1/object/public/course-content";
const L = (id: string, module_id: string, sort_order: number, extra: Row = {}) => ({ id, module_id, title: id.toUpperCase(), description: null, video_url: null, duration_minutes: 0, is_free: false, drip_days: 0, sort_order, created_at: "2026-11-01T00:00:00Z", ...extra });

function seed(course: Row = {}) {
  h.db.fail = {}; h.db.uploads = []; h.db.removed = []; h.db.rpc = []; h.db.writes = [];
  h.db.tables = {
    courses: [{ id: "k1", user_id: "u1", title: "Método Escala", description: null, category: "marketing", thumbnail_url: null, product_id: null, is_published: false, admin_hold_at: null, admin_hold_reason: null, ...course }],
    modules: [
      { id: "m1", course_id: "k1", title: "Boas-vindas", description: null, sort_order: 0, created_at: "2026-11-01T00:00:00Z" },
      { id: "m2", course_id: "k1", title: "Fundamentos", description: null, sort_order: 1, created_at: "2026-11-01T00:00:00Z" },
    ],
    lessons: [
      L("a1", "m1", 0, { title: "Primeira aula", video_url: `${BUCKET}/u1/k1/videos/a1.mp4` }),
      L("a2", "m1", 1, { title: "Segunda aula" }),
      L("a3", "m1", 2, { title: "Terceira aula" }),
      L("b1", "m2", 0, { title: "Aula de fundamentos" }),
    ],
    lesson_attachments: [{ id: "at1", lesson_id: "a1", user_id: "u1", file_name: "guia.pdf", file_url: `${BUCKET}/u1/k1/attachments/g.pdf`, file_size: 1000, file_type: "application/pdf", created_at: "2026-11-01T00:00:00Z" }],
    quizzes: [],
    products: [{ id: "p1", user_id: "u1", name: "Método Escala 10x", price: 297, status: "active", deleted_at: null, created_at: "2026-11-01T00:00:00Z" }],
  };
}

const lessonsOf = (moduleId: string) => h.db.tables.lessons.filter((l) => l.module_id === moduleId).sort((a, b) => a.sort_order - b.sort_order).map((l) => l.id);

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/vendas/conteudo/k1/builder"]}>
        <Routes>
          <Route path="/vendas/conteudo/:courseId/builder" element={<CourseBuilder />} />
          <Route path="/vendas/conteudo" element={<p>Lista de áreas</p>} />
          <Route path="/vendas/conteudo/:courseId/analytics" element={<p>Estatísticas abertas</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function ready() {
  open();
  await screen.findByRole("heading", { level: 1, name: "Método Escala" });
  await screen.findByDisplayValue("Primeira aula");
}
const menu = async (label: string) => {
  // a carga dos dados de apoio (alunos, produtos) pode renderizar no meio: tenta abrir de novo se o menu não abriu
  for (let i = 0; i < 4 && !screen.queryByRole("menu"); i += 1) {
    await act(async () => { fireEvent.keyDown(screen.getByRole("button", { name: label }), { key: "Enter" }); });
    if (!screen.queryByRole("menu")) await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  }
};
const pick = async (name: string | RegExp) => { await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name })); }); };
const confirmWith = async (label: string) => { const box = await screen.findByRole("alertdialog"); await act(async () => { fireEvent.click(within(box).getByRole("button", { name: label })); }); };
const lessonButton = (title: string) => screen.getAllByRole("button").find((b) => b.className.includes("ma-lesson-main") && b.textContent?.includes(title))!;

beforeEach(() => {
  seed();
  Element.prototype.scrollIntoView = vi.fn();
  (Element.prototype as unknown as { hasPointerCapture: () => boolean }).hasPointerCapture = () => false;
  (Element.prototype as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => undefined;
});
afterEach(() => cleanup());

describe("construtor: carregar e montar a estrutura", () => {
  it("abre com os módulos na ordem, a primeira aula e o trilho do que falta", async () => {
    await ready();
    expect(screen.getByRole("region", { name: "Módulo 1: Boas-vindas" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Módulo 2: Fundamentos" })).toBeInTheDocument();
    expect(await screen.findByText("2 módulos, 4 aulas, 3 alunos")).toBeInTheDocument();
    const track = screen.getByRole("list", { name: /2 de 3 passos|1 de 3 passos/ });
    expect(within(track).getByText("Sem produto vinculado")).toBeInTheDocument();
    expect(within(track).getByRole("button", { name: "Vincular produto" })).toBeInTheDocument();
  });

  it("cria módulo no fim e aula dentro dele, com sort_order max+1", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Novo módulo" }));
    fireEvent.change(screen.getByLabelText("Nome do novo módulo"), { target: { value: "Bônus" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar módulo" })); });
    await screen.findByRole("region", { name: "Módulo 3: Bônus" });
    const bonus = h.db.tables.modules.find((m) => m.title === "Bônus")!;
    expect(bonus).toMatchObject({ course_id: "k1", sort_order: 2 });

    const region = screen.getByRole("region", { name: "Módulo 3: Bônus" });
    await act(async () => { fireEvent.click(within(region).getByRole("button", { name: "Nova aula" })); });
    await screen.findByDisplayValue("Nova aula");
    expect(h.db.tables.lessons.find((l) => l.module_id === bonus.id)).toMatchObject({ title: "Nova aula", sort_order: 0 });
  });

  it("renomeia o módulo pelo menu e grava", async () => {
    await ready();
    await menu("Mais ações do módulo Boas-vindas");
    await pick("Renomear");
    const input = screen.getByLabelText("Nome do módulo");
    fireEvent.change(input, { target: { value: "Comece aqui" } });
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    await waitFor(() => expect(h.db.tables.modules.find((m) => m.id === "m1")!.title).toBe("Comece aqui"));
    expect(screen.getByRole("region", { name: "Módulo 1: Comece aqui" })).toBeInTheDocument();
  });

  it("título da aula grava sozinho depois de parar de digitar; vazio não grava", async () => {
    await ready();
    const title = screen.getByLabelText("Título da aula");
    fireEvent.change(title, { target: { value: "" } });
    expect(screen.getByText(/Sem nome, a mudança não é salva/)).toBeInTheDocument();
    fireEvent.change(title, { target: { value: "Aula de abertura" } });
    await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a1")!.title).toBe("Aula de abertura"), { timeout: 3000 });
    expect(h.db.writes.filter(([t, m, p]) => t === "lessons" && m === "update" && "title" in p).map(([, , p]) => p.title)).toEqual(["Aula de abertura"]);
  });

  it("reordena: descer aula e subir módulo gravam posições contíguas", async () => {
    await ready();
    await menu("Mais ações da aula Primeira aula");
    await pick("Descer");
    await waitFor(() => expect(lessonsOf("m1")).toEqual(["a2", "a1", "a3"]));
    expect(h.db.tables.lessons.filter((l) => l.module_id === "m1").map((l) => l.sort_order).sort()).toEqual([0, 1, 2]);

    await menu("Mais ações do módulo Fundamentos");
    await pick("Subir módulo");
    await waitFor(() => expect(h.db.tables.modules.find((m) => m.id === "m2")!.sort_order).toBe(0));
    expect(h.db.tables.modules.find((m) => m.id === "m1")!.sort_order).toBe(1);
    expect(screen.getByRole("region", { name: "Módulo 1: Fundamentos" })).toBeInTheDocument();
  });

  it("move aula para outro módulo: entra no fim e a origem fica sem buraco", async () => {
    await ready();
    await menu("Mais ações da aula Primeira aula");
    await pick("Mover para outro módulo");
    const dialog = await screen.findByRole("dialog", { name: "Mover para outro módulo" });
    expect(within(dialog).getByRole("radio", { name: /Fundamentos/ })).toHaveAttribute("aria-checked", "true");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Mover aula" })); });
    await waitFor(() => expect(lessonsOf("m2")).toEqual(["b1", "a1"]));
    expect(h.db.tables.lessons.find((l) => l.id === "a1")!.sort_order).toBe(1);
    expect(lessonsOf("m1")).toEqual(["a2", "a3"]);
    expect(h.db.tables.lessons.filter((l) => l.module_id === "m1").map((l) => l.sort_order).sort()).toEqual([0, 1]);
  });

  it("duplica a aula com o mesmo vídeo e os materiais; apagar a original não apaga o arquivo que a cópia usa", async () => {
    await ready();
    await menu("Mais ações da aula Primeira aula");
    await pick(/^Duplicar aula/);
    await screen.findByDisplayValue("Primeira aula (cópia)");
    const copy = h.db.tables.lessons.find((l) => l.title === "Primeira aula (cópia)")!;
    expect(copy).toMatchObject({ module_id: "m1", sort_order: 3, video_url: `${BUCKET}/u1/k1/videos/a1.mp4`, is_free: false });
    expect(h.db.tables.lesson_attachments.filter((a) => a.lesson_id === copy.id)).toHaveLength(1);

    await menu("Mais ações da aula Primeira aula");
    await pick("Excluir aula");
    await confirmWith("Excluir aula");
    await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a1")).toBeUndefined());
    // vídeo e material continuam em uso pela cópia
    await new Promise((r) => setTimeout(r, 20));
    expect(h.db.removed).toEqual([]);
    expect(h.db.tables.lessons.filter((l) => l.module_id === "m1").map((l) => l.sort_order).sort()).toEqual([0, 1, 2]);
  });

  it("excluir aula leva o vídeo e o material do storage depois que o banco confirma", async () => {
    await ready();
    await menu("Mais ações da aula Primeira aula");
    await pick("Excluir aula");
    await confirmWith("Excluir aula");
    await waitFor(() => expect(h.db.removed).toEqual(expect.arrayContaining(["course-content/u1/k1/videos/a1.mp4", "course-content/u1/k1/attachments/g.pdf"])));
    expect(h.db.tables.lesson_attachments).toHaveLength(0);
    expect(h.db.writes.filter(([t, m]) => t === "lessons" && m === "delete")).toHaveLength(1);
  });

  it("falha ao excluir não apaga arquivo nenhum", async () => {
    await ready();
    h.db.fail["lessons:delete"] = { message: "rede" };
    await menu("Mais ações da aula Primeira aula");
    await pick("Excluir aula");
    await confirmWith("Excluir aula");
    await new Promise((r) => setTimeout(r, 20));
    expect(h.db.tables.lessons.find((l) => l.id === "a1")).toBeDefined();
    expect(h.db.removed).toEqual([]);
  });

  it("duplica e exclui módulo (uma instrução só, com cascata)", async () => {
    await ready();
    await menu("Mais ações do módulo Fundamentos");
    await pick(/^Duplicar módulo/);
    await screen.findByRole("region", { name: "Módulo 3: Fundamentos (cópia)" });
    const copy = h.db.tables.modules.find((m) => m.title === "Fundamentos (cópia)")!;
    expect(lessonsOf(copy.id)).toHaveLength(1);

    await menu("Mais ações do módulo Fundamentos (cópia)");
    await pick("Excluir módulo");
    await confirmWith("Excluir módulo");
    await waitFor(() => expect(h.db.tables.modules.find((m) => m.id === copy.id)).toBeUndefined());
    expect(lessonsOf(copy.id)).toHaveLength(0);
    expect(h.db.writes.filter(([t, m]) => t === "modules" && m === "delete")).toHaveLength(1);
  });
});

describe("construtor: vídeo e materiais", () => {
  const goTo = async (title: string) => { await act(async () => { fireEvent.click(lessonButton(title)); }); await screen.findByDisplayValue(title); };

  it("envia o vídeo no caminho {dono}/{curso}/videos e grava na aula", async () => {
    await ready();
    await goTo("Segunda aula");
    const input = screen.getByLabelText("Escolher arquivo de vídeo");
    await act(async () => { fireEvent.change(input, { target: { files: [new File(["x"], "Aula 2.MOV", { type: "" })] } }); });
    await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a2")!.video_url).toMatch(/\/course-content\/u1\/k1\/videos\/[0-9a-f-]{36}\.mov$/));
    expect(h.db.uploads[0]).toMatch(/^course-content\/u1\/k1\/videos\/[0-9a-f-]{36}\.mov$/);
  });

  it("recusa vídeo grande ou de outro formato antes de enviar", async () => {
    await ready();
    await goTo("Segunda aula");
    const input = screen.getByLabelText("Escolher arquivo de vídeo");
    const big = new File(["x"], "aula.mp4", { type: "video/mp4" });
    Object.defineProperty(big, "size", { value: 600 * 1024 * 1024 });
    await act(async () => { fireEvent.change(input, { target: { files: [big] } }); });
    expect(await screen.findByText(/O vídeo tem 600 MB e o limite é 500 MB/)).toBeInTheDocument();
    await act(async () => { fireEvent.change(input, { target: { files: [new File(["x"], "aula.avi", { type: "video/x-msvideo" })] } }); });
    expect(await screen.findByText(/Esse formato não é aceito/)).toBeInTheDocument();
    expect(h.db.uploads).toEqual([]);
  });

  it("erro do storage aparece na própria aula e nada é gravado", async () => {
    await ready();
    await goTo("Segunda aula");
    h.db.fail["storage:upload"] = { message: "The object exceeded the maximum allowed size" };
    await act(async () => { fireEvent.change(screen.getByLabelText("Escolher arquivo de vídeo"), { target: { files: [new File(["x"], "a.mp4", { type: "video/mp4" })] } }); });
    expect(await screen.findByText(/passa do limite de tamanho do servidor/)).toBeInTheDocument();
    expect(h.db.tables.lessons.find((l) => l.id === "a2")!.video_url).toBeNull();
  });

  it("link só grava ao confirmar e só com https://", async () => {
    await ready();
    await goTo("Segunda aula");
    fireEvent.click(screen.getByRole("button", { name: "Usar um link" }));
    const field = screen.getByLabelText("Link do vídeo");
    fireEvent.change(field, { target: { value: "http://youtu.be/dQw4w9WgXcQ" } });
    await new Promise((r) => setTimeout(r, 1100));
    expect(h.db.tables.lessons.find((l) => l.id === "a2")!.video_url).toBeNull(); // digitar não grava
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Usar este link" })); });
    expect(screen.getByText(/precisa começar com https:\/\/ \(com s\)/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: "https://youtu.be/dQw4w9WgXcQ" } });
    expect(screen.getByText("YouTube reconhecido. Toca dentro da aula.")).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Usar este link" })); });
    await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a2")!.video_url).toBe("https://youtu.be/dQw4w9WgXcQ"));
  });

  it("trocar o vídeo enviado por link pede confirmação e apaga o arquivo antigo", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Trocar vídeo" }));
    fireEvent.click(screen.getByRole("button", { name: "Usar um link" }));
    fireEvent.change(screen.getByLabelText("Link do vídeo"), { target: { value: "https://vimeo.com/76979871" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Usar este link" })); });
    const confirm = await screen.findByRole("alertdialog", { name: "Trocar o vídeo enviado pelo link?" });
    await act(async () => { fireEvent.click(within(confirm).getByRole("button", { name: "Usar o link" })); });
    await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a1")!.video_url).toBe("https://vimeo.com/76979871"));
    await waitFor(() => expect(h.db.removed).toContain("course-content/u1/k1/videos/a1.mp4"));
  });

  it("remover vídeo pede confirmação", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Remover vídeo" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remover o vídeo desta aula?" });
    expect(within(confirm).getByText(/O arquivo enviado é apagado do servidor/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(confirm).getByRole("button", { name: "Manter" })); });
    expect(h.db.tables.lessons.find((l) => l.id === "a1")!.video_url).not.toBeNull();
  });

  it("vídeo enviado para aula apagada em outra aba: o arquivo sai do storage e a tela avisa", async () => {
    await ready();
    await goTo("Segunda aula");
    h.db.tables.lessons = h.db.tables.lessons.filter((l) => l.id !== "a2");
    await act(async () => { fireEvent.change(screen.getByLabelText("Escolher arquivo de vídeo"), { target: { files: [new File(["x"], "a.mp4", { type: "video/mp4" })] } }); });
    expect(await screen.findByText(/Esta aula foi excluída/)).toBeInTheDocument();
    await waitFor(() => expect(h.db.removed[0]).toMatch(/^course-content\/u1\/k1\/videos\//));
  });

  it("materiais: vários de uma vez, extensão perigosa recusada antes, os outros enviados e ligados à aula", async () => {
    await ready();
    const input = screen.getByLabelText("Escolher materiais");
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(["x"], "pagina.html", { type: "text/html" }), new File(["x"], "resumo.pdf", { type: "application/pdf" }), new File(["x"], "dados.csv", { type: "text/csv" })] } });
    });
    expect(await screen.findByText(/Arquivos .html não são aceitos por segurança/)).toBeInTheDocument();
    await waitFor(() => expect(h.db.tables.lesson_attachments.filter((a) => a.lesson_id === "a1")).toHaveLength(3));
    expect(h.db.uploads).toHaveLength(2);
    expect(h.db.uploads.every((u) => /^course-content\/u1\/k1\/attachments\/[0-9a-f-]{36}\.(pdf|csv)$/.test(u))).toBe(true);
    expect(h.db.tables.lesson_attachments.find((a) => a.file_name === "resumo.pdf")).toMatchObject({ user_id: "u1", file_type: "application/pdf" });
    expect(screen.getByText("resumo.pdf")).toBeInTheDocument();
  });

  it("material que subiu mas não foi ligado à aula é apagado do storage", async () => {
    await ready();
    h.db.fail["lesson_attachments:insert"] = { message: "rede" };
    await act(async () => { fireEvent.change(screen.getByLabelText("Escolher materiais"), { target: { files: [new File(["x"], "resumo.pdf", { type: "application/pdf" })] } }); });
    expect(await screen.findByText(/subiu, mas não foi ligado à aula/)).toBeInTheDocument();
    expect(h.db.removed).toHaveLength(1);
  });

  it("remover material confirma e apaga o arquivo", async () => {
    await ready();
    await screen.findByText("guia.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Remover guia.pdf" }));
    await confirmWith("Remover material");
    await waitFor(() => expect(h.db.removed).toContain("course-content/u1/k1/attachments/g.pdf"));
    expect(h.db.tables.lesson_attachments).toHaveLength(0);
  });
});

describe("construtor: publicar, produto e retenção", () => {
  it("publicar abre o trilho, avisa sem produto e grava", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    const dialog = await screen.findByRole("dialog", { name: "Publicar a área" });
    expect(within(dialog).getByText(/nenhuma compra libera o acesso/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Publicar área" })); });
    await waitFor(() => expect(h.db.tables.courses[0].is_published).toBe(true));
    expect(await screen.findByRole("button", { name: "Despublicar" })).toBeInTheDocument();
  });

  it("despublicar também passa pelo popup", async () => {
    seed({ is_published: true, product_id: "p1" });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Despublicar" }));
    const dialog = await screen.findByRole("dialog", { name: "Despublicar a área" });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Despublicar área" })); });
    await waitFor(() => expect(h.db.tables.courses[0].is_published).toBe(false));
  });

  it("curso retido pela equipe: aviso fixo e o popup não oferece publicar", async () => {
    seed({ admin_hold_at: "2026-12-01T00:00:00Z", admin_hold_reason: "Promessa de ganho" });
    await ready();
    expect(screen.getByRole("alert")).toHaveTextContent("A equipe tirou esta área do ar. Motivo: Promessa de ganho");
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    const dialog = await screen.findByRole("dialog", { name: "A equipe tirou esta área do ar" });
    expect(within(dialog).queryByRole("button", { name: "Publicar área" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Entendi" })).toBeInTheDocument();
  });

  it("recusa do servidor ao publicar aparece dentro do popup", async () => {
    await ready();
    h.db.fail["courses:update"] = { message: "A equipe tirou este curso do ar. Fale com o suporte." };
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    const dialog = await screen.findByRole("dialog", { name: "Publicar a área" });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Publicar área" })); });
    expect(await within(dialog).findByText("A equipe tirou este curso do ar. Fale com o suporte.")).toBeInTheDocument();
    expect(h.db.tables.courses[0].is_published).toBe(false);
  });

  it("vincula o produto pelo construtor (passo Produto do trilho)", async () => {
    await ready();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Vincular produto" })); });
    const dialog = await screen.findByRole("dialog", { name: "Detalhes da área" });
    await act(async () => { fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Produto vinculado" }), { key: "Enter" }); });
    await act(async () => { fireEvent.keyDown(await screen.findByRole("option", { name: /Método Escala 10x/ }), { key: "Enter" }); });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Salvar detalhes" })); });
    await waitFor(() => expect(h.db.tables.courses[0].product_id).toBe("p1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Vincular produto" })).toBeNull());
  });

  it("sem as funções novas no banco: sem questionário e sem contagem de alunos", async () => {
    delete h.rpcHandlers.get_member_area_capabilities;
    delete h.rpcHandlers.get_seller_course_students;
    try {
      await ready();
      expect(screen.getByText("2 módulos, 4 aulas")).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Questionário" })).toBeNull();
    } finally {
      h.rpcHandlers.get_member_area_capabilities = () => ({ data: { students: true, insights: true, quiz: true, drip: false }, error: null });
      h.rpcHandlers.get_seller_course_students = () => ({ data: [{ course_id: "k1", students: 3 }], error: null });
    }
  });

  it("questionário: valida antes de enviar e grava pela função do servidor", async () => {
    h.rpcHandlers.save_lesson_quiz = (a) => ({ data: { id: "qz", title: a._quiz.title, description: null, passing_score: a._quiz.passing_score, max_attempts: a._quiz.max_attempts, attempts: 0, questions: a._quiz.questions.map((q: any, i: number) => ({ id: `q${i}`, ...q, sort_order: i })) }, error: null });
    await ready();
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Adicionar questionário/ })); });
    fireEvent.change(screen.getByLabelText("Texto da pergunta 1"), { target: { value: "Qual o primeiro passo?" } });
    fireEvent.change(screen.getByLabelText("Alternativa 1 da pergunta 1"), { target: { value: "Oferta" } });
    fireEvent.change(screen.getByLabelText("Alternativa 2 da pergunta 1"), { target: { value: "Anúncio" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Salvar questionário" })); });
    expect(screen.getByText("Marque a alternativa certa da pergunta 1.")).toBeInTheDocument();
    expect(h.db.rpc.find(([n]) => n === "save_lesson_quiz")).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Marcar a alternativa 1 como a certa" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Salvar questionário" })); });
    await waitFor(() => expect(h.db.rpc.find(([n]) => n === "save_lesson_quiz")).toBeDefined());
    expect(h.db.rpc.find(([n]) => n === "save_lesson_quiz")![1]).toEqual({ _lesson_id: "a1", _quiz: { title: "Questionário da aula", passing_score: 70, max_attempts: 0, questions: [{ question: "Qual o primeiro passo?", options: ["Oferta", "Anúncio"], correct_index: 0, explanation: null }] } });
    delete h.rpcHandlers.save_lesson_quiz;
  });

  it("aula grátis: com a vitrine no banco, o interruptor grava is_free e o texto diz o que acontece", async () => {
    h.rpcHandlers.get_member_area_capabilities = () => ({ data: { students: true, insights: true, quiz: true, drip: true }, error: null });
    try {
      await ready();
      const sw = await screen.findByRole("switch", { name: "Aula grátis" });
      expect(sw).toHaveAttribute("aria-checked", "false");
      expect(sw).toHaveAccessibleDescription(/só quem comprou assiste/);
      await act(async () => { fireEvent.click(sw); });
      await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a1")!.is_free).toBe(true));
      expect(h.db.writes).toContainEqual(["lessons", "update", { is_free: true }]);
      expect(screen.getByRole("switch", { name: "Aula grátis" })).toHaveAccessibleDescription(/assiste a esta aula sem comprar, com a área publicada.*Materiais, questionário e dúvidas continuam só para quem comprou/);
      await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Aula grátis" })); });
      await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a1")!.is_free).toBe(false));
    } finally {
      h.rpcHandlers.get_member_area_capabilities = () => ({ data: { students: true, insights: true, quiz: true, drip: false }, error: null });
    }
  });

  it("aula grátis: sem a vitrine no banco não há interruptor; aula já marcada mostra o aviso com Desmarcar", async () => {
    h.db.tables.lessons.find((l) => l.id === "a1")!.is_free = true;
    await ready();
    expect(screen.queryByRole("switch", { name: "Aula grátis" })).toBeNull();
    expect(screen.getByText("Marcada como aula grátis")).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Desmarcar" })); });
    await waitFor(() => expect(h.db.tables.lessons.find((l) => l.id === "a1")!.is_free).toBe(false));
  });
});

describe("freeHint", () => {
  it("avisa quando a liberação programada continua valendo para quem comprou", async () => {
    const { freeHint } = await import("@/components/course/builder/features");
    expect(freeHint(false, 3)).toMatch(/^Desligada: só quem comprou assiste/);
    expect(freeHint(true, 0)).not.toMatch(/liberação programada/);
    expect(freeHint(true, 1)).toMatch(/Aula grátis não segue a liberação programada: abre na hora para todos, inclusive para quem comprou\.$/);
    expect(freeHint(true, 7)).not.toMatch(/espera/);
  });
});
