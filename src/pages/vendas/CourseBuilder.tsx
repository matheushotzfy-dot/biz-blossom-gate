import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@/components/course/membros.css";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertCircle, ArrowLeft, BarChart3, Check, Eye, EyeOff, Layers, Loader2, MonitorPlay, MoreHorizontal, Pencil, Video } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { useInvalidateAll, useProducts } from "@/hooks/useQueryData";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SellerMenuItem, SellerMenuSeparator, sellerMenuContent } from "@/components/seller-ui/menu";
import { StatusPill } from "@/components/seller-ui/tx";
import { StepEmpty } from "@/components/seller-ui/studio";
import { ConfirmDialog, useConfirm } from "@/components/seller-ui/confirm";
import { ReadinessTrack } from "@/components/course/ReadinessTrack";
import { PublishDialog } from "@/components/course/PublishDialog";
import { CourseDetailsDialog, type SavedCourse } from "@/components/course/CourseDetailsDialog";
import { CurriculumPanel } from "@/components/course/builder/CurriculumPanel";
import { LessonEditor } from "@/components/course/builder/LessonEditor";
import { MoveLessonDialog } from "@/components/course/builder/MoveLessonDialog";
import { StudentPreview } from "@/components/course/builder/StudentPreview";
import type { AttachmentUpload } from "@/components/course/builder/MaterialsSection";
import type { VideoUpload } from "@/components/course/builder/VideoSection";
import { SaveQueue, type SaveQueueState } from "@/components/course/builder/saveQueue";
import { uploadWithProgress } from "@/components/course/builder/uploadFile";
import { useMemberAreaCapabilities } from "@/components/course/builder/features";
import {
  MAX_ATTACHMENTS_PER_BATCH, checkAttachmentFile, checkVideoFile, courseReadiness, moveBy, moveLessonToModule, nextOrder, plural,
  publishErrorMessage, renumber, storageErrorMessage,
} from "@/components/course/builder/builderModel";
import { fetchStudentCounts, removeCourseFiles } from "@/components/course/courseApi";
import { COURSE_CONTENT_BUCKET, courseContentPathFromUrl, courseFilePath } from "@/lib/courseFiles";
import type { BuilderAttachment, BuilderCourse, BuilderLesson, BuilderModule, LessonField } from "@/components/course/builder/types";

const TEXT_DELAY = 900;

type DeleteTarget =
  | { type: "module"; id: string; label: string; lessons: number }
  | { type: "lesson"; id: string; label: string }
  | { type: "attachment"; id: string; label: string; att: BuilderAttachment };
type AttState = { status: "loading" | "ready" | "error"; items: BuilderAttachment[] };
type VideoUploadState = VideoUpload & { controller: AbortController };

class GoneError extends Error {}

