/* eslint-disable @typescript-eslint/no-explicit-any -- banco de mentira do teste */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";

/* Banco de mentira com o que a área do aluno lê e grava. As políticas são simuladas pelo que cada cenário põe nas
   tabelas (curso sem acesso = sem linha em `courses`, como a RLS faria). */
type Row = Record<string, any>;
const h = vi.hoisted(() => {
  const db: { tables: Record<string, Row[]>; fail: Record<string, any>; rpc: Array<[string, any]>; writes: Array<[string, string, any]>; rpcs: Record<string, (a: any) => any>; signed: Array<[string, any]>; auth: Record<string, any> } =
    { tables: {}, fail: {}, rpc: [], writes: [], rpcs: {}, signed: [], auth: {} };
  let seq = 0;
  const from = (table: string) => {
    const st: { mode: string; payload?: any; f: Array<(r: Row) => boolean>; single: boolean; range?: [number, number] } = { mode: "select", f: [], single: false };
    const run = () => {
      const key = `${table}:${st.mode}`;
      if (db.fail[key]) return { data: null, error: db.fail[key] };
      const rows = (db.tables[table] ??= []);
      const hit = rows.filter((r) => st.f.every((fn) => fn(r)));
      let out: Row[] = hit;
      if (st.mode === "insert") {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload];
        out = list.map((p: Row) => ({ id: `${table}-n${++seq}`, created_at: new Date(2026, 11, 19, 10, 0, seq).toISOString(), ...p }));
        rows.push(...out);
      } else if (st.mode === "upsert") {
        const p = st.payload;
        const found = rows.find((r) => r.user_id === p.user_id && r.lesson_id === p.lesson_id);
        if (found) Object.assign(found, p, { updated_at: new Date().toISOString() });
        else rows.push({ id: `${table}-n${++seq}`, completed: false, progress_seconds: 0, updated_at: new Date().toISOString(), ...p });
      } else if (st.mode === "update") hit.forEach((r) => Object.assign(r, st.payload));
      else if (st.mode === "delete") db.tables[table] = rows.filter((r) => !hit.includes(r) && !(table === "lesson_comments" && hit.some((x) => x.id === r.parent_id)));
      if (st.mode !== "select") db.writes.push([table, st.mode, st.payload ?? hit.map((r) => r.id)]);
      if (st.range) out = out.slice(st.range[0], st.range[1] + 1);
      const data = st.mode === "select" ? JSON.parse(JSON.stringify(out)) : null;
      return { data: st.single ? (data?.[0] ?? null) : data, error: null };
    };
    const b: any = {
      select: () => b,
      insert: (p: any) => { st.mode = "insert"; st.payload = p; return b; },
      upsert: (p: any) => { st.mode = "upsert"; st.payload = p; return b; },
      update: (p: any) => { st.mode = "update"; st.payload = p; return b; },
      delete: () => { st.mode = "delete"; return b; },
      eq: (c: string, v: any) => { st.f.push((r) => r[c] === v); return b; },
      in: (c: string, v: any[]) => { st.f.push((r) => v.includes(r[c])); return b; },
      order: () => b,
      limit: () => b,
      range: (a: number, z: number) => { st.range = [a, z]; return b; },
      maybeSingle: () => { st.single = true; return b; },
      then: (res: any, rej: any) => Promise.resolve().then(run).then(res, rej),
    };
    return b;
  };
  const missing = (name: string) => ({ data: null, error: { code: "PGRST202", message: `Could not find the function public.${name} in the schema cache` } });
  const listeners: Array<(e: string, s: any) => void> = [];
  const supabase = {
    from,
    rpc: (name: string, args: any) => { db.rpc.push([name, args]); const fn = db.rpcs[name]; return Promise.resolve(fn ? fn(args) : missing(name)); },
    storage: { from: () => ({ createSignedUrl: async (p: string, exp: number, o: any) => { db.signed.push([p, { exp, ...o }]); return { data: { signedUrl: `https://signed.example/${p}?e=${exp}` }, error: null }; } }) },
    functions: { invoke: (name: string, opts: any) => { db.rpc.push([`fn:${name}`, opts.body]); return Promise.resolve(db.auth[`fn:${name}`]?.(opts.body) ?? { data: null, error: null }); } },
    auth: {
      getSession: async () => ({ data: { session: db.auth.session ?? null } }),
      onAuthStateChange: (cb: any) => { listeners.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
      setSession: async () => ({ error: null }),
      signOut: async (o: any) => { db.writes.push(["auth", "signOut", o?.scope ?? "local"]); return { error: null }; },
      signUp: async () => db.auth.signUp?.() ?? ({ data: { user: { identities: [{}] }, session: null }, error: null }),
      resend: async () => ({ error: null }),
      verifyOtp: async (p: any) => { db.writes.push(["auth", "verifyOtp", p.token]); return db.auth.verifyOtp?.(p) ?? { error: null }; },
      updateUser: async (p: any) => { db.writes.push(["auth", "updateUser", p.password]); return db.auth.updateUser?.(p) ?? { error: null }; },
    },
    _emit: (e: string, s: any) => listeners.forEach((l) => l(e, s)),
  };
  return { db, supabase };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: h.supabase }));
