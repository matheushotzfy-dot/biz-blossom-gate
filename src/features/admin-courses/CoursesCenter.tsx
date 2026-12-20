import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { GraduationCap } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs, count,
  type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { LIST_REFRESH_MS, useClampPage } from "@/features/admin-products/catalog";
import { friendlyError } from "@/lib/friendlyError";
import { CourseSheet } from "./CourseSheet";
import { CourseStateCell, courseColumns, courseRowLabel } from "./CoursesList";
import { PAGE_SIZE, STATUS_PILLS, courseAttention, parseCoursesPage, type CourseItem, type StatusFilter } from "./coursesModel";

async function fetchCourses(status: StatusFilter, search: string, page: number, size: number) {
  const { data, error } = await supabase.rpc("get_admin_courses_page" as never, { _status: status, _search: search || null, _page: page, _page_size: size } as never);
  if (error) throw error;
  return parseCoursesPage(data);
}

/** Cursos da área de membros de todos os sellers: o que está no ar, o que pede atenção e a ação de tirar do ar. Só administrador (a casca só monta para admin). */
export default function CoursesCenter(_props: { isAdmin?: boolean }) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<CourseItem | null>(null);

  const q = useQuery({
    queryKey: ["admin-courses", "list", status, debounced, page],
    queryFn: () => fetchCourses(status, debounced, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_REFRESH_MS,
  });
  /* números do topo e selo: todos os cursos, sem a busca */
  const overview = useQuery({ queryKey: ["admin-courses", "overview"], queryFn: () => fetchCourses("all", "", 1, 1), refetchInterval: LIST_REFRESH_MS });
  useClampPage(page, setPage, q.data, PAGE_SIZE);

  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  const g = overview.data?.summary;
  const filtersActive = status !== "all" || !!search.trim();
  const clear = () => { setStatus("all"); setSearch(""); setPage(1); };
  const go = (v: StatusFilter) => { setStatus(v); setPage(1); };
  const dash = overview.isError ? "Indisponível" : "Carregando";

  const badge: BadgeSpec | null = overview.isError ? { tone: "bad", label: "Não foi possível carregar" }
    : !g ? null
      : g.published_empty > 0 ? { tone: "warn", label: `${count(g.published_empty)} no ar sem aula` }
        : null;

  const tabs: ViewTab<StatusFilter>[] = STATUS_PILLS.map((p) => ({ value: p.value, label: p.label, count: s ? s[p.value] : null }));

  return (
    <AdminPage title="Cursos" description="As áreas de membros dos sellers: o que está no ar e o que a equipe tirou." badge={badge}>
      <StatRow cols={4} label="Números dos cursos">
        <Stat label="No ar" value={g ? count(g.published) : "—"} hint={g ? `de ${count(g.all)} cursos` : dash} onClick={() => go("published")} actionLabel="Ver os cursos no ar" />
        <Stat label="Rascunhos" value={g ? count(g.draft) : "—"} hint={g ? "O seller ainda não publicou" : dash} onClick={() => go("draft")} actionLabel="Ver os rascunhos" />
        <Stat label="Tirados do ar" value={g ? count(g.held) : "—"} tone={g && g.held > 0 ? "bad" : "neutral"} hint={g ? "Pela equipe" : dash} onClick={() => go("held")} actionLabel="Ver os cursos tirados do ar" />
        <Stat label="No ar sem aula" value={g ? count(g.published_empty) : "—"} tone={g && g.published_empty > 0 ? "warn" : "neutral"}
          hint={g ? (g.published_product_off > 0 ? `${count(g.published_product_off)} com produto fora do ar` : "O aluno não tem o que assistir") : dash} />
      </StatRow>

      <ViewTabs<StatusFilter> label="Situação dos cursos" value={status} onChange={go} tabs={tabs} panelId="course-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(total)} {total === 1 ? "curso" : "cursos"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar curso" placeholder="Curso, categoria, produto, seller ou e-mail" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      </Toolbar>

      <div id="course-lista" role="tabpanel" aria-label="Lista de cursos">
        <DataTable<CourseItem>
          caption="Cursos"
          columns={courseColumns}
          rows={items}
          rowKey={(c) => c.id}
          onRowClick={setOpen}
          rowLabel={courseRowLabel}
          rowTone={(c) => (c.hold_at ? "bad" : courseAttention(c) ? "warn" : undefined)}
          cardMeta={(c) => <CourseStateCell c={c} />}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar os cursos.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={<EmptyState icon={GraduationCap} title={filtersActive ? "Nenhum curso aqui" : "Nenhum curso criado ainda"}
            text={filtersActive ? "Nenhum curso bate com esses filtros." : "Quando um seller criar uma área de membros, ela aparece aqui."}
            action={filtersActive ? { label: "Limpar filtros", onClick: clear } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="cursos" />}
        />
      </div>

      <CourseSheet id={open?.id ?? null} seed={open} onClose={() => setOpen(null)} />
    </AdminPage>
  );
}