/** Grava campos de uma aula e confere que a linha existe (aula apagada em outra aba responde sem erro e sem linha). */
async function writeLesson(lessonId: string, patch: Partial<Record<LessonField | "module_id" | "sort_order", unknown>>) {
  const { data, error } = await supabase.from("lessons").update(patch as never).eq("id", lessonId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new GoneError("A aula não existe mais.");
}

export default function CourseBuilder() {
  useSellerSkin();
  const { courseId } = useParams<{ courseId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const invalidate = useInvalidateAll();
  const caps = useMemberAreaCapabilities();
  const productsQuery = useProducts();
  const products = useMemo(() => (productsQuery.data ?? []).map((p) => ({ id: p.id, name: p.name, price: Number(p.price), status: (p as { status?: string | null }).status ?? null })), [productsQuery.data]);
  const studentsQuery = useQuery({ queryKey: ["course-students", user?.id], queryFn: fetchStudentCounts, enabled: !!user?.id, staleTime: 60_000 });
  const { ask, dialog: confirmDialog } = useConfirm();

  const [course, setCourse] = useState<BuilderCourse | null>(null);
  const [modules, setModules] = useState<BuilderModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"list" | "lesson">("list");
  const [creatingModule, setCreatingModule] = useState(false);
  const [queueState, setQueueState] = useState<SaveQueueState>({ saving: false, failed: 0, lastError: null });
  const [savedFlash, setSavedFlash] = useState(false);
  const [attachments, setAttachments] = useState<Record<string, AttState>>({});
  const [attUploads, setAttUploads] = useState<Record<string, AttachmentUpload[]>>({});
  const [videoUploads, setVideoUploads] = useState<Record<string, VideoUploadState>>({});
  const [videoBusy, setVideoBusy] = useState<Set<string>>(new Set());
  const [videoErrors, setVideoErrors] = useState<Record<string, string>>({});
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusProduct, setFocusProduct] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<BuilderLesson | null>(null);

  const modulesRef = useRef<BuilderModule[]>([]);
  const selectedIdRef = useRef<string | null>(null);
  const savedVideoRef = useRef<Record<string, string | null>>({});
  const quizDirtyRef = useRef(false);
  const uploadsRef = useRef(0);
  const initialSelectDone = useRef(false);
  const attLoadedRef = useRef(new Set<string>());
  const queueRef = useRef<SaveQueue>();
  if (!queueRef.current) queueRef.current = new SaveQueue((s) => setQueueState(s));
  const queue = queueRef.current;

  modulesRef.current = modules;
  selectedIdRef.current = selectedId;

  const allLessons = useMemo(() => modules.flatMap((m) => m.lessons), [modules]);
  const selectedLesson = useMemo(() => allLessons.find((l) => l.id === selectedId) ?? null, [allLessons, selectedId]);
  const selectedModule = useMemo(() => modules.find((m) => m.lessons.some((l) => l.id === selectedId)) ?? null, [modules, selectedId]);
  const totalLessons = allLessons.length;
  const lessonsWithVideo = allLessons.filter((l) => l.video_url).length;
  const productName = course?.product_id ? products.find((p) => p.id === course.product_id)?.name ?? null : null;
  const studentCount = courseId && studentsQuery.data ? studentsQuery.data[courseId] ?? 0 : null;
  const uploadsActive = Object.keys(videoUploads).length + Object.values(attUploads).reduce((n, l) => n + l.filter((u) => !u.error).length, 0);
  uploadsRef.current = uploadsActive;

  // "Salvo" aparece um instante depois que a fila esvazia sem falhas.
  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !queueState.saving && queueState.failed === 0) {
      setSavedFlash(true);
      const t = window.setTimeout(() => setSavedFlash(false), 2500);
      wasSaving.current = false;
      return () => window.clearTimeout(t);
    }
    if (queueState.saving) { wasSaving.current = true; setSavedFlash(false); }
  }, [queueState.saving, queueState.failed]);

  const busy = (id: string, on: boolean) => setBusyIds((prev) => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n; });

  // ─── Carregamento ────────────────────────────────────────────────
  const loadAttachments = useCallback(async (lessonId: string) => {
    setAttachments((prev) => ({ ...prev, [lessonId]: { status: "loading", items: prev[lessonId]?.items ?? [] } }));
    const { data, error } = await supabase.from("lesson_attachments").select("*").eq("lesson_id", lessonId).order("created_at", { ascending: false });
    setAttachments((prev) => ({ ...prev, [lessonId]: error ? { status: "error", items: [] } : { status: "ready", items: (data ?? []) as unknown as BuilderAttachment[] } }));
  }, []);

  const applySelection = useCallback((lesson: BuilderLesson | null) => {
    setSelectedId(lesson?.id ?? null);
    selectedIdRef.current = lesson?.id ?? null;
    if (lesson && !attLoadedRef.current.has(lesson.id)) { attLoadedRef.current.add(lesson.id); void loadAttachments(lesson.id); }
  }, [loadAttachments]);

  const loadAll = useCallback(async () => {
    if (!courseId) return;
    try {
      const [courseRes, modsRes] = await Promise.all([
        supabase.from("courses").select("*").eq("id", courseId).maybeSingle(),
        supabase.from("modules").select("*").eq("course_id", courseId).order("sort_order").order("created_at"),
      ]);
      if (courseRes.error || modsRes.error) { setLoadError(true); return; }
      const mods = (modsRes.data ?? []) as unknown as Omit<BuilderModule, "lessons">[];
      let lessons: BuilderLesson[] = [];
      if (mods.length > 0) {
        const { data, error } = await supabase.from("lessons").select("*").in("module_id", mods.map((m) => m.id)).order("sort_order").order("created_at");
        if (error) { setLoadError(true); return; }
        lessons = (data ?? []) as unknown as BuilderLesson[];
      }
      const byOrder = (a: { sort_order: number | null }, b: { sort_order: number | null }) => (a.sort_order ?? 0) - (b.sort_order ?? 0);
      const mapped: BuilderModule[] = [...mods].sort(byOrder).map((m) => ({ ...m, lessons: lessons.filter((l) => l.module_id === m.id).sort(byOrder) }));
      setLoadError(false);
      setCourse((courseRes.data as unknown as BuilderCourse | null) ?? null);
      setModules(mapped);
      modulesRef.current = mapped;
      savedVideoRef.current = Object.fromEntries(lessons.map((l) => [l.id, l.video_url]));
      if (!initialSelectDone.current) {
        initialSelectDone.current = true;
        setExpanded(new Set(mapped.map((m) => m.id)));
        const first = mapped.flatMap((m) => m.lessons)[0];
        if (first) applySelection(first);
      } else if (selectedIdRef.current && !lessons.some((l) => l.id === selectedIdRef.current)) {
        applySelection(null);
        setMobilePane("list");
      }
    } catch (error) {
      console.error("Falha ao carregar a área de membros:", error);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [courseId, applySelection]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  // ─── Fila de gravação ────────────────────────────────────────────
  const applyLocal = useCallback((lessonId: string, patch: Partial<BuilderLesson>) => {
    setModules((prev) => prev.map((m) => (m.lessons.some((l) => l.id === lessonId) ? { ...m, lessons: m.lessons.map((l) => (l.id === lessonId ? { ...l, ...patch } : l)) } : m)));
  }, []);

  const queueField = useCallback((lessonId: string, field: LessonField, value: unknown, delay = TEXT_DELAY) => {
    queue.set(`${lessonId}:${field}`, value, (v) => writeLesson(lessonId, { [field]: v }), delay, field);
  }, [queue]);

  const writeModuleOrder = useCallback(async (ids: string[]) => {
    const results = await Promise.all(ids.map((id, i) => supabase.from("modules").update({ sort_order: i }).eq("id", id)));
    const failed = results.find((r) => r.error);
    if (failed?.error) throw failed.error;
  }, []);
  const writeLessonOrder = useCallback(async (ids: string[]) => {
    const results = await Promise.all(ids.map((id, i) => supabase.from("lessons").update({ sort_order: i }).eq("id", id)));
    const failed = results.find((r) => r.error);
    if (failed?.error) throw failed.error;
  }, []);
  const queueModuleOrder = useCallback((list: BuilderModule[]) => queue.set("order:modules", list.map((m) => m.id), writeModuleOrder, 0, "ordem dos módulos"), [queue, writeModuleOrder]);
  const queueLessonOrder = useCallback((moduleId: string, list: BuilderLesson[]) => queue.set(`order:${moduleId}`, list.map((l) => l.id), writeLessonOrder, 0, "ordem das aulas"), [queue, writeLessonOrder]);

  // Ao sair da tela (ou fechar a aba) manda o que ainda estava esperando.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (queue.hasWork() || uploadsRef.current > 0) {
        void queue.flush();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => { window.removeEventListener("beforeunload", onBeforeUnload); void queue.flush(); };
  }, [queue]);

  // ─── Seleção ─────────────────────────────────────────────────────
  const selectLesson = useCallback(async (lesson: BuilderLesson) => {
    if (lesson.id === selectedIdRef.current) { setMobilePane("lesson"); return; }
    if (quizDirtyRef.current && !(await ask({ title: "Sair sem salvar o questionário?", description: "As mudanças no questionário desta aula ainda não foram salvas.", confirmLabel: "Sair sem salvar", cancelLabel: "Continuar editando", tone: "warning" }))) return;
    quizDirtyRef.current = false;
    void queue.flush();
    const fresh = modulesRef.current.flatMap((m) => m.lessons).find((l) => l.id === lesson.id) ?? lesson;
    applySelection(fresh);
    setMobilePane("lesson");
  }, [applySelection, ask, queue]);

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);

  const focusTitle = () => window.setTimeout(() => { const el = document.getElementById("lesson-title") as HTMLInputElement | null; el?.focus(); el?.select(); }, 80);

  // ─── Campos da aula ──────────────────────────────────────────────
  const onTitle = (value: string) => { const id = selectedIdRef.current; if (!id) return; applyLocal(id, { title: value }); queueField(id, "title", value); };
  const onTitleBlur = () => { const id = selectedIdRef.current; if (id) void queue.flush((k) => k === `${id}:title`); };
  const onDescription = (value: string) => { const id = selectedIdRef.current; if (!id) return; applyLocal(id, { description: value }); queueField(id, "description", value.trim() === "" ? null : value); };
  const onDuration = (value: number) => { const id = selectedIdRef.current; if (!id) return; applyLocal(id, { duration_minutes: value }); queueField(id, "duration_minutes", value); };
  const onDrip = (value: number) => { const id = selectedIdRef.current; if (!id) return; applyLocal(id, { drip_days: value }); queueField(id, "drip_days", value); };
  const onUnsetFree = () => { const id = selectedIdRef.current; if (!id) return; applyLocal(id, { is_free: false }); queueField(id, "is_free", false, 0); };
  const onFree = (value: boolean) => { const id = selectedIdRef.current; if (!id) return; applyLocal(id, { is_free: value }); queueField(id, "is_free", value, 0); };

  // ─── Vídeo ───────────────────────────────────────────────────────
  const setVideoError = (lessonId: string, message: string | null) => setVideoErrors((prev) => { const n = { ...prev }; if (message) n[lessonId] = message; else delete n[lessonId]; return n; });

  /** Apaga o arquivo do storage só se nenhuma outra aula da área (uma cópia, por exemplo) usa o mesmo endereço. */
  const releaseVideo = useCallback((url: string | null | undefined, exceptLessonIds: Set<string>) => {
    const path = courseContentPathFromUrl(url);
    if (!path) return;
    const inUse = modulesRef.current.flatMap((m) => m.lessons).some((l) => !exceptLessonIds.has(l.id) && l.video_url === url);
    if (!inUse) void removeCourseFiles([path]);
  }, []);

  const setVideo = async (lessonId: string, url: string | null, uploadedPath?: string): Promise<boolean> => {
    setVideoBusy((prev) => new Set(prev).add(lessonId));
    setVideoError(lessonId, null);
    try {
      await writeLesson(lessonId, { video_url: url });
    } catch (error) {
      if (uploadedPath) void removeCourseFiles([uploadedPath]);
      setVideoError(lessonId, error instanceof GoneError ? "Esta aula foi excluída. O vídeo não foi salvo." : "Não foi possível salvar o vídeo na aula. Confira a conexão e tente de novo.");
      return false;
    } finally {
      setVideoBusy((prev) => { const n = new Set(prev); n.delete(lessonId); return n; });
    }
    const previous = savedVideoRef.current[lessonId];
    savedVideoRef.current[lessonId] = url;
    applyLocal(lessonId, { video_url: url });
    if (previous && previous !== url) releaseVideo(previous, new Set([lessonId]));
    toast.success(url ? "Vídeo salvo na aula." : "Vídeo removido.");
    return true;
  };

  const handleVideoFile = async (file: File) => {
    const lessonId = selectedIdRef.current;
    if (!user || !lessonId || !courseId) return;
    if (videoUploads[lessonId]) return;
    const check = checkVideoFile(file);
    if (!check.ok) { setVideoError(lessonId, check.error ?? null); return; }
    const current = savedVideoRef.current[lessonId];
    if (courseContentPathFromUrl(current) && !(await ask({ title: "Trocar o vídeo enviado?", description: "Quando o novo terminar de subir, o arquivo atual é apagado do servidor.", confirmLabel: "Enviar o novo", cancelLabel: "Manter o atual", tone: "warning" }))) return;
    setVideoError(lessonId, null);
    const controller = new AbortController();
    const path = courseFilePath(user.id, courseId, "videos", check.extension);
    const patchUpload = (progress: number | null) => setVideoUploads((prev) => (prev[lessonId] ? { ...prev, [lessonId]: { ...prev[lessonId], progress } } : prev));
    setVideoUploads((prev) => ({ ...prev, [lessonId]: { name: file.name, progress: 0, controller, onCancel: () => controller.abort() } }));
    const { error } = await uploadWithProgress(COURSE_CONTENT_BUCKET, path, file, { contentType: check.contentType, onProgress: patchUpload, signal: controller.signal });
    setVideoUploads((prev) => { const n = { ...prev }; delete n[lessonId]; return n; });
    if (error) {
      if (controller.signal.aborted || error.message === "aborted") { toast.info("Envio do vídeo cancelado."); return; }
      setVideoError(lessonId, storageErrorMessage(error, "vídeo"));
      return;
    }
    const { data } = supabase.storage.from(COURSE_CONTENT_BUCKET).getPublicUrl(path);
    await setVideo(lessonId, data.publicUrl, path);
  };

  const onVideoLink = async (url: string) => {
    const lessonId = selectedIdRef.current;
    if (!lessonId) return false;
    const current = savedVideoRef.current[lessonId];
    if (courseContentPathFromUrl(current) && !(await ask({ title: "Trocar o vídeo enviado pelo link?", description: "O arquivo enviado é apagado do servidor e a aula passa a usar o link.", confirmLabel: "Usar o link", cancelLabel: "Manter o arquivo", tone: "warning" }))) return false;
    return setVideo(lessonId, url);
  };

  const onRemoveVideo = async () => {
    const lessonId = selectedIdRef.current;
    if (!lessonId) return;
    const isFile = !!courseContentPathFromUrl(savedVideoRef.current[lessonId]);
    if (!(await ask({ title: "Remover o vídeo desta aula?", description: isFile ? "O arquivo enviado é apagado do servidor. Não dá para desfazer." : "O link sai da aula. Você pode colar de novo depois.", confirmLabel: "Remover vídeo", cancelLabel: "Manter" }))) return;
    await setVideo(lessonId, null);
  };

  // ─── Materiais ───────────────────────────────────────────────────
  const patchAttUpload = (lessonId: string, id: string, patch: Partial<AttachmentUpload> | null) =>
    setAttUploads((prev) => ({ ...prev, [lessonId]: (prev[lessonId] ?? []).flatMap((u) => (u.id !== id ? [u] : patch ? [{ ...u, ...patch }] : [])) }));

  const handleAttachmentFiles = async (picked: File[]) => {
    const lessonId = selectedIdRef.current;
    if (!user || !lessonId || !courseId) return;
    const files = picked.slice(0, MAX_ATTACHMENTS_PER_BATCH);
    if (picked.length > files.length) toast.info(`Enviando os ${MAX_ATTACHMENTS_PER_BATCH} primeiros. Adicione o resto depois.`);
    const jobs = files.map((file) => {
      const check = checkAttachmentFile(file);
      const controller = new AbortController();
      const item: AttachmentUpload = { id: crypto.randomUUID(), name: file.name, size: file.size, progress: 0, error: check.ok ? null : check.error ?? "Arquivo recusado.", onCancel: () => controller.abort() };
      return { file, check, controller, item };
    });
    setAttUploads((prev) => ({ ...prev, [lessonId]: [...jobs.map((j) => j.item), ...(prev[lessonId] ?? [])] }));
    // um de cada vez: arquivos grandes em paralelo disputam a conexão e ninguém termina
    for (const job of jobs.filter((j) => j.check.ok)) {
      if (job.controller.signal.aborted) { patchAttUpload(lessonId, job.item.id, null); continue; }
      const path = courseFilePath(user.id, courseId, "attachments", job.check.extension);
      const { error } = await uploadWithProgress(COURSE_CONTENT_BUCKET, path, job.file, { contentType: job.check.contentType, signal: job.controller.signal, onProgress: (progress) => patchAttUpload(lessonId, job.item.id, { progress }) });
      if (error) {
        if (job.controller.signal.aborted || error.message === "aborted") patchAttUpload(lessonId, job.item.id, null);
        else patchAttUpload(lessonId, job.item.id, { error: storageErrorMessage(error, "arquivo") });
        continue;
      }
      const { data: urlData } = supabase.storage.from(COURSE_CONTENT_BUCKET).getPublicUrl(path);
      const { data: row, error: dbError } = await supabase.from("lesson_attachments").insert({
        lesson_id: lessonId, user_id: user.id, file_name: job.file.name.slice(0, 200), file_url: urlData.publicUrl, file_size: job.file.size, file_type: job.check.contentType,
      }).select().maybeSingle();
      if (dbError || !row) {
        void removeCourseFiles([path]);
        patchAttUpload(lessonId, job.item.id, { error: "O arquivo subiu, mas não foi ligado à aula. Tente de novo." });
        continue;
      }
      patchAttUpload(lessonId, job.item.id, null);
      setAttachments((prev) => ({ ...prev, [lessonId]: { status: prev[lessonId]?.status ?? "ready", items: [row as unknown as BuilderAttachment, ...(prev[lessonId]?.items ?? [])] } }));
    }
  };

  /** Arquivos de material que nenhuma linha usa mais (cópias de aula dividem o mesmo arquivo). */
  const releaseAttachmentFiles = async (urls: string[]) => {
    const unique = Array.from(new Set(urls));
    if (unique.length === 0) return;
    const { data, error } = await supabase.from("lesson_attachments").select("file_url").in("file_url", unique);
    if (error) return; // na dúvida, o arquivo fica
    const stillUsed = new Set((data ?? []).map((r) => r.file_url));
    void removeCourseFiles(unique.filter((u) => !stillUsed.has(u)).map((u) => courseContentPathFromUrl(u)));
  };

  // ─── Módulos e aulas ─────────────────────────────────────────────
  const createModule = async (title: string): Promise<boolean> => {
    if (!courseId) return false;
    const { data, error } = await supabase.from("modules").insert({ course_id: courseId, title, sort_order: nextOrder(modulesRef.current) }).select().maybeSingle();
    if (error || !data) { toast.error("Não foi possível criar o módulo. Tente de novo."); return false; }
    const created = { ...(data as unknown as Omit<BuilderModule, "lessons">), lessons: [] } as BuilderModule;
    setModules((prev) => [...prev, created]);
    setExpanded((prev) => new Set(prev).add(created.id));
    invalidate(["courses"]);
    toast.success("Módulo criado.");
    return true;
  };

  const renameModule = async (id: string, title: string) => {
    const previous = modulesRef.current.find((m) => m.id === id)?.title;
    if (!title || title === previous) return;
    setModules((prev) => prev.map((m) => (m.id === id ? { ...m, title } : m)));
    const { data, error } = await supabase.from("modules").update({ title }).eq("id", id).select("id");
    if (error || !data || data.length === 0) {
      setModules((prev) => prev.map((m) => (m.id === id ? { ...m, title: previous ?? m.title } : m)));
      toast.error("Não foi possível renomear o módulo. Tente de novo.");
      return;
    }
    toast.success("Módulo renomeado.");
  };

  const moveModule = (id: string, dir: -1 | 1) => {
    const next = moveBy(modulesRef.current, id, dir);
    if (!next) return;
    const numbered = renumber(next);
    setModules(numbered);
    queueModuleOrder(numbered);
  };

  const onReorderLessons = (moduleId: string, order: BuilderLesson[]) => setModules((prev) => prev.map((m) => (m.id === moduleId ? { ...m, lessons: order } : m)));
  const commitLessonOrder = (moduleId: string) => {
    const mod = modulesRef.current.find((m) => m.id === moduleId);
    if (!mod) return;
    const numbered = renumber(mod.lessons);
    if (numbered.every((l, i) => l === mod.lessons[i])) return; // nada mudou de lugar
    setModules((prev) => prev.map((m) => (m.id === moduleId ? { ...m, lessons: numbered } : m)));
    queueLessonOrder(moduleId, numbered);
  };
  const moveLesson = (moduleId: string, lessonId: string, dir: -1 | 1) => {
    const mod = modulesRef.current.find((m) => m.id === moduleId);
    const next = mod ? moveBy(mod.lessons, lessonId, dir) : null;
    if (!next) return;
    const numbered = renumber(next);
    setModules((prev) => prev.map((m) => (m.id === moduleId ? { ...m, lessons: numbered } : m)));
    queueLessonOrder(moduleId, numbered);
  };

  const moveLessonTo = async (lesson: BuilderLesson, targetId: string): Promise<string | null> => {
    await queue.flush((k) => k.startsWith("order:"));
    const plan = moveLessonToModule(modulesRef.current, lesson.id, targetId);
    if (!plan) return "Escolha outro módulo.";
    try {
      for (const row of plan.changed) await writeLesson(row.id, { module_id: row.module_id, sort_order: row.sort_order });
    } catch (error) {
      void loadAll();
      return error instanceof GoneError ? "A aula não existe mais. Recarreguei o conteúdo." : "Não foi possível mover a aula. Confira a conexão e tente de novo.";
    }
    setModules(plan.modules);
    modulesRef.current = plan.modules;
    setExpanded((prev) => new Set(prev).add(targetId));
    toast.success(`Aula movida para ${plan.modules.find((m) => m.id === targetId)?.title ?? "o módulo"}.`);
    return null;
  };

  const createLesson = async (moduleId: string) => {
    const mod = modulesRef.current.find((m) => m.id === moduleId);
    if (!mod) return;
    const { data, error } = await supabase.from("lessons").insert({ module_id: moduleId, title: "Nova aula", sort_order: nextOrder(mod.lessons) }).select().maybeSingle();
    if (error || !data) { toast.error("Não foi possível criar a aula. Tente de novo."); return; }
    const lesson = data as unknown as BuilderLesson;
    void queue.flush();
    savedVideoRef.current[lesson.id] = lesson.video_url;
    setModules((prev) => prev.map((m) => (m.id === moduleId ? { ...m, lessons: [...m.lessons, lesson] } : m)));
    setAttachments((prev) => ({ ...prev, [lesson.id]: { status: "ready", items: [] } }));
    attLoadedRef.current.add(lesson.id);
    setExpanded((prev) => new Set(prev).add(moduleId));
    quizDirtyRef.current = false;
    applySelection(lesson);
    setMobilePane("lesson");
    invalidate(["courses"]);
    focusTitle();
  };

  /** Cópia das linhas de material para outra aula (o arquivo é o mesmo). */
  const copyAttachments = async (pairs: Array<[string, string]>) => {
    if (!user || pairs.length === 0) return true;
    const { data, error } = await supabase.from("lesson_attachments").select("*").in("lesson_id", pairs.map((p) => p[0]));
    if (error) return false;
    const map = new Map(pairs);
    const rows = ((data ?? []) as unknown as BuilderAttachment[]).map((a) => ({ lesson_id: map.get(a.lesson_id)!, user_id: user.id, file_name: a.file_name, file_url: a.file_url, file_size: a.file_size, file_type: a.file_type }));
    if (rows.length === 0) return true;
    const { error: insError } = await supabase.from("lesson_attachments").insert(rows);
    return !insError;
  };
  const copyQuiz = async (fromId: string, toId: string) => {
    if (!caps.quiz) return true;
    const { data, error } = await supabase.rpc("get_lesson_quiz_for_owner" as never, { _lesson_id: fromId } as never);
    if (error) return false;
    const q = data as { title: string; passing_score: number; max_attempts: number; questions: Array<{ question: string; options: string[]; correct_index: number; explanation: string | null }> } | null;
    if (!q || !q.questions?.length) return true;
    const { error: saveError } = await supabase.rpc("save_lesson_quiz" as never, { _lesson_id: toId, _quiz: { title: q.title, passing_score: q.passing_score, max_attempts: q.max_attempts, questions: q.questions.map((x) => ({ question: x.question, options: x.options, correct_index: x.correct_index, explanation: x.explanation })) } } as never);
    return !saveError;
  };

  const duplicateLesson = async (lesson: BuilderLesson) => {
    const mod = modulesRef.current.find((m) => m.id === lesson.module_id);
    if (!mod) return;
    await queue.flush((k) => k.startsWith(`${lesson.id}:`));
    const source = mod.lessons.find((l) => l.id === lesson.id) ?? lesson;
    busy(lesson.id, true);
    const { data, error } = await supabase.from("lessons").insert({
      module_id: source.module_id, title: `${source.title} (cópia)`.slice(0, 120), description: source.description, video_url: source.video_url,
      duration_minutes: source.duration_minutes, is_free: false, drip_days: source.drip_days, sort_order: nextOrder(mod.lessons),
    }).select().maybeSingle();
    if (error || !data) { busy(lesson.id, false); toast.error("Não foi possível duplicar a aula. Tente de novo."); return; }
    const copy = data as unknown as BuilderLesson;
    savedVideoRef.current[copy.id] = copy.video_url;
    setModules((prev) => prev.map((m) => (m.id === copy.module_id ? { ...m, lessons: [...m.lessons, copy] } : m)));
    const [attOk, quizOk] = await Promise.all([copyAttachments([[source.id, copy.id]]), copyQuiz(source.id, copy.id)]);
    busy(lesson.id, false);
    invalidate(["courses"]);
    quizDirtyRef.current = false;
    attLoadedRef.current.add(copy.id);
    applySelection(copy);
    void loadAttachments(copy.id);
    setMobilePane("lesson");
    if (attOk && quizOk) toast.success("Aula duplicada com o vídeo, os materiais e o questionário.");
    else toast.warning("A aula foi duplicada, mas parte dos materiais ou do questionário não veio junto. Confira a cópia.");
  };

  const duplicateModule = async (moduleId: string) => {
    const mod = modulesRef.current.find((m) => m.id === moduleId);
    if (!mod || !courseId) return;
    await queue.flush();
    busy(moduleId, true);
    const { data: newMod, error } = await supabase.from("modules").insert({ course_id: courseId, title: `${mod.title} (cópia)`.slice(0, 80), sort_order: nextOrder(modulesRef.current) }).select().maybeSingle();
    if (error || !newMod) { busy(moduleId, false); toast.error("Não foi possível duplicar o módulo. Tente de novo."); return; }
    let lessons: BuilderLesson[] = [];
    let partial = false;
    if (mod.lessons.length > 0) {
      const { data: rows, error: lErr } = await supabase.from("lessons").insert(mod.lessons.map((l, i) => ({
        module_id: newMod.id, title: l.title, description: l.description, video_url: l.video_url, duration_minutes: l.duration_minutes, is_free: false, drip_days: l.drip_days, sort_order: i,
      }))).select();
      if (lErr || !rows) partial = true;
      else {
        lessons = (rows as unknown as BuilderLesson[]).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
        // a cópia de cada aula é achada pela posição, que foi gravada igual à da original
        const pairs = mod.lessons.map((l, i) => [l.id, lessons.find((c) => c.sort_order === i)?.id] as const).filter((p): p is readonly [string, string] => !!p[1]).map((p) => [p[0], p[1]] as [string, string]);
        lessons.forEach((l) => { savedVideoRef.current[l.id] = l.video_url; });
        const okAtt = await copyAttachments(pairs);
        const okQuiz = (await Promise.all(pairs.map(([a, b]) => copyQuiz(a, b)))).every(Boolean);
        partial = !okAtt || !okQuiz;
      }
    }
    busy(moduleId, false);
    const created: BuilderModule = { ...(newMod as unknown as Omit<BuilderModule, "lessons">), lessons };
    setModules((prev) => [...prev, created]);
    setExpanded((prev) => new Set(prev).add(created.id));
    invalidate(["courses"]);
    if (partial) toast.warning("O módulo foi duplicado, mas parte das aulas ou dos materiais não veio junto. Confira a cópia.");
    else toast.success("Módulo duplicado.");
  };

  // ─── Exclusão ────────────────────────────────────────────────────
  const askDeleteModule = (id: string) => { const mod = modulesRef.current.find((m) => m.id === id); if (mod) setDeleteTarget({ type: "module", id, label: mod.title, lessons: mod.lessons.length }); };
  const askDeleteLesson = (id: string) => { const l = modulesRef.current.flatMap((m) => m.lessons).find((x) => x.id === id); if (l) setDeleteTarget({ type: "lesson", id, label: l.title || "Aula sem título" }); };
  const askDeleteAttachment = (att: BuilderAttachment) => setDeleteTarget({ type: "attachment", id: att.id, label: att.file_name, att });

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.type === "attachment") {
        const { att } = deleteTarget;
        const { error } = await supabase.from("lesson_attachments").delete().eq("id", att.id).select("id");
        if (error) { toast.error("Não foi possível remover o material. Tente de novo."); return; }
        setAttachments((prev) => ({ ...prev, [att.lesson_id]: { status: prev[att.lesson_id]?.status ?? "ready", items: (prev[att.lesson_id]?.items ?? []).filter((a) => a.id !== att.id) } }));
        void releaseAttachmentFiles([att.file_url]);
        toast.success("Material removido.");
        return;
      }

      const isModule = deleteTarget.type === "module";
      const lessons = isModule ? modulesRef.current.find((m) => m.id === deleteTarget.id)?.lessons ?? [] : modulesRef.current.flatMap((m) => m.lessons).filter((l) => l.id === deleteTarget.id);
      const ids = new Set(lessons.map((l) => l.id));
      const ofThese = (k: string) => ids.has(k.split(":")[0]);
      await queue.flush(ofThese);

      let attachmentUrls: string[] = [];
      if (ids.size > 0) {
        const { data: rows, error: readError } = await supabase.from("lesson_attachments").select("file_url").in("lesson_id", Array.from(ids));
        if (readError) { toast.error("Não foi possível conferir os materiais antes de excluir. Tente de novo."); return; }
        attachmentUrls = (rows ?? []).map((r) => r.file_url);
      }
      // Uma instrução só: o banco leva aulas, materiais, questionários e progresso junto (cascata).
      const { data: gone, error } = isModule
        ? await supabase.from("modules").delete().eq("id", deleteTarget.id).select("id")
        : await supabase.from("lessons").delete().eq("id", deleteTarget.id).select("id");
      if (error || !gone || gone.length === 0) {
        toast.error(`Não foi possível excluir ${isModule ? "o módulo" : "a aula"}. Recarreguei o conteúdo para mostrar o que ficou.`);
        void loadAll();
        return;
      }
      queue.drop(ofThese);

      let remaining = modulesRef.current.filter((m) => !(isModule && m.id === deleteTarget.id)).map((m) => ({ ...m, lessons: m.lessons.filter((l) => !ids.has(l.id)) }));
      // mantém a ordem contígua
      if (isModule) {
        const numbered = renumber(remaining);
        if (numbered.some((m, i) => m !== remaining[i])) queueModuleOrder(numbered);
        remaining = numbered;
      } else {
        const owner = lessons[0]?.module_id;
        remaining = remaining.map((m) => {
          if (m.id !== owner) return m;
          const numbered = renumber(m.lessons);
          if (numbered.some((l, i) => l !== m.lessons[i])) queueLessonOrder(m.id, numbered);
          return { ...m, lessons: numbered };
        });
      }
      const videoUrls = lessons.map((l) => savedVideoRef.current[l.id] ?? l.video_url);
      setModules(remaining);
      modulesRef.current = remaining;
      // Só depois que o banco confirmou é que os arquivos saem do storage.
      videoUrls.forEach((u) => releaseVideo(u, ids));
      void releaseAttachmentFiles(attachmentUrls);
      lessons.forEach((l) => { delete savedVideoRef.current[l.id]; });

      if (selectedIdRef.current && ids.has(selectedIdRef.current)) {
        quizDirtyRef.current = false;
        applySelection(remaining.flatMap((m) => m.lessons)[0] ?? null);
        setMobilePane("list");
      }
      invalidate(["courses"]);
      toast.success(isModule ? "Módulo excluído." : "Aula excluída.");
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  // ─── Área ────────────────────────────────────────────────────────
  const onDetailsSaved = (saved: SavedCourse) => {
    setCourse((prev) => (prev ? { ...prev, ...saved } : prev));
    invalidate(["courses"]);
  };

  const confirmPublish = async (publish: boolean): Promise<string | null> => {
    if (!course || !user) return "Sua sessão expirou. Entre de novo.";
    await queue.flush();
    const { data, error } = await supabase.from("courses").update({ is_published: publish }).eq("id", course.id).eq("user_id", user.id).select("id");
    if (error) return publishErrorMessage(error.message, publish);
    if (!data || data.length === 0) return "A área não foi encontrada. Atualize a página.";
    setCourse((prev) => (prev ? { ...prev, is_published: publish } : prev));
    invalidate(["courses"]);
    toast.success(publish ? "Área publicada." : "Área despublicada.");
    return null;
  };

  const openPreview = () => { void queue.flush(); setPreviewOpen(true); };
  const openDetails = (product = false) => { setFocusProduct(product); setDetailsOpen(true); };
  const openAnalytics = async () => { await queue.flush(); navigate(`/vendas/conteudo/${courseId}/analytics`, { state: { from: "builder" } }); };
  const goBack = async () => {
    if (uploadsRef.current > 0 && !(await ask({ title: "Sair com um envio em andamento?", description: "O arquivo que está subindo é cancelado.", confirmLabel: "Sair e cancelar", cancelLabel: "Ficar", tone: "warning" }))) return;
    Object.values(videoUploads).forEach((u) => u.controller.abort());
    await queue.flush();
    navigate("/vendas/conteudo");
  };

  // ─── Estados de tela cheia ───────────────────────────────────────
  if (loading) {
    return (
      <div className="vp-seller-shell vp-stage flex h-[100dvh] flex-col" aria-busy="true" aria-label="Carregando a área de membros">
        <div className="flex h-[72px] shrink-0 items-center gap-3 border-b border-border bg-background px-4 sm:px-6">
          <span className="vp-skel h-11 w-11 rounded-full" />
          <span className="vp-skel h-6 w-56 rounded-full" />
        </div>
        <div className="min-h-0 flex-1 space-y-3 p-4 sm:p-5 lg:max-w-[400px]">
          <span className="vp-skel block h-24 w-full rounded-[22px]" />
          <span className="vp-skel block h-16 w-full rounded-[22px]" />
          <span className="vp-skel block h-16 w-full rounded-[22px]" />
        </div>
      </div>
    );
  }

  if (loadError || !course) {
    return (
      <div className="vp-seller-shell vp-stage grid h-[100dvh] place-items-center px-4">
        <div className="w-full max-w-[460px]">
          <StepEmpty
            icon={<AlertCircle className="h-7 w-7" />}
            title={loadError ? "Não foi possível abrir esta área" : "Área de membros não encontrada"}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {loadError && <button type="button" onClick={() => { setLoading(true); void loadAll(); }} className="vp-cta h-11 px-6">Tentar de novo</button>}
                <button type="button" onClick={() => navigate("/vendas/conteudo")} className="vp-ghost h-11 px-6"><ArrowLeft className="h-4 w-4" />Voltar para a lista</button>
              </div>
            }
          >
            {loadError ? "Confira a conexão e tente de novo. Nada foi alterado." : "Ela pode ter sido excluída ou não pertencer a esta conta."}
          </StepEmpty>
        </div>
      </div>
    );
  }

  const held = !!course.admin_hold_at;
  const status = held ? { label: "Tirada do ar", tone: "alert" as const } : course.is_published ? { label: "Publicada", tone: "ok" as const } : { label: "Rascunho", tone: "idle" as const };
  const readiness = courseReadiness({ lessons: totalLessons, productId: course.product_id, productName, published: course.is_published, held });
  const subtitleParts = [plural(modules.length, "módulo", "módulos"), plural(totalLessons, "aula", "aulas")];
  if (studentCount !== null) subtitleParts.push(plural(studentCount, "aluno", "alunos"));
  const lessonIndex = selectedModule && selectedLesson ? selectedModule.lessons.findIndex((l) => l.id === selectedLesson.id) : 0;
  const selAtt = selectedId ? attachments[selectedId] : undefined;

  const saveStatus = queueState.failed > 0 ? (
    <button type="button" onClick={() => void queue.retry()} className="ma-save ma-save-bad rounded-full"><AlertCircle className="h-4 w-4" aria-hidden />Não salvou. Tentar de novo</button>
  ) : queueState.saving || uploadsActive > 0 ? (
    <span className="ma-save"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />{uploadsActive > 0 && !queueState.saving ? "Enviando arquivo…" : "Salvando…"}</span>
  ) : savedFlash ? (
    <span className="ma-save ma-save-ok"><Check className="h-4 w-4" strokeWidth={3} aria-hidden />Salvo</span>
  ) : (
    <span className="ma-save">Tudo salvo</span>
  );

  const deleteCopy = deleteTarget?.type === "module"
    ? { title: "Excluir este módulo?", keep: "Manter módulo", confirm: "Excluir módulo", body: deleteTarget.lessons === 0 ? "O módulo não tem aulas. Não dá para desfazer." : `${deleteTarget.lessons === 1 ? "A aula dele sai" : `As ${deleteTarget.lessons} aulas dele saem`} junto, com os vídeos enviados, os materiais, os questionários e o progresso dos alunos. Não dá para desfazer.` }
    : deleteTarget?.type === "attachment"
      ? { title: "Remover este material?", keep: "Manter material", confirm: "Remover material", body: "O arquivo deixa de aparecer para os alunos e é apagado. Não dá para desfazer." }
      : { title: "Excluir esta aula?", keep: "Manter aula", confirm: "Excluir aula", body: "O vídeo enviado, os materiais, o questionário e o progresso dos alunos nesta aula saem junto. Não dá para desfazer." };

  return (
    <div className="vp-seller-shell vp-stage flex h-[100dvh] flex-col overflow-hidden">
      <header className="ma-bhead">
        <button type="button" onClick={() => void goBack()} aria-label="Voltar para as áreas de membros" className="vp-orb shrink-0"><ArrowLeft className="h-[18px] w-[18px]" /></button>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate font-heading text-[18px] font-extrabold leading-tight tracking-[-0.03em] text-foreground sm:text-[19px]">{course.title}</h1>
            <StatusPill label={status.label} tone={status.tone} className="hidden shrink-0 sm:inline-flex" />
          </div>
          <p className="truncate text-[13px] text-muted-foreground"><span className="hidden md:inline">{subtitleParts.join(", ")}</span><span role="status" aria-live="polite" className="md:hidden">{queueState.failed > 0 ? "Não salvou" : queueState.saving ? "Salvando…" : status.label}</span></p>
        </div>

        <div role="status" aria-live="polite" className="hidden shrink-0 md:block">{saveStatus}</div>

        <div className="hidden items-center gap-2 md:flex">
          <button type="button" onClick={openPreview} className="vp-ghost"><MonitorPlay className="h-4 w-4" />Ver como aluno</button>
          <div className="hidden items-center gap-2 xl:flex">
            <button type="button" onClick={() => void openAnalytics()} className="vp-ghost"><BarChart3 className="h-4 w-4" />Estatísticas</button>
            <button type="button" onClick={() => openDetails()} className="vp-ghost"><Pencil className="h-4 w-4" />Detalhes</button>
          </div>
        </div>

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Mais ações da área" className="vp-orb ma-more shrink-0"><MoreHorizontal className="h-[18px] w-[18px]" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={16} sideOffset={6} className={sellerMenuContent}>
            <SellerMenuItem icon={MonitorPlay} label="Ver como aluno" onSelect={openPreview} />
            <SellerMenuItem icon={Pencil} label="Detalhes da área" hint="Nome, capa e produto" onSelect={() => openDetails()} />
            <SellerMenuItem icon={BarChart3} label="Estatísticas" onSelect={() => void openAnalytics()} />
            {queueState.failed > 0 && (<><SellerMenuSeparator /><SellerMenuItem icon={AlertCircle} label="Tentar salvar de novo" destructive onSelect={() => void queue.retry()} /></>)}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="shrink-0">
          <button type="button" onClick={() => setPublishOpen(true)} className={cn("ma-pub", course.is_published || held ? "vp-ghost" : "vp-cta")}>
            {course.is_published ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            {course.is_published ? "Despublicar" : "Publicar"}
          </button>
        </div>
      </header>

      {held && (
        <div role="alert" className="shrink-0 border-b border-destructive/20 bg-destructive/10 px-4 py-3 sm:px-6">
          <p className="text-[14px] font-semibold text-destructive">A equipe tirou esta área do ar{course.admin_hold_reason ? `. Motivo: ${course.admin_hold_reason}` : "."}</p>
          <p className="mt-0.5 text-[13.5px] text-destructive/90">Você pode continuar editando. Para voltar a publicar, fale com o suporte.</p>
        </div>
      )}

      <div className="ma-bgrid" data-pane={mobilePane}>
        <aside aria-label="Módulos e aulas" className="ma-aside">
          {!readiness.live && !held && (
            <div className="ma-aside-track">
              <p className="mb-3 text-[13.5px] font-semibold text-foreground">Para liberar acesso a quem compra</p>
              <ReadinessTrack
                readiness={readiness}
                actions={{
                  content: { label: modules.length === 0 ? "Criar módulo" : "Criar aula", onClick: () => (modules.length === 0 ? setCreatingModule(true) : void createLesson(modules[0].id)) },
                  product: { label: "Vincular produto", onClick: () => openDetails(true) },
                  publish: { label: "Publicar", onClick: () => setPublishOpen(true) },
                }}
              />
            </div>
          )}
          <div className="ma-aside-head">
            <h2 className="font-heading text-[16px] font-extrabold tracking-[-0.02em] text-foreground">Módulos e aulas</h2>
            <p className="text-[13px] text-muted-foreground">{totalLessons === 0 ? "Nenhuma aula ainda." : `${lessonsWithVideo} de ${plural(totalLessons, "aula", "aulas")} com vídeo. Arraste pela alça para mudar a ordem.`}</p>
          </div>
          <CurriculumPanel
            modules={modules}
            selectedLessonId={selectedId}
            expanded={expanded}
            onToggleExpand={toggleExpand}
            onSelectLesson={(l) => void selectLesson(l)}
            onCreateModule={createModule}
            onRenameModule={(id, title) => void renameModule(id, title)}
            onDuplicateModule={(id) => void duplicateModule(id)}
            onDeleteModule={askDeleteModule}
            onMoveModule={moveModule}
            onCreateLesson={(id) => void createLesson(id)}
            onDuplicateLesson={(l) => void duplicateLesson(l)}
            onAskMoveLesson={setMoveTarget}
            onDeleteLesson={askDeleteLesson}
            onMoveLesson={moveLesson}
            onReorderLessons={onReorderLessons}
            onCommitLessonOrder={commitLessonOrder}
            creatingModule={creatingModule}
            setCreatingModule={setCreatingModule}
            busyIds={busyIds}
          />
        </aside>

        <main className="ma-main">
          {selectedLesson && selectedModule ? (
            <LessonEditor
              key={selectedLesson.id}
              lesson={selectedLesson}
              moduleTitle={selectedModule.title}
              lessonNumber={lessonIndex + 1}
              lessonTotal={selectedModule.lessons.length}
              onTitle={onTitle}
              onTitleBlur={onTitleBlur}
              onDescription={onDescription}
              onDuration={onDuration}
              onDrip={onDrip}
              onUnsetFree={onUnsetFree}
              onFree={onFree}
              showFree={caps.drip}
              showDrip={caps.drip}
              showQuiz={caps.quiz}
              onQuizDirty={(d) => { quizDirtyRef.current = d; }}
              videoBusy={videoBusy.has(selectedLesson.id)}
              videoUpload={videoUploads[selectedLesson.id] ?? null}
              videoError={videoErrors[selectedLesson.id] ?? null}
              onDismissVideoError={() => setVideoError(selectedLesson.id, null)}
              onVideoFile={(f) => void handleVideoFile(f)}
              onVideoLink={onVideoLink}
              onRemoveVideo={() => void onRemoveVideo()}
              attachmentsStatus={selAtt?.status ?? "loading"}
              attachments={selAtt?.items ?? []}
              attachmentUploads={attUploads[selectedLesson.id] ?? []}
              onAttachmentFiles={(files) => void handleAttachmentFiles(files)}
              onDeleteAttachment={askDeleteAttachment}
              onRetryAttachments={() => void loadAttachments(selectedLesson.id)}
              onDismissAttachment={(id) => patchAttUpload(selectedLesson.id, id, null)}
              onDeleteLesson={() => askDeleteLesson(selectedLesson.id)}
              onBack={() => setMobilePane("list")}
            />
          ) : (
            <div className="mx-auto grid min-h-full w-full max-w-[560px] place-items-center px-4 py-10">
              <StepEmpty
                icon={totalLessons === 0 ? <Layers className="h-7 w-7" /> : <Video className="h-7 w-7" />}
                title={totalLessons === 0 ? "Crie a primeira aula" : "Escolha uma aula para editar"}
                action={<button type="button" onClick={() => setMobilePane("list")} className="vp-ghost h-11 px-6 lg:hidden"><ArrowLeft className="h-4 w-4" />Módulos e aulas</button>}
              >
                {totalLessons === 0
                  ? "Crie um módulo e, dentro dele, as aulas. Aqui você coloca o vídeo, a descrição, os materiais e o questionário."
                  : "Toque numa aula da lista para editar o vídeo, a descrição e os materiais."}
              </StepEmpty>
            </div>
          )}
        </main>
      </div>

      <CourseDetailsDialog open={detailsOpen} onOpenChange={setDetailsOpen} course={course} products={products} focusProduct={focusProduct} onSaved={onDetailsSaved} />
      <PublishDialog
        open={publishOpen} onOpenChange={setPublishOpen} course={course} readiness={readiness} onConfirm={confirmPublish}
        stepActions={{
          content: { label: modules.length === 0 ? "Criar módulo" : "Criar aula", onClick: () => { setPublishOpen(false); if (modules.length === 0) setCreatingModule(true); else void createLesson(modules[0].id); } },
          product: { label: "Vincular produto", onClick: () => { setPublishOpen(false); openDetails(true); } },
        }}
      />
      <StudentPreview open={previewOpen} onOpenChange={setPreviewOpen} courseId={course.id} lessonId={selectedId} published={course.is_published} />
      <MoveLessonDialog lesson={moveTarget} modules={modules} onOpenChange={(o) => { if (!o) setMoveTarget(null); }} onMove={moveLessonTo} />

      <ConfirmDialog
        open={!!deleteTarget} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }} busy={deleting} busyLabel="Excluindo…"
        title={deleteCopy.title} confirmLabel={deleteCopy.confirm} cancelLabel={deleteCopy.keep}
        description={
          <div className="space-y-2">
            <span className="block break-words font-semibold text-foreground">{deleteTarget?.label}</span>
            <p>{deleteCopy.body}</p>
          </div>
        }
        onConfirm={confirmDelete}
      />
      {confirmDialog}
    </div>
  );
}