vi.mock("@/components/Seo", () => ({ Seo: () => null }));

import MemberCourse from "@/pages/membros/MemberCourse";
import MemberHome from "@/pages/membros/MemberHome";
import MemberAuth from "@/pages/membros/MemberAuth";
import MemberLayout from "@/pages/membros/MemberLayout";
import Certificado from "@/pages/Certificado";

const ME = "u-aluno";
const OWNER = "u-dono";
const BUCKET = "https://x.supabase.co/storage/v1/object/public/course-content";
const L = (id: string, module_id: string, sort_order: number, extra: Row = {}) => ({ id, module_id, title: `Aula ${id}`, description: null, video_url: null, duration_minutes: 5, is_free: false, sort_order, ...extra });

function seed(opts: { access?: string | null; published?: boolean; owner?: string; extra?: Partial<Record<string, Row[]>> } = {}) {
  const { access = "active", published = true, owner = OWNER } = opts;
  h.db.fail = {}; h.db.rpc = []; h.db.writes = []; h.db.signed = []; h.db.auth = {};
  h.db.rpcs = {
    get_lesson_comment_authors: () => ({ data: [{ user_id: "u-ana", display_name: "Ana Paula Ribeiro", is_producer: false }, { user_id: OWNER, display_name: "Marina Duarte", is_producer: true }], error: null }),
    claim_my_pending_deliveries: () => ({ data: 0, error: null }),
  };
  const visible = published || owner === ME;
  h.db.tables = {
    courses: visible && (access === "active" || owner === ME) ? [{ id: "k1", user_id: owner, title: "Método Escala", description: null, thumbnail_url: null, is_published: published, sort_order: 0 }] : [],
    user_access: access ? [{ id: "ua1", course_id: "k1", user_id: ME, status: access, granted_at: "2026-12-01T00:00:00Z" }] : [],
    modules: [{ id: "m1", course_id: "k1", title: "Boas-vindas", description: null, sort_order: 0 }, { id: "m2", course_id: "k1", title: "Fundamentos", description: null, sort_order: 1 }],
    lessons: [
      L("a1", "m1", 0, { title: "Primeira aula", video_url: "https://youtu.be/abcdef1", is_free: true }),
      L("a2", "m1", 1, { title: "Segunda aula", video_url: `${BUCKET}/${OWNER}/k1/videos/v2.mp4` }),
      L("b1", "m2", 0, { title: "Aula de fundamentos" }),
    ],
    user_progress: [],
    lesson_attachments: [{ id: "at1", lesson_id: "a1", file_name: "guia.pdf", file_url: `${BUCKET}/${OWNER}/k1/attachments/g.pdf`, file_size: 1000, file_type: "application/pdf", created_at: "2026-11-01T00:00:00Z" }],
    quizzes: [],
    lesson_comments: [],
    lesson_notes: [],
    certificates: [],
    profiles: [{ user_id: ME, full_name: "Lucas Andrade", nickname: null }],
    ...opts.extra,
  };
}

const user = { id: ME, email: "lucas@exemplo.com", user_metadata: { full_name: "Lucas Andrade" } };
function Ctx() { return <Outlet context={{ user, name: "Lucas" }} />; }
function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}</p>; }

