import { useCallback, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { mergeLocked, orderedLessons, pickResumeLessonId, progressOf, sortCourse, type LessonLite, type ModuleLite, type PositionRow } from "@/components/member/courseModel";
import { inChunks, isAuthError, isMissingFunction, readReleaseSchedule } from "@/components/member/memberApi";

export type MemberLesson = LessonLite & {
  description: string | null;
  video_url: string | null;
  duration_minutes: number | null;
  is_free: boolean | null;
};

/**
 * Quem está vendo: `student` (tem acesso, tudo grava), `preview` (dono do curso ou equipe: vê como o aluno, nada é
 * gravado) e `showcase` (conta sem compra numa área com aula grátis: só as grátis abrem, nada é gravado).
 */
export type ViewerMode = "student" | "preview" | "showcase";

export type CourseInfo = { id: string; title: string; description: string | null; thumbnail_url: string | null; user_id: string | null };

export type MemberCourseOk = {
  state: "ok";
  mode: ViewerMode;
  course: CourseInfo;
  modules: ModuleLite<MemberLesson>[];
  done: Record<string, boolean>;
  /** Segundo do vídeo em que o aluno parou, por aula. */
  seconds: Record<string, number>;
  /** Aula que ele largou pela metade (para abrir direto nela). */
  resumeId: string | null;
};

/** Sem leitura do curso: por quê. `ended` = o acesso existiu e acabou (reembolso, revogação, vencimento). */
export type MemberCourseClosed = { state: "no-access" | "offline" | "ended" };

export type MemberCourseData = MemberCourseOk | MemberCourseClosed;

export const courseKey = (courseId: string, userId: string) => ["member-course", courseId, userId] as const;

type AccessRow = { status: string | null };

async function readShowcase(courseId: string): Promise<MemberCourseOk | null> {
  const { data, error } = await supabase.rpc("get_course_showcase" as never, { _course_id: courseId } as never);
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  const raw = data as unknown as { course?: CourseInfo; modules?: { id: string; title: string; sort_order: number | null; lessons?: MemberLesson[] }[] } | null;
  if (!raw?.course) return null;
  const modules = sortCourse(
    (raw.modules ?? []).map((m) => ({
      id: m.id, title: m.title, sort_order: m.sort_order,
      lessons: (m.lessons ?? []).map((l) => ({
        ...l, module_id: m.id,
        // Aula paga na vitrine: aparece com o nome, trancada, sem conteúdo.
        ...(l.is_free ? {} : { locked: true, release_at: null, description: null, video_url: null }),
      })),
    })),
  );
  return { state: "ok", mode: "showcase", course: { ...raw.course, user_id: null }, modules, done: {}, seconds: {}, resumeId: null };
}

export async function fetchMemberCourse(courseId: string, userId: string): Promise<MemberCourseData> {
  const [courseRes, accessRes] = await Promise.all([
    supabase.from("courses").select("id, title, description, thumbnail_url, user_id").eq("id", courseId).maybeSingle(),
    supabase.from("user_access").select("status").eq("course_id", courseId).eq("user_id", userId),
  ]);
  if (courseRes.error) throw courseRes.error;
  if (accessRes.error) throw accessRes.error;
  const access = (accessRes.data ?? []) as AccessRow[];
  const active = access.some((a) => a.status === "active");
  const course = courseRes.data as CourseInfo | null;

  // Sem linha: o banco esconde curso despublicado, curso sem acesso e acesso encerrado. A tela precisa dizer qual.
  if (!course) {
    if (active) return { state: "offline" };
    if (access.length > 0) return { state: "ended" };
    return (await readShowcase(courseId)) ?? { state: "no-access" };
  }

  const mode: ViewerMode = active && course.user_id !== userId ? "student" : "preview";

  const { data: mods, error: modErr } = await supabase.from("modules").select("id, title, description, sort_order").eq("course_id", courseId);
  if (modErr) throw modErr;
  const moduleIds = (mods ?? []).map((m) => m.id);
  const lessons = moduleIds.length === 0 ? [] : await inChunks(moduleIds, 80, async (chunk) => {
    const { data, error } = await supabase
      .from("lessons")
      .select("id, module_id, title, description, video_url, duration_minutes, is_free, sort_order")
      .in("module_id", chunk);
    if (error) throw error;
    return (data ?? []) as MemberLesson[];
  });

  let modules = sortCourse((mods ?? []).map((m) => ({ ...m, lessons: lessons.filter((l) => l.module_id === m.id) })));
  if (mode === "student") {
    const schedule = await readReleaseSchedule(courseId);
    modules = mergeLocked(modules, schedule.locked);
  }

  const done: Record<string, boolean> = {};
  const seconds: Record<string, number> = {};
  const all = orderedLessons(modules);
  let rows: PositionRow[] = [];
  const openIds = all.filter((l) => !l.locked).map((l) => l.id);
  if (openIds.length > 0) {
    rows = await inChunks(openIds, 120, async (chunk) => {
      const { data, error } = await supabase
        .from("user_progress")
        .select("lesson_id, completed, progress_seconds, updated_at")
        .eq("user_id", userId)
        .in("lesson_id", chunk);
      if (error) throw error;
      return (data ?? []) as PositionRow[];
    });
    for (const p of rows) {
      if (p.completed) done[p.lesson_id] = true;
      if (Number(p.progress_seconds) > 0) seconds[p.lesson_id] = Number(p.progress_seconds);
    }
  }
  return { state: "ok", mode, course, modules, done, seconds, resumeId: pickResumeLessonId(all, rows) };
}

export type SaveProblem = { lessonId: string; done: boolean; message: string } | null;

/**
 * Curso do aluno: árvore de módulos/aulas, o que ele concluiu e onde parou em cada vídeo.
 * Concluir/desmarcar é otimista e volta atrás se o banco recusar (o erro fica na tela, em `problem`).
 * Na prévia e na vitrine nada vai para o banco.
 */
export function useMemberCourse(courseId: string | undefined, userId: string) {
  const qc = useQueryClient();
  const key = courseKey(courseId ?? "", userId);
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchMemberCourse(courseId as string, userId),
    enabled: !!courseId,
    staleTime: 30_000,
    // Sessão vencida não melhora tentando de novo: a tela pede para entrar.
    retry: (n, e) => n < 1 && !isAuthError(e as { message?: string; code?: string }),
  });
  const data = query.data && query.data.state === "ok" ? query.data : null;
  const mode: ViewerMode | null = data?.mode ?? null;
  const writes = mode === "student";
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem>(null);
  const lastSaved = useRef<Record<string, number>>({});

  const setDone = useMutation({
    mutationFn: async ({ lessonId, done }: { lessonId: string; done: boolean }) => {
      if (!writes) return;
      const { error } = await supabase
        .from("user_progress")
        .upsert(
          { user_id: userId, lesson_id: lessonId, completed: done, completed_at: done ? new Date().toISOString() : null, ...(done ? { progress_seconds: 0 } : {}) },
          { onConflict: "user_id,lesson_id" },
        );
      if (error) throw error;
    },
    onMutate: async ({ lessonId, done }) => {
      setPendingId(lessonId);
      setProblem(null);
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<MemberCourseData>(key);
      qc.setQueryData<MemberCourseData>(key, (d) => {
        if (!d || d.state !== "ok") return d;
        const next = { ...d.done };
        if (done) next[lessonId] = true; else delete next[lessonId];
        const seconds = { ...d.seconds };
        if (done) delete seconds[lessonId];
        return { ...d, done: next, seconds };
      });
      return { before };
    },
    onError: (_e, v, ctx) => {
      if (ctx?.before) qc.setQueryData(key, ctx.before);
      setProblem({ lessonId: v.lessonId, done: v.done, message: v.done ? "Não salvou a aula como concluída. Confira a internet e tente de novo." : "Não deu para desmarcar a aula. Tente de novo." });
    },
    onSettled: (_d, _e, v) => {
      setPendingId((id) => (id === v.lessonId ? null : id));
      if (writes) {
        void qc.invalidateQueries({ queryKey: ["member-cert", courseId, userId] });
        void qc.invalidateQueries({ queryKey: ["member-home", userId] });
      }
    },
  });

  const toggle = useCallback((lessonId: string, done: boolean) => setDone.mutate({ lessonId, done }), [setDone]);

  /**
   * Guarda o ponto do vídeo. Sem aviso na tela: se falhar, a próxima gravação (15 s depois, ao pausar ou ao sair)
   * tenta de novo. Não toca em `completed` (o upsert só escreve as colunas enviadas).
   */
  const savePosition = useCallback((lessonId: string, secondsAt: number) => {
    const s = Math.max(0, Math.floor(secondsAt));
    qc.setQueryData<MemberCourseData>(key, (d) => (d && d.state === "ok" ? { ...d, seconds: { ...d.seconds, [lessonId]: s } } : d));
    if (!writes || lastSaved.current[lessonId] === s) return;
    lastSaved.current[lessonId] = s;
    void supabase
      .from("user_progress")
      .upsert({ user_id: userId, lesson_id: lessonId, progress_seconds: s }, { onConflict: "user_id,lesson_id" })
      .then(({ error }) => { if (error) delete lastSaved.current[lessonId]; }, () => { delete lastSaved.current[lessonId]; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc, writes, userId, courseId]);

  const lessons = useMemo(() => (data ? orderedLessons(data.modules) : []), [data]);
  return {
    ...query,
    data,
    closed: query.data && query.data.state !== "ok" ? query.data.state : null,
    mode,
    lessons,
    progress: progressOf(lessons, data?.done ?? {}),
    toggle,
    savePosition,
    pendingId,
    problem,
    clearProblem: () => setProblem(null),
  };
}

export type CertState =
  | { status: "loading" }
  | { status: "issued"; code: string }
  | { status: "missing"; canClaim: boolean }
  | { status: "error" };

/**
 * Certificado do curso. O gatilho do banco emite quando a última aula é concluída; se não veio (curso concluído antes
 * do gatilho, falha), `claim` pede a emissão a `claim_my_certificate`, que emite uma vez só.
 */
export function useCourseCertificate(courseId: string | undefined, userId: string, enabled: boolean) {
  const qc = useQueryClient();
  const key = ["member-cert", courseId, userId];
  const q = useQuery({
    queryKey: key,
    enabled: !!courseId && enabled,
    staleTime: 10_000,
    queryFn: async (): Promise<string | null> => {
      const read = async () => {
        const { data, error } = await supabase.from("certificates").select("code").eq("user_id", userId).eq("course_id", courseId as string).maybeSingle();
        if (error) throw error;
        return (data?.code as string | undefined) ?? null;
      };
      const first = await read();
      if (first) return first;
      // O gatilho roda logo depois de concluir a última aula: uma segunda olhada curta antes de dizer que não veio.
      await new Promise((r) => setTimeout(r, 900));
      return read();
    },
  });
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSupported, setClaimSupported] = useState(true);

  const claim = useCallback(async () => {
    if (!courseId) return;
    setClaiming(true);
    setClaimError(null);
    const { data, error } = await supabase.rpc("claim_my_certificate" as never, { _course_id: courseId } as never);
    setClaiming(false);
    if (error) {
      if (isMissingFunction(error)) { setClaimSupported(false); return; }
      setClaimError(/not completed/i.test(error.message ?? "") ? "Ainda falta concluir alguma aula do curso." : "Não deu para emitir agora. Tente de novo em instantes.");
      return;
    }
    if (typeof data === "string" && data) qc.setQueryData(key, data);
    void qc.invalidateQueries({ queryKey: ["member-certs", userId] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, userId, qc]);

  const state: CertState = !enabled || q.isPending ? { status: "loading" } : q.isError ? { status: "error" } : q.data ? { status: "issued", code: q.data } : { status: "missing", canClaim: claimSupported };
  return { state, claim, claiming, claimError, retry: () => void q.refetch() };
}
