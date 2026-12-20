import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { GraduationCap, LayoutGrid, List, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { CourseDetailsDialog, type DetailsCourse } from "@/components/course/CourseDetailsDialog";
import { PublishDialog } from "@/components/course/PublishDialog";
import { ContentCourseCard } from "@/components/course/ContentCourseCard";
import { COURSE_ROW_GRID, ContentCourseRow } from "@/components/course/ContentCourseRow";
import type { CourseMenuHandlers } from "@/components/course/CourseActionsMenu";
import { getMemberAreaLink, type ContentCourse, type ContentCourseStats, type ContentFilterId, type ContentProduct } from "@/components/course/contentPresentation";
import { courseReadiness, plural, publishErrorMessage, studentPreviewPath } from "@/components/course/builder/builderModel";
import { deleteCourseWithFiles, fetchStudentCounts } from "@/components/course/courseApi";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { PageHead } from "@/components/seller-ui/PageHead";
import { SearchField } from "@/components/seller-ui/SearchField";
import { CardZoomControl, useCardZoom } from "@/components/seller-ui/CardZoom";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { StatBand } from "@/components/seller-ui/StatBand";
import { ConfirmDialog } from "@/components/seller-ui/confirm";
import { Money } from "@/components/home/Money";
import { Seo } from "@/components/Seo";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useCourses as useCoursesQuery, useInvalidateAll, useProducts as useProductsQuery, useProductRevenue } from "@/hooks/useQueryData";

type ViewMode = "grid" | "list";
const VIEW_KEY = "vp-courses-view";
const NO_STATS: ContentCourseStats = { modules: 0, lessons: 0 };
const nf = new Intl.NumberFormat("pt-BR");

const readView = (): ViewMode => {
  try { return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; }
};