function open(path = "/membros-area/curso/k1") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Ctx />}>
            <Route path="/membros-area" element={<MemberHome />} />
            <Route path="/membros-area/curso/:courseId" element={<><MemberCourse /><Where /></>} />
          </Route>
          <Route path="/membros-area/login" element={<><MemberAuth /><Where /></>} />
          <Route path="/certificado/:code" element={<Certificado />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const progressRow = (lesson_id: string) => h.db.tables.user_progress.find((r) => r.user_id === ME && r.lesson_id === lesson_id);
const lessonTitle = () => screen.getAllByRole("heading", { level: 1 })[0];

beforeEach(() => seed());
afterEach(() => cleanup());

describe("curso: progresso e de onde parou", () => {
  it("concluir grava no banco e continua concluída ao abrir de novo", async () => {
    open();
    await screen.findByText("Primeira aula", { selector: "h1" });
    fireEvent.click(screen.getAllByRole("button", { name: /Concluir aula/ })[0]);
    await waitFor(() => expect(progressRow("a1")).toMatchObject({ completed: true, progress_seconds: 0 }));
    expect((await screen.findAllByText("Aula concluída")).length).toBeGreaterThan(0);
    cleanup();
    open();
    // Com a primeira concluída, o curso abre na seguinte.
    await screen.findByText("Segunda aula", { selector: "h1" });
  });

  it("desmarcar é um botão com nome e grava completed = false", async () => {
    h.db.tables.user_progress.push({ user_id: ME, lesson_id: "a1", completed: true, progress_seconds: 0, updated_at: "2026-12-10T00:00:00Z" });
    open("/membros-area/curso/k1?aula=a1");
    await screen.findByText("Primeira aula", { selector: "h1" });
    fireEvent.click(screen.getAllByRole("button", { name: "Desmarcar" })[0]);
    await waitFor(() => expect(progressRow("a1")?.completed).toBe(false));
  });

  it("erro ao concluir aparece na tela, desfaz a marca e deixa tentar de novo", async () => {
    h.db.fail["user_progress:upsert"] = { message: "network" };
    open();
    await screen.findByText("Primeira aula", { selector: "h1" });
    fireEvent.click(screen.getAllByRole("button", { name: /Concluir aula/ })[0]);
    expect(await screen.findByText(/Não salvou a aula como concluída/)).toBeInTheDocument();
    expect(screen.queryByText("Aula concluída")).toBeNull();
    delete h.db.fail["user_progress:upsert"];
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(progressRow("a1")?.completed).toBe(true));
  });

  it("abre na aula largada pela metade (a mais recente com posição)", async () => {
    h.db.tables.user_progress.push({ user_id: ME, lesson_id: "a2", completed: false, progress_seconds: 130, updated_at: "2026-12-18T00:00:00Z" });
    open();
    await screen.findByText("Segunda aula", { selector: "h1" });
    expect(screen.getAllByText(/Parou em 2:10/).length).toBeGreaterThan(0);
  });

  it("o endereço ?aula= manda e a troca de aula atualiza o endereço", async () => {
    open("/membros-area/curso/k1?aula=b1");
    await screen.findByText("Aula de fundamentos", { selector: "h1" });
    fireEvent.click(within(screen.getByRole("navigation", { name: "Outras aulas" })).getByRole("button", { name: /Segunda aula/ }));
    await screen.findByText("Segunda aula", { selector: "h1" });
    expect(screen.getByTestId("where").textContent).toContain("aula=a2");
  });

  it("vídeo enviado: abre por link assinado, guarda a posição ao pausar e conclui ao terminar", async () => {
    open("/membros-area/curso/k1?aula=a2");
    await screen.findByText("Segunda aula", { selector: "h1" });
    const video = await waitFor(() => { const v = document.querySelector("video"); expect(v).not.toBeNull(); return v as HTMLVideoElement; });
    expect(video.getAttribute("src")).toContain("https://signed.example/");
    Object.defineProperty(video, "currentTime", { value: 95, configurable: true, writable: true });
    fireEvent.pause(video);
    await waitFor(() => expect(progressRow("a2")).toMatchObject({ progress_seconds: 95 }));
    expect(progressRow("a2")?.completed).toBeFalsy();
    const upsert = h.db.writes.find((w) => w[0] === "user_progress" && w[2].progress_seconds === 95);
    expect(upsert?.[2]).not.toHaveProperty("completed");
    fireEvent.ended(video);
    await waitFor(() => expect(progressRow("a2")).toMatchObject({ completed: true }));
    expect(await screen.findByText(/A seguir: Aula de fundamentos/)).toBeInTheDocument();
  });

  it("link do vídeo vencido: pede um link novo e não mostra erro na primeira falha", async () => {
    open("/membros-area/curso/k1?aula=a2");
    const video = await waitFor(() => { const v = document.querySelector("video"); expect(v).not.toBeNull(); return v as HTMLVideoElement; });
    const before = h.db.signed.length;
    fireEvent.error(video);
    await waitFor(() => expect(h.db.signed.length).toBe(before + 1));
    expect(screen.queryByText("O vídeo não abriu")).toBeNull();
    fireEvent.error(document.querySelector("video") as HTMLVideoElement);
    expect(await screen.findByText("O vídeo não abriu")).toBeInTheDocument();
  });
});

