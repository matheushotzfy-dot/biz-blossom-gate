/**
 * Regras puras da área do aluno (sem rede, sem React): ordem das aulas, progresso,
 * qual aula abrir e textos de duração. Testadas em src/test/member-course.test.ts.
 */

export type LessonLite = {
  id: string;
  module_id: string;
  title: string;
  description?: string | null;
  video_url?: string | null;
  duration_minutes?: number | null;
  is_free?: boolean | null;
  sort_order?: number | null;
  /** Liberação programada: a aula existe, mas ainda não abriu para este aluno. */
  locked?: boolean;
  /** Quando a aula trancada abre (ISO). */
  release_at?: string | null;
};

export type ModuleLite<L extends LessonLite = LessonLite> = {
  id: string;
  title: string;
  description?: string | null;
  sort_order?: number | null;
  lessons: L[];
};

export type DoneMap = ReadonlyMap<string, boolean> | Readonly<Record<string, boolean>>;

const isDone = (done: DoneMap, id: string) => (done instanceof Map ? !!done.get(id) : !!(done as Record<string, boolean>)[id]);

/** Ordem do construtor; empate (por um instante dois itens podem ter o mesmo número) desfeito pelo id, sempre igual. */
const byOrder = <T extends { sort_order?: number | null; id?: string }>(a: T, b: T) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? ""));

/** Módulos e aulas na ordem em que o aluno os vê. */
export function sortCourse<L extends LessonLite>(modules: ModuleLite<L>[]): ModuleLite<L>[] {
  return modules
    .slice()
    .sort(byOrder)
    .map((m) => ({ ...m, lessons: m.lessons.slice().sort(byOrder) }));
}

export function orderedLessons<L extends LessonLite>(modules: ModuleLite<L>[]): L[] {
  return modules.flatMap((m) => m.lessons);
}

export type Progress = { done: number; total: number; pct: number };

export function progressOf(lessons: { id: string }[], done: DoneMap): Progress {
  const total = lessons.length;
  const n = lessons.filter((l) => isDone(done, l.id)).length;
  return { done: n, total, pct: total === 0 ? 0 : Math.round((n / total) * 100) };
}

/**
 * Aula que abre ao entrar no curso: a pedida (se existir), senão a que o aluno deixou pela metade
 * (`resumeId`), senão a primeira aberta ainda não concluída, senão (tudo concluído) a primeira aberta.
 * Aula trancada só abre quando é pedida pelo endereço (mostra quando libera).
 */
export function pickStartLessonId(
  lessons: { id: string; locked?: boolean }[],
  done: DoneMap,
  requestedId?: string | null,
  resumeId?: string | null,
): string | null {
  if (lessons.length === 0) return null;
  if (requestedId && lessons.some((l) => l.id === requestedId)) return requestedId;
  const open = lessons.filter((l) => !l.locked);
  if (resumeId && open.some((l) => l.id === resumeId && !isDone(done, l.id))) return resumeId;
  return (open.find((l) => !isDone(done, l.id)) ?? open[0] ?? lessons[0]).id;
}

export type PositionRow = { lesson_id: string; completed?: boolean | null; progress_seconds?: number | null; updated_at?: string | null };

/** Aula que o aluno começou a assistir e largou: a mais recente com posição gravada e ainda não concluída. */
export function pickResumeLessonId(lessons: { id: string; locked?: boolean }[], rows: PositionRow[]): string | null {
  const open = new Set(lessons.filter((l) => !l.locked).map((l) => l.id));
  let best: { id: string; t: number } | null = null;
  for (const r of rows) {
    if (!open.has(r.lesson_id) || r.completed || !(Number(r.progress_seconds) > 0)) continue;
    const t = new Date(r.updated_at ?? 0).getTime() || 0;
    if (!best || t > best.t) best = { id: r.lesson_id, t };
  }
  return best?.id ?? null;
}

/**
 * Onde o vídeo recomeça. Menos de 5 s não vale a pena; perto do fim (últimos 15 s ou 97%) volta para o começo,
 * porque o aluno já viu tudo e quer rever.
 */
export function resumeAt(savedSeconds: number | null | undefined, durationSeconds?: number | null): number {
  const s = Math.floor(Number(savedSeconds) || 0);
  if (s < 5) return 0;
  const d = Number(durationSeconds) || 0;
  if (d > 0 && (s >= d - 15 || s >= d * 0.97)) return 0;
  return s;
}

export function neighbors<L extends { id: string }>(lessons: L[], id: string | null): { prev: L | null; next: L | null } {
  const i = id ? lessons.findIndex((l) => l.id === id) : -1;
  if (i === -1) return { prev: null, next: null };
  return { prev: lessons[i - 1] ?? null, next: lessons[i + 1] ?? null };
}