export default function AdminConteudo() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const coursesQuery = useCoursesQuery();
  const { isLoading, isError, refetch } = coursesQuery;
  // Padrões estáveis: um [] novo a cada render refaria os efeitos abaixo em loop enquanto carrega ou falha.
  const coursesRaw = useMemo(() => coursesQuery.data ?? [], [coursesQuery.data]);
  const productsQuery = useProductsQuery();
  const productsRaw = useMemo(() => productsQuery.data ?? [], [productsQuery.data]);
  const revenueQuery = useProductRevenue();
  const revenueByProduct = useMemo(() => revenueQuery.data ?? {}, [revenueQuery.data]);
  const invalidateAll = useInvalidateAll();

  // null = não dá para saber (função ainda não aplicada ou falha): a tela mostra "—", nunca "0 alunos".
  const studentsQuery = useQuery({ queryKey: ["course-students", user?.id], queryFn: fetchStudentCounts, enabled: !!user?.id, staleTime: 60_000 });
  const studentCounts = studentsQuery.data ?? null;

  const zoom = useCardZoom("courses");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ContentFilterId>("all");
  const [viewMode, setViewModeState] = useState<ViewMode>(readView);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsCourse, setDetailsCourse] = useState<DetailsCourse | null>(null);
  const [focusProduct, setFocusProduct] = useState(false);
  const [publishTarget, setPublishTarget] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimer = useRef<number>();

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode);
    try { window.localStorage.setItem(VIEW_KEY, mode); } catch { /* modo privado */ }
  };

  const courses = useMemo(
    () => coursesRaw.map((course) => {
      const { modules: _modules, ...rest } = course;
      return { ...rest, is_published: !!rest.is_published } as ContentCourse;
    }),
    [coursesRaw],
  );

  const products = useMemo(
    () => productsRaw.map((p) => ({ id: p.id, name: p.name, price: Number(p.price), status: (p as { status?: string | null }).status ?? null })) as (ContentProduct & { status: string | null })[],
    [productsRaw],
  );
  const productNames = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);

  const courseStats = useMemo(() => {
    const stats: Record<string, ContentCourseStats> = {};
    coursesRaw.forEach((course) => {
      const modules = course.modules || [];
      stats[course.id] = { modules: modules.length, lessons: modules.reduce((acc, m) => acc + (m.lessons?.length || 0), 0) };
    });
    return stats;
  }, [coursesRaw]);

  const reload = () => invalidateAll(["courses", "course-students", "products", "transactions"]);

  const openNew = () => { setDetailsCourse(null); setFocusProduct(false); setDetailsOpen(true); };
  const openEdit = (course: ContentCourse, product = false) => {
    setDetailsCourse({ id: course.id, title: course.title, description: course.description, category: course.category, product_id: course.product_id, thumbnail_url: course.thumbnail_url });
    setFocusProduct(product);
    setDetailsOpen(true);
  };

  const confirmPublish = async (publish: boolean): Promise<string | null> => {
    if (!user || !publishTarget) return "Sua sessão expirou. Entre de novo.";
    const { data, error } = await supabase.from("courses").update({ is_published: publish }).eq("id", publishTarget).eq("user_id", user.id).select("id");
    if (error) return publishErrorMessage(error.message, publish);
    if (!data || data.length === 0) return "A área não foi encontrada. Atualize a página.";
    reload();
    toast.success(publish ? "Área publicada." : "Área despublicada.");
    return null;
  };

  const confirmDelete = async () => {
    if (!user || !deleteTarget) return;
    setDeleting(true);
    const { ok } = await deleteCourseWithFiles(deleteTarget, user.id);
    setDeleting(false);
    if (!ok) { toast.error("Não foi possível excluir a área. Confira a conexão e tente de novo."); return; }
    setDeleteTarget(null);
    reload();
    toast.success("Área excluída.");
  };

  const counts = useMemo(() => {
    const held = courses.filter((c) => c.admin_hold_at).length;
    const published = courses.filter((c) => c.is_published && !c.admin_hold_at).length;
    return { all: courses.length, published, held, draft: courses.length - published - held };
  }, [courses]);

  const filteredCourses = useMemo(() => {
    const query = search.trim().toLowerCase();
    return courses.filter((course) => {
      const matchesSearch =
        query.length === 0 ||
        course.title.toLowerCase().includes(query) ||
        !!course.description?.toLowerCase().includes(query) ||
        !!course.category?.toLowerCase().includes(query) ||
        (course.product_id ? !!productNames.get(course.product_id)?.toLowerCase().includes(query) : false);
      const held = !!course.admin_hold_at;
      const matchesFilter = filter === "all" || (filter === "held" ? held : filter === "published" ? course.is_published && !held : !course.is_published && !held);
      return matchesSearch && matchesFilter;
    });
  }, [courses, filter, search, productNames]);

  const totals = useMemo(() => {
    let modules = 0;
    let lessons = 0;
    Object.values(courseStats).forEach((s) => { modules += s.modules; lessons += s.lessons; });
    // Duas áreas no mesmo produto não contam a receita duas vezes.
    const seen = new Set<string>();
    let revenue = 0;
    courses.forEach((c) => {
      if (c.product_id && !seen.has(c.product_id)) { seen.add(c.product_id); revenue += revenueByProduct[c.product_id] || 0; }
    });
    const students = studentCounts ? Object.values(studentCounts).reduce((acc, n) => acc + n, 0) : null;
    return { modules, lessons, revenue, students };
  }, [courseStats, courses, revenueByProduct, studentCounts]);

  const courseLink = (id: string) => getMemberAreaLink(window.location.origin, id);

  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(courseLink(id));
    } catch {
      toast.error("Não foi possível copiar. Abra a área como aluno e copie o endereço do navegador.");
      return;
    }
    setCopiedId(id);
    toast.success("Link da área copiado.");
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1800);
  };

  const handlersFor = (course: ContentCourse): CourseMenuHandlers => ({
    onOpenBuilder: () => navigate(`/vendas/conteudo/${course.id}/builder`),
    onOpenEdit: () => openEdit(course),
    onOpenAnalytics: () => navigate(`/vendas/conteudo/${course.id}/analytics`, { state: { from: "list" } }),
    onTogglePublish: () => setPublishTarget(course.id),
    onCopyLink: () => void copyLink(course.id),
    // o dono abre a própria área em modo prévia, mesmo em rascunho
    onOpenPreview: () => window.open(studentPreviewPath(course.id), "_blank", "noopener,noreferrer"),
    onDelete: () => setDeleteTarget(course.id),
  });

  const hasFilter = search.trim() !== "" || filter !== "all";
  const deleteCourse = courses.find((c) => c.id === deleteTarget);
  const deleteStats = deleteTarget ? courseStats[deleteTarget] ?? NO_STATS : NO_STATS;
  const deleteStudents = deleteTarget && studentCounts ? studentCounts[deleteTarget] || 0 : null;
  const publishCourse = courses.find((c) => c.id === publishTarget) ?? null;
  const publishReadiness = publishCourse
    ? courseReadiness({ lessons: courseStats[publishCourse.id]?.lessons ?? 0, productId: publishCourse.product_id, productName: publishCourse.product_id ? productNames.get(publishCourse.product_id) : null, published: publishCourse.is_published, held: !!publishCourse.admin_hold_at })
    : null;

  const filterOptions = [
    { value: "all" as const, label: "Todas", count: counts.all || undefined },
    { value: "published" as const, label: "Publicadas", count: counts.published || undefined },
    { value: "draft" as const, label: "Rascunhos", count: counts.draft || undefined },
    ...(counts.held > 0 || filter === "held" ? [{ value: "held" as const, label: "Tiradas do ar", count: counts.held || undefined }] : []),
  ];

  const cardProps = (course: ContentCourse) => ({
    course,
    stats: courseStats[course.id] ?? NO_STATS,
    students: studentCounts ? studentCounts[course.id] || 0 : null,
    revenue: course.product_id ? revenueByProduct[course.product_id] || 0 : 0,
    productName: course.product_id ? productNames.get(course.product_id) : undefined,
    copied: copiedId === course.id,
    ...handlersFor(course),
  });

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Área de membros | Vemprapay" description="Crie e gerencie as áreas de membros dos seus produtos." path="/vendas/conteudo" noindex />

      <SectionTabs section="products" />
      <PageHead
        title="Área de membros"
        subtitle="Cursos, módulos e aulas que seus alunos acessam depois da compra."
        actions={
          <button type="button" onClick={openNew} className="vp-cta">
            <Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />
            Nova área
          </button>
        }
      />

      {courses.length > 0 && (
        <StatBand
          label="Resumo das áreas de membros"
          cells={[
            { label: "Áreas", value: nf.format(courses.length), sub: `${counts.published} ${counts.published === 1 ? "publicada" : "publicadas"}` },
            { label: "Aulas", value: nf.format(totals.lessons), sub: `em ${plural(totals.modules, "módulo", "módulos")}` },
            { label: "Alunos com acesso", value: totals.students === null ? "—" : nf.format(totals.students), sub: totals.students === null ? (studentsQuery.isLoading ? "Carregando" : "Contagem indisponível agora") : "Acessos ativos" },
            { label: "Receita dos produtos vinculados", value: <Money value={totals.revenue} centsClassName="opacity-65" />, featured: true },
          ]}
        />
      )}

      {(courses.length > 0 || isLoading) && (
        <div className="vp-sheet flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-4">
          <FilterPills<ContentFilterId> label="Filtrar áreas por situação" value={filter} options={filterOptions} onChange={setFilter} />
          <div className="flex items-center gap-3 lg:ml-auto">
            <SearchField label="Buscar áreas" value={search} onChange={setSearch} placeholder="Buscar área ou produto" className="min-w-0 flex-1 lg:w-[300px] lg:flex-none" />
            {viewMode === "grid" && <CardZoomControl zoom={zoom} what="áreas de membros" />}
            <div role="group" aria-label="Forma de exibição" className="flex shrink-0 items-center gap-1 rounded-full bg-muted p-1">
              {([
                { mode: "grid" as const, label: "Cartões", Icon: LayoutGrid },
                { mode: "list" as const, label: "Lista", Icon: List },
              ]).map(({ mode, label, Icon }) => (
                <button
                  key={mode} type="button" aria-pressed={viewMode === mode} aria-label={label} title={label} onClick={() => setViewMode(mode)}
                  className={cn("grid h-9 w-9 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", viewMode === mode ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {isLoading ? (
        <div {...zoom.grid} aria-busy="true" aria-label="Carregando áreas de membros">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="vp-sheet overflow-hidden">
              <div className="vp-skel aspect-[16/10] w-full" />
              <div className="space-y-3 p-5">
                <div className="vp-skel h-5 w-3/4 rounded-full" />
                <div className="vp-skel h-4 w-1/2 rounded-full" />
                <div className="vp-skel h-10 w-full rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="vp-sheet">
          <EmptyPanel
            icon={<GraduationCap className="h-7 w-7" />}
            title="Não foi possível carregar suas áreas"
            text="Confira sua conexão e tente de novo. Nada foi alterado."
            action={<button type="button" onClick={() => refetch()} className="vp-cta"><RefreshCw className="h-[18px] w-[18px]" strokeWidth={2.2} />Tentar de novo</button>}
          />
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className="vp-sheet">
          {hasFilter ? (
            <EmptyPanel
              icon={<GraduationCap className="h-7 w-7" />}
              title="Nenhuma área encontrada"
              text="Nada bate com essa busca ou filtro. Limpe os filtros para ver todas as áreas."
              action={<button type="button" className="vp-ghost" onClick={() => { setSearch(""); setFilter("all"); }}>Limpar filtros</button>}
            />
          ) : (
            <EmptyPanel
              icon={<GraduationCap className="h-7 w-7" />}
              title="Você ainda não tem uma área de membros"
              text="Crie a área, monte os módulos e as aulas e vincule a um produto. Quem comprar o produto entra nas aulas."
              action={<button type="button" className="vp-cta" onClick={openNew}><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Criar primeira área</button>}
            />
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div {...zoom.grid}>
          {filteredCourses.map((course) => <ContentCourseCard key={course.id} {...cardProps(course)} />)}
        </div>
      ) : (
        <div className="vp-sheet overflow-hidden">
          <div aria-hidden className={cn("hidden border-b border-border bg-muted/40 px-6 py-3 text-[13px] font-medium text-muted-foreground lg:grid", COURSE_ROW_GRID)}>
            <span>Área</span>
            <span className="text-right">Aulas</span>
            <span className="text-right">Alunos</span>
            <span className="text-right">Receita</span>
            <span />
          </div>
          <ul className="divide-y divide-border" aria-label="Áreas de membros">
            {filteredCourses.map((course) => <ContentCourseRow key={course.id} {...cardProps(course)} />)}
          </ul>
        </div>
      )}

      <CourseDetailsDialog open={detailsOpen} onOpenChange={setDetailsOpen} course={detailsCourse} products={products} focusProduct={focusProduct} onSaved={reload} />

      <PublishDialog
        open={!!publishTarget}
        onOpenChange={(open) => { if (!open) setPublishTarget(null); }}
        course={publishCourse}
        readiness={publishReadiness}
        onConfirm={confirmPublish}
        stepActions={publishCourse ? {
          content: { label: "Abrir o construtor", onClick: () => { setPublishTarget(null); navigate(`/vendas/conteudo/${publishCourse.id}/builder`); } },
          product: { label: "Vincular produto", onClick: () => { setPublishTarget(null); openEdit(publishCourse, true); } },
        } : undefined}
      />

      <ConfirmDialog
        open={!!deleteTarget} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }} busy={deleting} busyLabel="Excluindo…"
        title="Excluir esta área de membros?" confirmLabel="Excluir área" cancelLabel="Manter área"
        description={
          <div className="space-y-2">
            <span className="block break-words font-semibold text-foreground">{deleteCourse?.title}</span>
            <p>Somem {plural(deleteStats.modules, "módulo", "módulos")}, {plural(deleteStats.lessons, "aula", "aulas")}, os vídeos enviados, os materiais, os questionários e o acesso dos alunos. Não dá para desfazer.</p>
            {deleteStudents !== null && deleteStudents > 0 && (
              <p className="font-semibold text-foreground">{deleteStudents} {deleteStudents === 1 ? "aluno perde" : "alunos perdem"} o acesso agora.</p>
            )}
            <p>O produto vinculado e o histórico de vendas continuam como estão.</p>
          </div>
        }
        onConfirm={confirmDelete}
      />
    </div>
  );
}