describe("curso concluído e certificado", () => {
  const allDone = () => ["a1", "a2"].forEach((id) => h.db.tables.user_progress.push({ user_id: ME, lesson_id: id, completed: true, progress_seconds: 0, updated_at: "2026-12-10T00:00:00Z" }));

  it("certificado já emitido: mostra o link", async () => {
    allDone();
    h.db.tables.user_progress.push({ user_id: ME, lesson_id: "b1", completed: true, updated_at: "2026-12-10T00:00:00Z" });
    h.db.tables.certificates.push({ id: "c1", user_id: ME, course_id: "k1", code: "ABC123DEF456" });
    open("/membros-area/curso/k1?aula=b1");
    expect(await screen.findByText("Você concluiu o curso")).toBeInTheDocument();
    const links = await screen.findAllByRole("link", { name: /Ver certificado/ });
    expect(links[0].getAttribute("href")).toBe("/certificado/ABC123DEF456");
  });

  it("sem certificado: 'Emitir certificado' pede ao servidor uma vez e mostra o link", async () => {
    allDone();
    h.db.tables.user_progress.push({ user_id: ME, lesson_id: "b1", completed: true, updated_at: "2026-12-10T00:00:00Z" });
    h.db.rpcs.claim_my_certificate = () => { h.db.tables.certificates.push({ id: "c2", user_id: ME, course_id: "k1", code: "NEW000CODE01" }); return { data: "NEW000CODE01", error: null }; };
    open("/membros-area/curso/k1?aula=b1");
    const btn = await screen.findByRole("button", { name: "Emitir certificado" }, { timeout: 3000 });
    fireEvent.click(btn);
    await screen.findAllByRole("link", { name: /Ver certificado/ });
    expect(h.db.rpc.filter((r) => r[0] === "claim_my_certificate")).toHaveLength(1);
  });

  it("banco sem a função de emitir: não oferece o botão e diz o que fazer", async () => {
    allDone();
    h.db.tables.user_progress.push({ user_id: ME, lesson_id: "b1", completed: true, updated_at: "2026-12-10T00:00:00Z" });
    open("/membros-area/curso/k1?aula=b1");
    fireEvent.click(await screen.findByRole("button", { name: "Emitir certificado" }, { timeout: 3000 }));
    expect(await screen.findByText(/Avise o produtor/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Emitir certificado" })).toBeNull();
  });
});

describe("questionário", () => {
  const quiz = () => {
    h.db.tables.quizzes.push({ id: "qz1", lesson_id: "a1", title: "Revisão", description: null, passing_score: 70, max_attempts: 3 });
    h.db.tables.quiz_attempts = [];
    h.db.rpcs.get_quiz_questions_for_student = () => ({ data: [{ id: "q1", question: "Primeiro passo?", options: ["Oferta", "Anúncio"], explanation: "Sem oferta não vende.", sort_order: 0 }], error: null });
  };

  it("o aluno envia e quem corrige é o servidor", async () => {
    quiz();
    h.db.rpcs.grade_quiz_attempt = () => ({ data: { score: 0, passed: false, results: [{ question_id: "q1", correct_index: 0, is_correct: false }] }, error: null });
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Questionário" }));
    fireEvent.click(await screen.findByLabelText(/Anúncio/));
    fireEvent.click(screen.getByRole("button", { name: "Enviar respostas" }));
    expect(await screen.findByText("Ainda não foi desta vez")).toBeInTheDocument();
    expect(h.db.rpc.find((r) => r[0] === "grade_quiz_attempt")?.[1]).toEqual({ _quiz_id: "qz1", _answers: { q1: 1 } });
    expect(screen.getByText("Sem oferta não vende.")).toBeInTheDocument();
    expect(screen.getByText("Resposta certa")).toBeInTheDocument();
  });

  it("limite de tentativas vem do servidor e aparece na tela", async () => {
    quiz();
    h.db.rpcs.grade_quiz_attempt = () => ({ data: null, error: { message: "Max attempts reached" } });
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Questionário" }));
    fireEvent.click(await screen.findByLabelText(/Oferta/));
    fireEvent.click(screen.getByRole("button", { name: "Enviar respostas" }));
    expect(await screen.findByText(/já usou todas as tentativas/)).toBeInTheDocument();
  });

  it("na prévia do dono corrige aqui com o gabarito do dono e não grava tentativa", async () => {
    seed({ owner: ME });
    h.db.rpcs.get_lesson_quiz_for_owner = () => ({ data: { id: "qz1", title: "Revisão", description: null, passing_score: 70, max_attempts: 3, questions: [{ id: "q1", question: "Primeiro passo?", options: ["Oferta", "Anúncio"], correct_index: 0, explanation: null, sort_order: 0 }] }, error: null });
    h.db.rpcs.grade_quiz_attempt = () => { throw new Error("não pode ser chamado"); };
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Questionário" }));
    fireEvent.click(await screen.findByLabelText(/Oferta/));
    fireEvent.click(screen.getByRole("button", { name: "Enviar respostas" }));
    expect(await screen.findByText("Você passou")).toBeInTheDocument();
    expect(h.db.rpc.some((r) => r[0] === "grade_quiz_attempt")).toBe(false);
  });

  it("teclado: as setas trocam de aba, não de aula", async () => {
    quiz();
    open("/membros-area/curso/k1?aula=a1");
    const first = await screen.findByRole("tab", { name: "Sobre a aula" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /Materiais/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Primeira aula", { selector: "h1" })).toBeInTheDocument();
  });
});

describe("comentários, materiais e anotações", () => {
  it("nomes curtos e excluir pede confirmação avisando das respostas", async () => {
    h.db.tables.lesson_comments.push(
      { id: "c1", lesson_id: "a1", user_id: ME, parent_id: null, content: "Minha dúvida", created_at: "2026-12-18T10:00:00Z" },
      { id: "c2", lesson_id: "a1", user_id: OWNER, parent_id: "c1", content: "Resposta do produtor", created_at: "2026-12-18T11:00:00Z" },
      { id: "c3", lesson_id: "a1", user_id: "u-ana", parent_id: null, content: "Outra pergunta", created_at: "2026-12-18T12:00:00Z" },
    );
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Dúvidas" }));
    expect(await screen.findByText("Ana R.")).toBeInTheDocument();
    expect(screen.getByText("Marina D.")).toBeInTheDocument();
    expect(screen.queryByText("Ana Paula Ribeiro")).toBeNull();
    // Só o próprio comentário tem "Excluir".
    expect(screen.getAllByRole("button", { name: "Excluir" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText(/A resposta a este comentário também sai/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(h.db.tables.lesson_comments.map((c) => c.id)).toEqual(["c3"]));
  });

  it("publicar: erro na tela e o texto não se perde", async () => {
    h.db.fail["lesson_comments:insert"] = { message: "x" };
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Dúvidas" }));
    const box = await screen.findByLabelText("Escreva sua dúvida ou comentário");
    fireEvent.change(box, { target: { value: "Como faço?" } });
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    expect(await screen.findByText(/Não publicou/)).toBeInTheDocument();
    expect((box as HTMLTextAreaElement).value).toBe("Como faço?");
  });

  it("material baixa por link assinado criado no clique, com o nome do arquivo", async () => {
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: /Materiais/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Baixar guia.pdf" }));
    await waitFor(() => expect(h.db.signed.find((s) => s[0].endsWith("attachments/g.pdf"))?.[1]).toMatchObject({ exp: 600, download: "guia.pdf" }));
  });

  it("anotação grava com o minuto, e na prévia nada é gravado", async () => {
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Anotações" }));
    fireEvent.change(await screen.findByLabelText("Texto da anotação"), { target: { value: "Lembrar disso" } });
    fireEvent.change(screen.getByLabelText("Minuto do vídeo, opcional"), { target: { value: "4:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar anotação" }));
    await waitFor(() => expect(h.db.tables.lesson_notes[0]).toMatchObject({ content: "Lembrar disso", timestamp_seconds: 270, user_id: ME }));

    cleanup();
    seed({ owner: ME });
    open("/membros-area/curso/k1?aula=a1");
    fireEvent.click(await screen.findByRole("tab", { name: "Anotações" }));
    expect(await screen.findByText(/Na prévia as anotações não são salvas/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salvar anotação" })).toBeDisabled();
  });
});

describe("quem pode ver", () => {
  it("dono em prévia: aviso na tela e concluir não grava nada", async () => {
    seed({ owner: ME });
    open("/membros-area/curso/k1?aula=a1");
    expect(await screen.findByText(/Prévia do produtor/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /Concluir aula/ })[0]);
    await screen.findAllByText("Aula concluída");
    expect(h.db.writes.filter((w) => w[0] === "user_progress")).toHaveLength(0);
  });

  it("dono em prévia de área em rascunho também abre", async () => {
    seed({ owner: ME, published: false, access: null });
    open("/membros-area/curso/k1?aula=a1");
    expect(await screen.findByText(/Prévia do produtor/)).toBeInTheDocument();
  });

  it("sem acesso: explica e oferece 'Atualizar acesso'", async () => {
    seed({ access: null });
    open();
    expect(await screen.findByText("Você ainda não tem acesso a este curso")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Atualizar acesso/ }));
    expect(await screen.findByText(/Ainda não encontramos uma compra paga/)).toBeInTheDocument();
    expect(h.db.rpc.some((r) => r[0] === "claim_my_pending_deliveries")).toBe(true);
  });

  it("curso despublicado com acesso ativo: 'fora do ar', não 'sem acesso'", async () => {
    seed({ published: false });
    open();
    expect(await screen.findByText("Este curso está fora do ar")).toBeInTheDocument();
  });

  it("acesso encerrado: diz que terminou", async () => {
    seed({ access: "revoked" });
    open();
    expect(await screen.findByText("Seu acesso a este curso terminou")).toBeInTheDocument();
  });

  it("aula grátis: conta sem compra vê a vitrine; só a grátis abre e nada é gravado", async () => {
    seed({ access: null });
    h.db.rpcs.get_course_showcase = () => ({ data: { course: { id: "k1", title: "Método Escala", description: null, thumbnail_url: null }, modules: [{ id: "m1", title: "Boas-vindas", sort_order: 0, lessons: [{ id: "a1", module_id: "m1", title: "Primeira aula", sort_order: 0, is_free: true, description: "Grátis", video_url: "https://youtu.be/abcdef1", duration_minutes: 5 }, { id: "a2", module_id: "m1", title: "Segunda aula", sort_order: 1, is_free: false, description: null, video_url: null, duration_minutes: 5 }] }] }, error: null });
    open();
    expect(await screen.findByText("Primeira aula", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText(/Você está vendo as aulas grátis/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Concluir aula/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Dúvidas" })).toBeNull();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Outras aulas" })).getByRole("button", { name: /Segunda aula/ }));
    expect((await screen.findAllByText("Aula para quem comprou o curso")).length).toBeGreaterThan(0);
  });

  it("liberação programada: aula trancada aparece com a data e sem conteúdo", async () => {
    h.db.rpcs.get_course_release_schedule = () => ({ data: [{ lesson_id: "b2", module_id: "m2", title: "Aula bônus", sort_order: 1, duration_minutes: 10, release_at: "2099-01-12T15:00:00Z" }], error: null });
    open("/membros-area/curso/k1?aula=b2");
    expect(await screen.findByText("Aula bônus", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getAllByText(/abre em 12 de janeiro/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Concluir aula/ })).toBeNull();
    expect(document.querySelector("iframe, video")).toBeNull();
    expect(screen.getAllByText(/0 de 4 aulas concluídas/).length).toBeGreaterThan(0);
  });

  it("banco sem a liberação programada: curso abre normal, sem cadeado", async () => {
    open();
    await screen.findByText("Primeira aula", { selector: "h1" });
    expect(h.db.rpc.some((r) => r[0] === "get_course_release_schedule")).toBe(true);
    expect(screen.getAllByText(/0 de 3 aulas concluídas/).length).toBeGreaterThan(0);
  });

  it("sessão expirada no meio: tela pede para entrar de novo e volta para a aula", async () => {
    h.db.fail["courses:select"] = { code: "PGRST301", message: "JWT expired" };
    open("/membros-area/curso/k1?aula=a2");
    const link = await screen.findByRole("link", { name: "Entrar de novo" }, { timeout: 3000 });
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain("voltar=/membros-area/curso/k1?aula=a2");
  });
});

describe("início", () => {
  it("continuar aponta para a aula certa e certificados ficam na lista", async () => {
    h.db.tables.courses[0].modules = undefined;
    h.db.tables.user_progress.push({ user_id: ME, lesson_id: "a1", completed: true, progress_seconds: 0, updated_at: "2026-12-10T00:00:00Z" }, { user_id: ME, lesson_id: "a2", completed: false, progress_seconds: 75, updated_at: "2026-12-18T00:00:00Z" });
    h.db.tables.certificates.push({ id: "c1", user_id: ME, course_id: "k9", code: "AAA111BBB222", course_title: "Outro curso", issued_at: "2026-12-01T15:00:00Z" });
    // O banco devolve o curso com os módulos e aulas aninhados.
    const orig = h.supabase.from;
    (h.supabase as any).from = (t: string) => {
      const b = orig(t);
      if (t !== "courses") return b;
      const then = b.then;
      b.then = (res: any, rej: any) => then((r: any) => res({ ...r, data: Array.isArray(r.data) ? r.data.map((c: Row) => ({ ...c, modules: h.db.tables.modules.filter((m) => m.course_id === c.id).map((m) => ({ ...m, lessons: h.db.tables.lessons.filter((l) => l.module_id === m.id) })) })) : r.data }), rej);
      return b;
    };
    try {
      open("/membros-area");
      const cont = await screen.findByText("Continue de onde parou");
      expect(cont.closest("a")?.getAttribute("href")).toBe("/membros-area/curso/k1?aula=a2");
      expect(screen.getByText("Parou em 1:15")).toBeInTheDocument();
      expect(await screen.findByText("Outro curso")).toBeInTheDocument();
      expect(screen.getByText(/Emitido em 1 de dezembro de 2026/)).toBeInTheDocument();
    } finally {
      (h.supabase as any).from = orig;
    }
  });

  it("sem curso: estado vazio com 'Atualizar acesso' e resultado na tela", async () => {
    seed({ access: null });
    open("/membros-area");
    expect(await screen.findByText("Nenhum curso por aqui ainda")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Atualizar acesso/ }));
    expect(await screen.findByText(/Nenhuma compra nova/)).toBeInTheDocument();
  });

  it("falha ao ler certificados vira aviso com 'Tentar de novo', não lista vazia", async () => {
    h.db.fail["certificates:select"] = { message: "x" };
    open("/membros-area");
    expect(await screen.findByText("Seus certificados não carregaram.", undefined, { timeout: 3000 })).toBeInTheDocument();
  });
});

describe("entrada", () => {
  const fill = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("login passa pelo gated-login e volta para a aula pedida", async () => {
    h.db.auth["fn:gated-login"] = () => ({ data: { success: true, access_token: "a", refresh_token: "r" }, error: null });
    open("/membros-area/login?voltar=%2Fmembros-area%2Fcurso%2Fk1%3Faula%3Da2&motivo=sessao");
    expect(await screen.findByText(/Sua sessão terminou/)).toBeInTheDocument();
    fill("E-mail", "lucas@exemplo.com");
    fill("Senha", "Segredo123");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/membros-area/curso/k1?aula=a2"));
    expect(h.db.rpc.find((r) => r[0] === "fn:gated-login")?.[1]).toMatchObject({ scope: "member", email: "lucas@exemplo.com" });
  });

  it("conta bloqueada e servidor fora do ar têm mensagens próprias", async () => {
    h.db.auth["fn:gated-login"] = () => ({ data: { success: false, code: "account_blocked", error: "x" }, error: null });
    open("/membros-area/login");
    await screen.findByRole("heading", { name: "Entrar" });
    fill("E-mail", "lucas@exemplo.com");
    fill("Senha", "x");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText(/conta está bloqueada/)).toBeInTheDocument();
    h.db.auth["fn:gated-login"] = () => ({ data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status: 500 } } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText(/servidor está com problema/)).toBeInTheDocument();
  });

  it("pedir código com limite estourado (429) NÃO diz que enviou", async () => {
    h.db.auth["fn:password-reset-request"] = () => ({ data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status: 429 } } });
    open("/membros-area/login");
    fireEvent.click(await screen.findByRole("button", { name: "Esqueci a senha" }));
    fill("E-mail", "lucas@exemplo.com");
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    expect(await screen.findByText(/pediu códigos demais/)).toBeInTheDocument();
    expect(screen.queryByText(/o código chega em instantes/)).toBeNull();
  });

  it("trocar a senha: código conferido uma vez só, sessões encerradas e volta para entrar", async () => {
    let calls = 0;
    h.db.auth.updateUser = () => (++calls === 1 ? { error: { message: "New password should be different from the old password." } } : { error: null });
    open("/membros-area/login");
    fireEvent.click(await screen.findByRole("button", { name: "Esqueci a senha" }));
    fill("E-mail", "lucas@exemplo.com");
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    await screen.findByRole("heading", { name: "Criar nova senha" });
    fill("Código", "123456");
    fill("Nova senha", "NovaSenha1");
    fill("Repita a nova senha", "NovaSenha1");
    fireEvent.click(screen.getByRole("button", { name: "Salvar nova senha" }));
    expect(await screen.findByText(/diferente da anterior/)).toBeInTheDocument();
    fill("Nova senha", "OutraSenha2");
    fill("Repita a nova senha", "OutraSenha2");
    fireEvent.click(screen.getByRole("button", { name: "Salvar nova senha" }));
    expect(await screen.findByText(/Senha trocada/)).toBeInTheDocument();
    expect(h.db.writes.filter((w) => w[1] === "verifyOtp")).toHaveLength(1);
    expect(h.db.writes.some((w) => w[1] === "signOut" && w[2] === "global")).toBe(true);
    expect(screen.getByRole("heading", { name: "Entrar" })).toBeInTheDocument();
  });

  it("primeiro acesso com confirmação de e-mail ligada mostra o passo a passo e o reenviar", async () => {
    open("/membros-area/login?modo=criar");
    await screen.findByRole("heading", { name: "Primeiro acesso" });
    fill("Seu nome", "Lucas Andrade");
    fill("E-mail", "lucas@exemplo.com");
    fill("Crie uma senha", "Segredo123");
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(await screen.findByRole("heading", { name: "Confirme seu e-mail" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reenviar o e-mail em/ })).toBeDisabled();
  });
});

