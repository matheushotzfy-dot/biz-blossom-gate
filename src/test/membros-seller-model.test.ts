import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: () => ({}) }, rpc: vi.fn() } }));

import {
  biggestDrop, checkAttachmentFile, checkCoverFile, checkVideoFile, courseReadiness, emptyQuiz, isMissingFunction, moveBy, moveLessonToModule,
  nextOrder, publishErrorMessage, publishWarnings, quizErrorMessage, quizPayload, quizProblem, renumber, storageErrorMessage, studentPreviewPath,
  MB,
} from "@/components/course/builder/builderModel";
import { SaveQueue } from "@/components/course/builder/saveQueue";
import { describeVideo, extractYouTubeId, isValidVideoLink } from "@/lib/videoUrl";
import { coverPathFromUrl } from "@/components/course/courseApi";
import { formatFileSize } from "@/components/course/builder/videoUtils";
import type { BuilderLesson, BuilderModule } from "@/components/course/builder/types";

const lesson = (id: string, module_id: string, sort_order: number): BuilderLesson => ({ id, module_id, title: id, description: null, video_url: null, duration_minutes: 0, is_free: false, sort_order, drip_days: 0 });
const mod = (id: string, lessons: BuilderLesson[], sort_order = 0): BuilderModule => ({ id, course_id: "c1", title: id, description: null, sort_order, lessons });
const BUCKET = "https://x.supabase.co/storage/v1/object/public/course-content";

