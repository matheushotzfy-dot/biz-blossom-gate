/**
 * Regras puras da área de membros do seller (construtor, lista e popups). Testadas em
 * `src/test/membros-seller-model.test.ts`. Nada aqui fala com o banco.
 */
import type { BuilderLesson, BuilderModule } from "./types";

// ─── Limites ─────────────────────────────────────────────────────────
export const MAX_COURSE_TITLE = 80;
export const MIN_COURSE_TITLE = 3;
export const MAX_COURSE_DESCRIPTION = 280;
export const MAX_MODULE_TITLE = 80;
export const MAX_LESSON_TITLE = 120;
export const MAX_DURATION_MINUTES = 999;
export const MAX_DRIP_DAYS = 365;

export const MB = 1024 * 1024;
export const MAX_VIDEO_BYTES = 500 * MB;
export const MAX_ATTACHMENT_BYTES = 50 * MB;
export const MAX_COVER_BYTES = 5 * MB;
export const MAX_ATTACHMENTS_PER_BATCH = 10;

// ─── Ordem ───────────────────────────────────────────────────────────
export const nextOrder = (items: { sort_order: number | null }[]) => items.reduce((max, i) => Math.max(max, (i.sort_order ?? -1) + 1), 0);

/** Troca a posição de um item (setas subir/descer). Devolve null se não dá para mover. */
export function moveBy<T extends { id: string }>(list: T[], id: string, dir: -1 | 1): T[] | null {
  const from = list.findIndex((x) => x.id === id);
  const to = from + dir;
  if (from < 0 || to < 0 || to >= list.length) return null;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Renumera `sort_order` contíguo (0, 1, 2…), que é o combinado com a área do aluno. */
export function renumber<T extends { sort_order: number | null }>(list: T[]): T[] {
  return list.map((item, i) => (item.sort_order === i ? item : { ...item, sort_order: i }));
}

/**
 * Leva uma aula para outro módulo (entra no fim) e renumera os dois módulos. Devolve os módulos novos e as
 * linhas que mudaram, para gravar só o necessário.
 */
export function moveLessonToModule(modules: BuilderModule[], lessonId: string, targetModuleId: string) {
  const source = modules.find((m) => m.lessons.some((l) => l.id === lessonId));
  const target = modules.find((m) => m.id === targetModuleId);
  if (!source || !target || source.id === target.id) return null;
  const lesson = source.lessons.find((l) => l.id === lessonId)!;
  const moved: BuilderLesson = { ...lesson, module_id: target.id, sort_order: target.lessons.length };
  const remaining = source.lessons.filter((l) => l.id !== lessonId);
  const sourceLessons = renumber(remaining);
  const targetLessons = [...target.lessons, moved];
  const next = modules.map((m) => (m.id === source.id ? { ...m, lessons: sourceLessons } : m.id === target.id ? { ...m, lessons: targetLessons } : m));
  // `renumber` devolve o mesmo objeto quando a posição não mudou: só as que mudaram vão para o banco.
  const changed = [
    { id: moved.id, module_id: target.id, sort_order: moved.sort_order as number },
    ...sourceLessons.filter((l, i) => l !== remaining[i]).map((l) => ({ id: l.id, module_id: source.id, sort_order: l.sort_order as number })),
  ];
  return { modules: next, changed, sourceId: source.id, targetId: target.id };
}

// ─── Arquivos ────────────────────────────────────────────────────────
const ext = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");
export const fileExtension = ext;

export const VIDEO_EXTENSIONS = ["mp4", "webm", "ogg", "ogv", "mov", "m4v"] as const;
const VIDEO_MIME_BY_EXT: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", ogg: "video/ogg", ogv: "video/ogg", mov: "video/quicktime" };
export const VIDEO_ACCEPT = "video/mp4,video/webm,video/ogg,video/quicktime,video/x-m4v,.mp4,.webm,.ogg,.ogv,.mov,.m4v";

/** Extensões que o storage recusa em qualquer bucket do usuário (`block_dangerous_uploads_all_user_buckets`). */
export const BLOCKED_EXTENSIONS = ["html", "htm", "xhtml", "svg", "svgz", "js", "mjs", "xml", "swf", "xsl"];

const ATTACHMENT_EXTENSIONS: Record<string, string> = {
  pdf: "application/pdf", epub: "application/epub+zip",
  zip: "application/zip", rar: "application/vnd.rar", "7z": "application/x-7z-compressed",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain", csv: "text/csv",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
};
/** Tipos que o bucket `course-content` aceita (migration 20261128100000). */
const ATTACHMENT_MIME_OK = (type: string) =>
  /^(video|audio)\//.test(type) || Object.values(ATTACHMENT_EXTENSIONS).includes(type) || ["application/x-zip-compressed", "application/x-rar-compressed", "application/octet-stream"].includes(type);

export const ATTACHMENT_HINT = "PDF, documentos, planilhas, apresentações, imagens, áudio, vídeo ou arquivo compactado, até 50 MB cada.";

export interface FileCheck { ok: boolean; error?: string; contentType: string; extension: string }

export const formatMB = (bytes: number) => `${Math.round(bytes / MB)} MB`;

/** Vídeo enviado: MP4, WebM, OGG/OGV, MOV ou M4V até 500 MB. Alguns navegadores mandam .mov/.m4v sem tipo: vale a extensão. */
export function checkVideoFile(file: { name: string; type: string; size: number }): FileCheck {
  const e = ext(file.name);
  const byExt = VIDEO_MIME_BY_EXT[e];
  const typeOk = /^video\/(mp4|webm|ogg|quicktime|x-m4v)$/.test(file.type);
  const contentType = typeOk ? (file.type === "video/x-m4v" ? "video/mp4" : file.type) : byExt ?? "";
  if (!typeOk && !byExt) return { ok: false, error: "Esse formato não é aceito. Envie MP4, WebM, OGG, MOV ou M4V.", contentType, extension: e };
  if (file.size <= 0) return { ok: false, error: "O arquivo está vazio. Escolha o vídeo de novo.", contentType, extension: e };
  if (file.size > MAX_VIDEO_BYTES) return { ok: false, error: `O vídeo tem ${formatMB(file.size)} e o limite é 500 MB. Comprima o arquivo ou use o link de um vídeo hospedado.`, contentType, extension: e };
  return { ok: true, contentType, extension: byExt ? e : contentType.split("/")[1] === "quicktime" ? "mov" : contentType.split("/")[1] };
}

/** Material da aula: confere extensão barrada, tipo aceito e tamanho ANTES de enviar. */
export function checkAttachmentFile(file: { name: string; type: string; size: number }): FileCheck {
  const e = ext(file.name);
  if (BLOCKED_EXTENSIONS.includes(e)) return { ok: false, error: `Arquivos .${e} não são aceitos por segurança. Envie em PDF ou compacte em .zip.`, contentType: "", extension: e };
  const byExt = ATTACHMENT_EXTENSIONS[e];
  const type = file.type && ATTACHMENT_MIME_OK(file.type) ? file.type : byExt ?? (file.type ? "" : "application/octet-stream");
  if (!type) return { ok: false, error: "Esse tipo de arquivo não é aceito. " + ATTACHMENT_HINT, contentType: "", extension: e };
  if (file.size <= 0) return { ok: false, error: "O arquivo está vazio.", contentType: type, extension: e };
  if (file.size > MAX_ATTACHMENT_BYTES) return { ok: false, error: `O arquivo tem ${formatMB(file.size)} e o limite é 50 MB.`, contentType: type, extension: e };
  return { ok: true, contentType: type, extension: e || "bin" };
}

export const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const COVER_ACCEPT = "image/jpeg,image/png,image/webp";

/** Capa da área (JPG, PNG ou WebP até 5 MB). A mesma regra no criar e no editar. */
export function checkCoverFile(file: { name: string; type: string; size: number }): FileCheck {
  const e = ext(file.name);
  const map: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
  const type = COVER_TYPES.includes(file.type) ? file.type : !file.type ? map[e] ?? "" : "";
  if (!type) return { ok: false, error: "Use uma imagem JPG, PNG ou WebP.", contentType: "", extension: e };
  if (file.size > MAX_COVER_BYTES) return { ok: false, error: `A imagem tem ${formatMB(file.size)} e o limite é 5 MB.`, contentType: type, extension: e };
  return { ok: true, contentType: type, extension: type === "image/jpeg" ? "jpg" : type.split("/")[1] };
}

/** Erro do storage em texto para quem usa. */
export function storageErrorMessage(error: { message?: string; statusCode?: string | number } | null | undefined, what: "vídeo" | "arquivo" | "capa"): string {
  const msg = String(error?.message ?? "");
  if (/mime type|not supported|invalid.*type/i.test(msg)) return what === "vídeo" ? "Esse formato de vídeo não é aceito. Envie MP4, WebM ou MOV." : "Esse tipo de arquivo não é aceito. " + ATTACHMENT_HINT;
  if (/exceeded|too large|maximum allowed size|payload too large|413/i.test(msg) || String(error?.statusCode) === "413") return `O ${what} passa do limite de tamanho do servidor. Use um arquivo menor.`;
  if (/row-level security|policy|unauthorized|403/i.test(msg)) return `O servidor recusou o ${what}. Confira o tipo do arquivo; se for um tipo comum, entre de novo na conta e tente outra vez.`;
  if (/abort/i.test(msg)) return "Envio cancelado.";
  return `Não foi possível enviar o ${what}. Confira a conexão e tente de novo.`;
}

// ─── Pronto para vender ──────────────────────────────────────────────
export type ReadyStepId = "content" | "product" | "publish";
export interface ReadyStep { id: ReadyStepId; label: string; done: boolean; detail: string }
export interface Readiness { steps: ReadyStep[]; doneCount: number; live: boolean; held: boolean; nextStep: ReadyStepId | null }

/**
 * Os três passos para a área entregar acesso a quem compra: ter aula, ter produto vinculado e estar publicada.
 * A mesma regra aparece no cartão da lista, no construtor e no popup de publicar.
 */
export function courseReadiness(input: { lessons: number; productName?: string | null; productId?: string | null; published: boolean; held?: boolean }): Readiness {
  const hasProduct = !!input.productId;
  const steps: ReadyStep[] = [
    { id: "content", label: "Conteúdo", done: input.lessons > 0, detail: input.lessons > 0 ? `${input.lessons} ${input.lessons === 1 ? "aula" : "aulas"}` : "Nenhuma aula ainda" },
    { id: "product", label: "Produto", done: hasProduct, detail: hasProduct ? input.productName || "Produto vinculado" : "Sem produto vinculado" },
    { id: "publish", label: "Publicação", done: input.published && !input.held, detail: input.held ? "Tirada do ar pela equipe" : input.published ? "No ar para os alunos" : "Rascunho" },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  return { steps, doneCount, live: steps.every((s) => s.done), held: !!input.held, nextStep: steps.find((s) => !s.done)?.id ?? null };
}

/** Aviso de publicar: o que o seller precisa saber antes de confirmar. */
export function publishWarnings(r: Readiness): string[] {
  const out: string[] = [];
  if (!r.steps[0].done) out.push("A área ainda não tem aulas. Quem entrar vai ver uma área vazia.");
  if (!r.steps[1].done) out.push("Sem produto vinculado, nenhuma compra libera o acesso. Só você e a equipe veem a área.");
  return out;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Mensagem do servidor ao publicar: a da retenção da equipe vai como está, o resto vira texto padrão. */
export function publishErrorMessage(message: string | undefined | null, publishing: boolean): string {
  if (message?.startsWith("A equipe tirou")) return message;
  return publishing ? "Não foi possível publicar a área. Tente de novo." : "Não foi possível despublicar a área. Tente de novo.";
}

// ─── Questionário ────────────────────────────────────────────────────
export interface QuizQuestionDraft { key: string; question: string; options: string[]; correctIndex: number | null; explanation: string }
export interface QuizDraft { title: string; passingScore: number; maxAttempts: number; questions: QuizQuestionDraft[] }
export interface QuizFromServer {
  id: string; title: string; description: string | null; passing_score: number; max_attempts: number; attempts: number;
  questions: Array<{ id: string; question: string; options: unknown; correct_index: number; explanation: string | null; sort_order: number }>;
}

let quizKey = 0;
export const newQuestion = (): QuizQuestionDraft => ({ key: `q${Date.now()}-${quizKey++}`, question: "", options: ["", ""], correctIndex: null, explanation: "" });
export const emptyQuiz = (): QuizDraft => ({ title: "Questionário da aula", passingScore: 70, maxAttempts: 0, questions: [newQuestion()] });

export function quizFromServer(q: QuizFromServer): QuizDraft {
  return {
    title: q.title || "Questionário da aula",
    passingScore: Number(q.passing_score) || 0,
    maxAttempts: Number(q.max_attempts) || 0,
    questions: (q.questions ?? []).map((x) => ({
      key: x.id,
      question: x.question,
      options: Array.isArray(x.options) ? (x.options as unknown[]).map((o) => String(o ?? "")) : ["", ""],
      correctIndex: Number.isInteger(x.correct_index) ? x.correct_index : null,
      explanation: x.explanation ?? "",
    })),
  };
}

/** Confere o questionário com as mesmas regras do `save_lesson_quiz`. Devolve a primeira falha, ou null. */
export function quizProblem(d: QuizDraft): { message: string; question?: number } | null {
  if (!Number.isFinite(d.passingScore) || d.passingScore < 0 || d.passingScore > 100) return { message: "A nota mínima vai de 0 a 100." };
  if (!Number.isInteger(d.maxAttempts) || d.maxAttempts < 0 || d.maxAttempts > 20) return { message: "O limite de tentativas vai de 0 (sem limite) a 20." };
  if (d.questions.length === 0) return { message: "Adicione pelo menos uma pergunta." };
  if (d.questions.length > 50) return { message: "O limite é de 50 perguntas." };
  for (let i = 0; i < d.questions.length; i += 1) {
    const q = d.questions[i];
    const n = i + 1;
    if (!q.question.trim()) return { message: `A pergunta ${n} está sem texto.`, question: i };
    if (q.question.length > 500) return { message: `A pergunta ${n} passa de 500 caracteres.`, question: i };
    if (q.options.length < 2 || q.options.length > 6) return { message: `A pergunta ${n} precisa de 2 a 6 alternativas.`, question: i };
    if (q.options.some((o) => !o.trim() || o.length > 300)) return { message: `A pergunta ${n} tem alternativa vazia.`, question: i };
    if (q.correctIndex === null || q.correctIndex < 0 || q.correctIndex >= q.options.length) return { message: `Marque a alternativa certa da pergunta ${n}.`, question: i };
    if (q.explanation.length > 1000) return { message: `A explicação da pergunta ${n} passa de 1000 caracteres.`, question: i };
  }
  return null;
}

export function quizPayload(d: QuizDraft) {
  return {
    title: d.title.trim() || "Questionário da aula",
    passing_score: Math.round(d.passingScore),
    max_attempts: Math.round(d.maxAttempts),
    questions: d.questions.map((q) => ({ question: q.question.trim(), options: q.options.map((o) => o.trim()), correct_index: q.correctIndex, explanation: q.explanation.trim() || null })),
  };
}

/** Erro do servidor no questionário: as mensagens próprias começam com "Questionário:". */
export function quizErrorMessage(message: string | null | undefined): string {
  const m = String(message ?? "");
  if (m.startsWith("Questionário:")) return m.replace(/^Questionário:\s*/, "");
  if (/access denied|42501/i.test(m)) return "Você não pode editar o questionário desta aula.";
  return "Não foi possível salvar o questionário. Confira a conexão e tente de novo.";
}

/** A função não existe no banco (migration ainda não aplicada). */
export const isMissingFunction = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message ?? ""));

// ─── Estruturas iniciais ─────────────────────────────────────────────
export const STARTER_TEMPLATES = [
  { id: "blank", name: "Em branco", description: "Você cria os módulos no construtor", modules: [] as string[] },
  { id: "full", name: "Curso completo", description: "Boas-vindas, Fundamentos, Implementação, Avançado e Bônus", modules: ["Boas-vindas", "Fundamentos", "Implementação", "Avançado", "Bônus"] },
  { id: "quick", name: "Curso rápido", description: "Comece aqui, O método, Aplicação e Próximos passos", modules: ["Comece aqui", "O método", "Aplicação", "Próximos passos"] },
  { id: "mentoring", name: "Mentoria", description: "Onboarding, Trilha principal, Lives gravadas e Comunidade", modules: ["Onboarding", "Trilha principal", "Lives gravadas", "Comunidade"] },
] as const;
export type StarterId = (typeof STARTER_TEMPLATES)[number]["id"];

/** Prévia do aluno: a página real do aluno, aberta na aula escolhida. */
export const studentPreviewPath = (courseId: string, lessonId?: string | null) =>
  `/membros-area/curso/${encodeURIComponent(courseId)}${lessonId ? `?aula=${encodeURIComponent(lessonId)}` : ""}`;

// ─── Estatísticas ────────────────────────────────────────────────────
export interface LessonStat { lesson_id: string; title: string; module_id: string; module_title: string; completed: number }

/** Maior queda entre duas aulas seguidas (alunos que concluíram uma e não a seguinte). */
export function biggestDrop(lessons: LessonStat[]): { from: LessonStat; to: LessonStat; lost: number } | null {
  let best: { from: LessonStat; to: LessonStat; lost: number } | null = null;
  for (let i = 1; i < lessons.length; i += 1) {
    const lost = lessons[i - 1].completed - lessons[i].completed;
    if (lost > 0 && (!best || lost > best.lost)) best = { from: lessons[i - 1], to: lessons[i], lost };
  }
  return best;
}