describe("moldura", () => {
  function shell(path: string) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/membros-area" element={<MemberLayout />}>
              <Route index element={<p>Início</p>} />
              <Route path="curso/:courseId" element={<p>Curso</p>} />
            </Route>
            <Route path="/membros-area/login" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("sem sessão manda para a entrada guardando a aula", async () => {
    shell("/membros-area/curso/k1?aula=a2");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/membros-area/login?voltar=${encodeURIComponent("/membros-area/curso/k1?aula=a2")}`));
  });

  it("sessão que termina com a página aberta avisa o motivo; 'Certificados' só aparece com certificado", async () => {
    h.db.auth.session = { user };
    shell("/membros-area");
    await screen.findByText("Início");
    expect(screen.queryByRole("link", { name: "Certificados" })).toBeNull();
    act(() => { (h.supabase as any)._emit("SIGNED_OUT", null); });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toContain("motivo=sessao"));
  });
});

describe("certificado público", () => {
  it("erro de rede não vira 'não encontrado'", async () => {
    h.db.rpcs.verify_certificate = () => ({ data: null, error: { message: "Failed to fetch" } });
    open("/certificado/ABC123DEF456");
    expect(await screen.findByText("Não deu para conferir o certificado agora", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText("Certificado não encontrado")).toBeNull();
  });

  it("mostra nome, curso, aulas e a data no horário de Brasília", async () => {
    h.db.rpcs.verify_certificate = () => ({ data: [{ id: "c", code: "ABC123DEF456", course_title: "Método Escala", student_name: "Lucas Andrade", total_lessons: 12, issued_at: "2026-12-02T01:30:00Z" }], error: null });
    open("/certificado/ABC123DEF456");
    expect(await screen.findByRole("heading", { name: "Lucas Andrade" })).toBeInTheDocument();
    expect(screen.getByText("concluiu as 12 aulas do curso")).toBeInTheDocument();
    // 01:30 UTC do dia 2 ainda é dia 1 em Brasília.
    expect(screen.getByText("1 de dezembro de 2026")).toBeInTheDocument();
  });
});