describe("ordem dos módulos e aulas", () => {
  it("novo item entra depois do maior sort_order", () => {
    expect(nextOrder([])).toBe(0);
    expect(nextOrder([{ sort_order: 0 }, { sort_order: 4 }, { sort_order: null }])).toBe(5);
  });

  it("subir e descer trocam vizinhos e não passam das pontas", () => {
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(moveBy(list, "b", -1)!.map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(moveBy(list, "b", 1)!.map((x) => x.id)).toEqual(["a", "c", "b"]);
    expect(moveBy(list, "a", -1)).toBeNull();
    expect(moveBy(list, "c", 1)).toBeNull();
    expect(moveBy(list, "zz", 1)).toBeNull();
  });

  it("renumera contíguo e mantém o mesmo objeto quando a posição não mudou", () => {
    const a = { sort_order: 0 }; const b = { sort_order: 5 };
    const out = renumber([a, b]);
    expect(out.map((x) => x.sort_order)).toEqual([0, 1]);
    expect(out[0]).toBe(a);
    expect(out[1]).not.toBe(b);
  });

  it("mover aula de módulo: entra no fim do destino e a origem fica sem buraco", () => {
    const mods = [mod("m1", [lesson("a", "m1", 0), lesson("b", "m1", 1), lesson("c", "m1", 2)]), mod("m2", [lesson("d", "m2", 0)], 1)];
    const plan = moveLessonToModule(mods, "a", "m2")!;
    expect(plan.modules[0].lessons.map((l) => [l.id, l.sort_order])).toEqual([["b", 0], ["c", 1]]);
    expect(plan.modules[1].lessons.map((l) => [l.id, l.module_id, l.sort_order])).toEqual([["d", "m2", 0], ["a", "m2", 1]]);
    // grava a aula movida e só as que mudaram de posição
    expect(plan.changed).toEqual([{ id: "a", module_id: "m2", sort_order: 1 }, { id: "b", module_id: "m1", sort_order: 0 }, { id: "c", module_id: "m1", sort_order: 1 }]);
    expect(moveLessonToModule(mods, "a", "m1")).toBeNull();
    expect(moveLessonToModule(mods, "zz", "m2")).toBeNull();
  });

  it("mover a última aula não regrava as outras", () => {
    const mods = [mod("m1", [lesson("a", "m1", 0), lesson("b", "m1", 1)]), mod("m2", [], 1)];
    expect(moveLessonToModule(mods, "b", "m2")!.changed).toEqual([{ id: "b", module_id: "m2", sort_order: 0 }]);
  });
});

describe("arquivos: caminho, limite e tipo antes de enviar", () => {
  it("vídeo: aceita MP4/WebM/MOV e .mov/.m4v que chegam sem tipo", () => {
    expect(checkVideoFile({ name: "aula.mp4", type: "video/mp4", size: 10 * MB })).toMatchObject({ ok: true, contentType: "video/mp4", extension: "mp4" });
    expect(checkVideoFile({ name: "Aula Final.MOV", type: "", size: MB })).toMatchObject({ ok: true, contentType: "video/quicktime", extension: "mov" });
    expect(checkVideoFile({ name: "clip.m4v", type: "", size: MB })).toMatchObject({ ok: true, contentType: "video/mp4" });
    expect(checkVideoFile({ name: "clip", type: "video/webm", size: MB })).toMatchObject({ ok: true, extension: "webm" });
  });

  it("vídeo: recusa formato desconhecido, vazio e acima de 500 MB com o tamanho na mensagem", () => {
    expect(checkVideoFile({ name: "aula.avi", type: "video/x-msvideo", size: MB }).error).toMatch(/formato não é aceito/);
    expect(checkVideoFile({ name: "a.mp4", type: "video/mp4", size: 0 }).ok).toBe(false);
    const big = checkVideoFile({ name: "a.mp4", type: "video/mp4", size: 501 * MB });
    expect(big.ok).toBe(false);
    expect(big.error).toContain("501 MB");
    expect(checkVideoFile({ name: "a.mp4", type: "video/mp4", size: 500 * MB }).ok).toBe(true);
  });

  it("material: recusa as extensões que o storage barra, antes de enviar", () => {
    for (const name of ["pagina.html", "x.HTM", "logo.svg", "script.js", "feed.xml", "a.mjs"]) {
      const r = checkAttachmentFile({ name, type: "text/html", size: 100 });
      expect(r.ok, name).toBe(false);
      expect(r.error).toMatch(/não são aceitos por segurança/);
    }
  });

  it("material: aceita tipos da lista, sem tipo vira octet-stream e respeita 50 MB", () => {
    expect(checkAttachmentFile({ name: "guia.pdf", type: "application/pdf", size: MB })).toMatchObject({ ok: true, contentType: "application/pdf", extension: "pdf" });
    expect(checkAttachmentFile({ name: "planilha.xlsx", type: "", size: MB })).toMatchObject({ ok: true, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    expect(checkAttachmentFile({ name: "LEIAME", type: "", size: 10 })).toMatchObject({ ok: true, contentType: "application/octet-stream", extension: "bin" });
    expect(checkAttachmentFile({ name: "a.exe", type: "application/x-msdownload", size: 10 }).error).toMatch(/não é aceito/);
    expect(checkAttachmentFile({ name: "a.pdf", type: "application/pdf", size: 51 * MB }).error).toContain("51 MB");
  });

  it("capa: mesma regra no criar e no editar (JPG, PNG, WebP até 5 MB)", () => {
    expect(checkCoverFile({ name: "c.png", type: "image/png", size: MB })).toMatchObject({ ok: true, extension: "png" });
    expect(checkCoverFile({ name: "c.jpeg", type: "", size: MB })).toMatchObject({ ok: true, extension: "jpg" });
    expect(checkCoverFile({ name: "c.gif", type: "image/gif", size: MB }).ok).toBe(false);
    expect(checkCoverFile({ name: "c.svg", type: "image/svg+xml", size: 10 }).ok).toBe(false);
    expect(checkCoverFile({ name: "c.png", type: "image/png", size: 6 * MB }).error).toContain("6 MB");
  });

  it("erro do storage vira texto que diz o que fazer, não 'confira a conexão' para tudo", () => {
    expect(storageErrorMessage({ message: "mime type video/x not supported" }, "vídeo")).toMatch(/formato de vídeo não é aceito/);
    expect(storageErrorMessage({ message: "The object exceeded the maximum allowed size" }, "vídeo")).toMatch(/passa do limite/);
    expect(storageErrorMessage({ message: "new row violates row-level security policy" }, "arquivo")).toMatch(/recusou/);
    expect(storageErrorMessage({ message: "Failed to fetch" }, "arquivo")).toMatch(/Confira a conexão/);
  });

  it("capa antiga só é apagada se estiver na pasta do próprio dono", () => {
    const base = "https://x.supabase.co/storage/v1/object/public/product-images";
    expect(coverPathFromUrl(`${base}/u1/thumbnails/a.png?v=1`, "u1")).toBe("u1/thumbnails/a.png");
    expect(coverPathFromUrl(`${base}/u2/thumbnails/a.png`, "u1")).toBeNull();
    expect(coverPathFromUrl("https://cdn.exemplo.com/a.png", "u1")).toBeNull();
    expect(coverPathFromUrl(null, "u1")).toBeNull();
  });

  it("tamanho em português", () => {
    expect(formatFileSize(2340000)).toBe("2,2 MB");
    expect(formatFileSize(48200)).toBe("47,1 KB");
    expect(formatFileSize(10)).toBe("10 B");
  });
});

describe("vídeo: uma classificação só (seller e aluno)", () => {
  it("YouTube em todos os formatos comuns", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?t=10",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ?si=x",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    ]) expect(extractYouTubeId(url), url).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://www.youtube.com/channel/abc")).toBeNull();
    expect(extractYouTubeId("https://notyoutube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("describeVideo separa arquivo, players e link solto", () => {
    expect(describeVideo(`${BUCKET}/u1/c1/videos/a.mp4`)).toMatchObject({ kind: "file", source: "Arquivo enviado" });
    expect(describeVideo("https://cdn.exemplo.com/aula.MOV?x=1")).toMatchObject({ kind: "file" });
    expect(describeVideo("https://youtu.be/dQw4w9WgXcQ")).toMatchObject({ kind: "youtube", embedUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ" });
    expect(describeVideo("https://vimeo.com/76979871")).toMatchObject({ kind: "vimeo", embedUrl: "https://player.vimeo.com/video/76979871" });
    expect(describeVideo("https://fast.wistia.net/embed/iframe/abc")).toMatchObject({ kind: "embed", source: "Wistia" });
    expect(describeVideo("https://iframe.mediadelivery.net/embed/1/2")).toMatchObject({ kind: "embed", source: "Bunny" });
    expect(describeVideo("https://www.loom.com/share/abc")).toMatchObject({ kind: "link", source: "loom.com" });
    expect(describeVideo("http://youtu.be/dQw4w9WgXcQ").kind).toBe("none");
    expect(describeVideo("javascript:alert(1)").kind).toBe("none");
    expect(describeVideo("").kind).toBe("none");
  });

  it("link aceito só com https:// e endereço de verdade", () => {
    expect(isValidVideoLink("https://youtu.be/abc")).toBe(true);
    expect(isValidVideoLink("http://youtu.be/abc")).toBe(false);
    expect(isValidVideoLink("https://")).toBe(false);
    expect(isValidVideoLink("https://localhost")).toBe(false);
    expect(isValidVideoLink("youtu.be/abc")).toBe(false);
    expect(isValidVideoLink("")).toBe(false);
  });
});

describe("pronta para vender: conteúdo, produto e publicação", () => {
  it("diz qual é o próximo passo", () => {
    expect(courseReadiness({ lessons: 0, productId: null, published: false }).nextStep).toBe("content");
    expect(courseReadiness({ lessons: 3, productId: null, published: true }).nextStep).toBe("product");
    const r = courseReadiness({ lessons: 3, productId: "p1", productName: "Método", published: false });
    expect(r.nextStep).toBe("publish");
    expect(r.steps[1].detail).toBe("Método");
    expect(r.doneCount).toBe(2);
    expect(courseReadiness({ lessons: 1, productId: "p1", published: true }).live).toBe(true);
  });

  it("área retida pela equipe nunca conta como no ar", () => {
    const r = courseReadiness({ lessons: 3, productId: "p1", published: true, held: true });
    expect(r.live).toBe(false);
    expect(r.steps[2].detail).toBe("Tirada do ar pela equipe");
  });

  it("publicar avisa sem aula e sem produto", () => {
    const w = publishWarnings(courseReadiness({ lessons: 0, productId: null, published: false }));
    expect(w).toHaveLength(2);
    expect(w[1]).toMatch(/nenhuma compra libera o acesso/);
    expect(publishWarnings(courseReadiness({ lessons: 2, productId: "p", published: false }))).toEqual([]);
  });

  it("erro de publicar: a mensagem da equipe vai como está", () => {
    expect(publishErrorMessage("A equipe tirou este curso do ar. Fale com o suporte.", true)).toBe("A equipe tirou este curso do ar. Fale com o suporte.");
    expect(publishErrorMessage("timeout", true)).toMatch(/publicar/);
    expect(publishErrorMessage(null, false)).toMatch(/despublicar/);
  });

  it("prévia do aluno abre na aula", () => {
    expect(studentPreviewPath("k1", "l 2")).toBe("/membros-area/curso/k1?aula=l%202");
    expect(studentPreviewPath("k1")).toBe("/membros-area/curso/k1");
  });
});

describe("questionário: mesmas regras do save_lesson_quiz", () => {
  const valid = () => ({ ...emptyQuiz(), questions: [{ key: "a", question: "2+2?", options: ["3", "4"], correctIndex: 1, explanation: "" }] });
  it("aceita um questionário completo e monta o corpo do servidor", () => {
    expect(quizProblem(valid())).toBeNull();
    expect(quizPayload({ ...valid(), title: "  " })).toEqual({ title: "Questionário da aula", passing_score: 70, max_attempts: 0, questions: [{ question: "2+2?", options: ["3", "4"], correct_index: 1, explanation: null }] });
  });
  it("aponta a pergunta com problema", () => {
    const q = valid();
    expect(quizProblem({ ...q, questions: [{ ...q.questions[0], correctIndex: null }] })).toEqual({ message: "Marque a alternativa certa da pergunta 1.", question: 0 });
    expect(quizProblem({ ...q, questions: [{ ...q.questions[0], options: ["só uma"], correctIndex: 0 }] })?.message).toMatch(/2 a 6 alternativas/);
    expect(quizProblem({ ...q, questions: [{ ...q.questions[0], options: ["a", " "] }] })?.message).toMatch(/alternativa vazia/);
    expect(quizProblem({ ...q, questions: [q.questions[0], { ...q.questions[0], question: "" }] })).toEqual({ message: "A pergunta 2 está sem texto.", question: 1 });
    expect(quizProblem({ ...q, passingScore: 101 })?.message).toMatch(/0 a 100/);
    expect(quizProblem({ ...q, maxAttempts: 21 })?.message).toMatch(/tentativas/);
    expect(quizProblem({ ...q, questions: [] })?.message).toMatch(/pelo menos uma/);
  });
  it("traduz o erro do servidor", () => {
    expect(quizErrorMessage("Questionário: marque a alternativa certa da pergunta 2.")).toBe("marque a alternativa certa da pergunta 2.");
    expect(quizErrorMessage("Access denied")).toMatch(/não pode editar/);
    expect(quizErrorMessage("boom")).toMatch(/conexão/);
  });
  it("reconhece função que ainda não existe no banco", () => {
    expect(isMissingFunction({ code: "PGRST202" })).toBe(true);
    expect(isMissingFunction({ message: "Could not find the function public.get_course_insights" })).toBe(true);
    expect(isMissingFunction({ message: "Access denied" })).toBe(false);
    expect(isMissingFunction(null)).toBe(false);
  });
});

describe("estatísticas: maior queda entre aulas seguidas", () => {
  const s = (id: string, completed: number) => ({ lesson_id: id, title: id, module_id: "m", module_title: "M", completed });
  it("acha o par com mais alunos perdidos", () => {
    expect(biggestDrop([s("a", 9), s("b", 8), s("c", 3), s("d", 3)])).toMatchObject({ from: { lesson_id: "b" }, to: { lesson_id: "c" }, lost: 5 });
    expect(biggestDrop([s("a", 0), s("b", 0)])).toBeNull();
    expect(biggestDrop([s("a", 1)])).toBeNull();
  });
});

describe("fila de gravação do construtor", () => {
  const deferred = () => { let resolve!: () => void; let reject!: (e: unknown) => void; const p = new Promise<void>((res, rej) => { resolve = res; reject = rej; }); return { p, resolve, reject }; };

  it("um pedido por vez por chave: o valor mais novo sai depois e nunca antes do velho", async () => {
    const q = new SaveQueue();
    const sent: string[] = [];
    const first = deferred();
    const write = vi.fn(async (v: string) => { sent.push(v); if (v === "a") await first.p; });
    q.set("l1:title", "a", write);
    q.set("l1:title", "ab", write);
    q.set("l1:title", "abc", write);
    expect(sent).toEqual(["a"]); // o segundo espera o primeiro voltar
    first.resolve();
    await q.flush();
    expect(sent).toEqual(["a", "abc"]); // "ab" foi substituído pelo mais novo
    expect(q.state()).toMatchObject({ saving: false, failed: 0 });
  });

  it("chaves diferentes não se esperam", () => {
    const q = new SaveQueue();
    const write = vi.fn(() => new Promise<void>(() => {}));
    q.set("l1:title", "x", write);
    q.set("l1:description", "y", write);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("espera o atraso antes de gravar e o flush manda na hora", async () => {
    vi.useFakeTimers();
    const q = new SaveQueue();
    const write = vi.fn(async () => {});
    q.set("k", 1, write, 900);
    expect(write).not.toHaveBeenCalled();
    expect(q.state().saving).toBe(true);
    await q.flush();
    expect(write).toHaveBeenCalledWith(1);
    vi.useRealTimers();
  });

  it("guarda a falha, avisa o estado e tenta de novo com o mesmo valor", async () => {
    const states: number[] = [];
    const q = new SaveQueue((s) => states.push(s.failed));
    let fail = true;
    const write = vi.fn(async () => { if (fail) throw new Error("rede"); });
    q.set("k", "v", write, 0, "title");
    await q.flush();
    expect(q.state().failed).toBe(1);
    expect(q.failedLabels()).toEqual(["title"]);
    fail = false;
    await q.retry();
    expect(write).toHaveBeenLastCalledWith("v");
    expect(q.state().failed).toBe(0);
    expect(states).toContain(1);
  });

  it("valor novo gravado com sucesso apaga a falha antiga da mesma chave", async () => {
    const q = new SaveQueue();
    const write = vi.fn(async (v: string) => { if (v === "velho") throw new Error("x"); });
    q.set("k", "velho", write);
    await q.flush();
    expect(q.state().failed).toBe(1);
    q.set("k", "novo", write);
    await q.flush();
    expect(q.state().failed).toBe(0);
  });

  it("drop esquece o que esperava (aula apagada) e não grava", async () => {
    vi.useFakeTimers();
    const q = new SaveQueue();
    const write = vi.fn(async () => {});
    q.set("l1:title", "x", write, 900);
    q.set("l2:title", "y", write, 900);
    q.drop((k) => k.startsWith("l1:"));
    await q.flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("y");
    vi.useRealTimers();
  });
});