/** "8 min", "1 h", "1 h 05"; vazio quando a aula não tem duração. */
export function formatMinutes(min: number | null | undefined): string {
  const m = Math.round(Number(min) || 0);
  if (m <= 0) return "";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${String(r).padStart(2, "0")}`;
}

export function totalMinutes(lessons: { duration_minutes?: number | null }[]): number {
  return lessons.reduce((a, l) => a + (Number(l.duration_minutes) || 0), 0);
}

/** "Aula 3 de 12" a partir da posição da aula na ordem do curso. */
export function lessonPosition(lessons: { id: string }[], id: string | null): { index: number; total: number } {
  const i = id ? lessons.findIndex((l) => l.id === id) : -1;
  return { index: i + 1, total: lessons.length };
}

/** 270 → "4:30", 3723 → "1:02:03". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** "4:30" → 270, "1:02:03" → 3723, vazio → 0, qualquer outra coisa → null. */
export function parseClock(text: string): number | null {
  const t = text.trim();
  if (t === "") return 0;
  const m = t.match(/^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/);
  if (!m) return null;
  const h = m[1] ? Number(m[1]) : 0;
  const min = Number(m[2]);
  if (m[1] && min > 59) return null;
  return h * 3600 + min * 60 + Number(m[3]);
}

/** Primeiro nome + inicial do sobrenome ("Maria S."), para nomes que outros alunos veem. */
export function shortName(full: string | null | undefined): string {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Aluno";
  if (parts.length === 1) return parts[0].slice(0, 30);
  return `${parts[0].slice(0, 30)} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

/** "agora", "há 5 min", "há 3 h", "há 2 d" ou a data. */
export function timeAgo(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const min = Math.floor((now - t) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `há ${d} d`;
  return new Date(t).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export type CourseStatus = "not_started" | "in_progress" | "completed" | "empty";

export type CourseSummary = {
  total: number;
  done: number;
  pct: number;
  status: CourseStatus;
  /** Próxima aula a assistir (a largada pela metade, senão a primeira aberta não concluída); null se o curso está vazio. */
  next: { id: string; title: string; moduleTitle: string; resumeSeconds?: number } | null;
  /** Trilha: um trecho por módulo, do tamanho do módulo, cheio conforme as aulas concluídas. */
  segments: Segment[];
  /** Aulas que ainda não abriram (liberação programada). */
  locked: number;
  /** Último movimento do aluno neste curso (ms); 0 se nunca mexeu. */
  lastActivityAt: number;
};

export type ProgressRow = { lesson_id: string; completed: boolean | null; updated_at: string; progress_seconds?: number | null };

/** Resumo de um curso para a tela inicial do aluno. */
export function summarizeCourse(modules: ModuleLite[], progress: ProgressRow[]): CourseSummary {
  const sorted = sortCourse(modules);
  const lessons = sorted.flatMap((m) => m.lessons.map((l) => ({ ...l, moduleTitle: m.title })));
  const ids = new Set(lessons.map((l) => l.id));
  const done: Record<string, boolean> = {};
  const seconds: Record<string, number> = {};
  let last = 0;
  for (const p of progress) {
    if (!ids.has(p.lesson_id)) continue;
    if (p.completed) done[p.lesson_id] = true;
    if (Number(p.progress_seconds) > 0) seconds[p.lesson_id] = Number(p.progress_seconds);
    const t = new Date(p.updated_at).getTime();
    if (Number.isFinite(t) && t > last) last = t;
  }
  const prog = progressOf(lessons, done);
  const resumeId = pickResumeLessonId(lessons, progress);
  const open = lessons.filter((l) => !l.locked);
  const nextLesson = (resumeId ? lessons.find((l) => l.id === resumeId) : null) ?? open.find((l) => !done[l.id]) ?? open[0] ?? null;
  const status: CourseStatus = prog.total === 0 ? "empty" : prog.done === prog.total ? "completed" : prog.done > 0 || resumeId ? "in_progress" : "not_started";
  const resume = nextLesson && !done[nextLesson.id] ? resumeAt(seconds[nextLesson.id]) : 0;
  return {
    ...prog,
    status,
    next: nextLesson ? { id: nextLesson.id, title: nextLesson.title, moduleTitle: nextLesson.moduleTitle, ...(resume > 0 ? { resumeSeconds: resume } : {}) } : null,
    lastActivityAt: last,
    segments: moduleSegments(sorted, done),
    locked: lessons.filter((l) => l.locked).length,
  };
}

export type Segment = { id: string; title: string; total: number; done: number };

/** Um trecho da trilha por módulo (módulo sem aula não entra: não tem o que encher). */
export function moduleSegments(modules: ModuleLite[], done: DoneMap): Segment[] {
  return modules
    .filter((m) => m.lessons.length > 0)
    .map((m) => ({ id: m.id, title: m.title, total: m.lessons.length, done: m.lessons.filter((l) => isDone(done, l.id)).length }));
}

/** Junta as aulas que o aluno lê com as trancadas da liberação programada (sem conteúdo), na ordem do curso. */
export function mergeLocked<L extends LessonLite>(
  modules: ModuleLite<L>[],
  locked: { lesson_id: string; module_id: string; title: string; sort_order: number | null; duration_minutes: number | null; release_at: string }[],
): ModuleLite<L>[] {
  if (locked.length === 0) return modules;
  const byId = new Map(locked.map((x) => [x.lesson_id, x]));
  const out = modules.map((m) => {
    const kept = m.lessons.map((l) => {
      const lock = byId.get(l.id);
      return lock ? ({ ...l, description: null, video_url: null, locked: true, release_at: lock.release_at } as L) : l;
    });
    const seen = new Set(kept.map((l) => l.id));
    const extra = locked
      .filter((x) => x.module_id === m.id && !seen.has(x.lesson_id))
      .map((x) => ({ id: x.lesson_id, module_id: m.id, title: x.title, sort_order: x.sort_order, duration_minutes: x.duration_minutes, description: null, video_url: null, is_free: false, locked: true, release_at: x.release_at }) as unknown as L);
    return { ...m, lessons: [...kept, ...extra] };
  });
  return sortCourse(out);
}

const SP = "America/Sao_Paulo";

/** "hoje às 14h", "amanhã às 9h", "em 12 de janeiro" (cabe depois de "Libera" e "abre"). Sempre no horário de Brasília. */
export function formatRelease(iso: string | null | undefined, now = Date.now()): string {
  const t = new Date(iso ?? "").getTime();
  if (!Number.isFinite(t)) return "";
  const day = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { timeZone: SP });
  const [hh, mm] = new Date(t).toLocaleTimeString("pt-BR", { timeZone: SP, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).split(":");
  const hour = `${Number(hh)}h${mm === "00" ? "" : mm}`;
  if (day(t) === day(now)) return `hoje às ${hour}`;
  if (day(t) === day(now + 86400000)) return `amanhã às ${hour}`;
  return `em ${new Date(t).toLocaleDateString("pt-BR", { timeZone: SP, day: "numeric", month: "long" })}`;
}

/** Data longa no horário de Brasília ("19 de dezembro de 2026"). */
export function formatLongDate(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString("pt-BR", { timeZone: SP, day: "numeric", month: "long", year: "numeric" });
}

export type Playback =
  | { kind: "none" }
  | { kind: "file"; url: string }
  | { kind: "embed"; src: string; source: string }
  | { kind: "link"; href: string | null; source: string };

/**
 * Como a aula toca aqui dentro. Arquivo do nosso storage (ou de um endereço *.supabase.co, que o CSP libera) vai
 * para o <video>; YouTube, Vimeo e players conhecidos viram iframe; qualquer outra coisa (inclusive link direto para
 * .mp4 de outro site, que o CSP não deixa tocar) abre em outra página.
 */
export function playbackOf(url: string | null | undefined, describe: (u: string) => { kind: string; embedUrl?: string; source: string }): Playback {
  const u = (url ?? "").trim();
  if (!u) return { kind: "none" };
  const info = describe(u);
  if (info.kind === "none") return { kind: "none" };
  if (info.kind === "youtube" && info.embedUrl) return { kind: "embed", src: `${info.embedUrl}?rel=0&modestbranding=1&playsinline=1`, source: info.source };
  if (info.kind === "vimeo" && info.embedUrl) return { kind: "embed", src: `${info.embedUrl}?byline=0&portrait=0`, source: info.source };
  if (info.kind === "embed" && info.embedUrl) return { kind: "embed", src: info.embedUrl, source: info.source };
  let host = "";
  try { host = new URL(u).hostname; } catch { return { kind: "none" }; }
  if (info.kind === "file" && (info.source === "Arquivo enviado" || host.endsWith(".supabase.co"))) return { kind: "file", url: u };
  return { kind: "link", href: /^https:\/\//i.test(u) ? u : null, source: info.source || host };
}

/** Para onde voltar depois de entrar: só caminhos da área do aluno (nada de outro site). */
export function safeReturnPath(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v.startsWith("/membros-area") || v.startsWith("/membros-area/login") || v.includes("//") || /[\\\s]/.test(v)) return null;
  return v;
}

/** Curso em destaque: o que o aluno mexeu por último e ainda não terminou; senão o primeiro que ele ainda não começou. */
export function pickContinueIndex(items: { summary: CourseSummary }[]): number {
  let best = -1;
  items.forEach((it, i) => {
    if (it.summary.status !== "in_progress") return;
    if (best === -1 || it.summary.lastActivityAt > items[best].summary.lastActivityAt) best = i;
  });
  if (best !== -1) return best;
  return items.findIndex((it) => it.summary.status === "not_started");
}
