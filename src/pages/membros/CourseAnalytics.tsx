/**
 * Estatísticas da área de membros (vendedor). Fica fora do DashboardLayout, por isso aplica a identidade do
 * vendedor por conta própria. Lê tudo do servidor (`get_course_insights`): o seller não tem política para ler
 * `user_access` nem `user_progress` dos alunos. Sem a função nova, cai para `get_course_analytics` (só o resumo).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@/components/course/membros.css";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, Loader2, Pencil, Users } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { StatBand } from "@/components/seller-ui/StatBand";
import { Notice, StepEmpty, StudioPanel } from "@/components/seller-ui/studio";
import { biggestDrop, isMissingFunction, type LessonStat } from "@/components/course/builder/builderModel";
import { fetchStudentCounts } from "@/components/course/courseApi";

interface Summary { total_lessons: number; enrolled: number | null; started: number; active_7d: number; certificates: number; comments: number; quiz_attempts: number | null; quiz_avg: number | null }
interface TopRow { rank: number; completed: number; last_activity: string }
interface Insights { summary: Summary; lessons: LessonStat[] | null; top: TopRow[] | null }
type ScreenState = "loading" | "ready" | "denied" | "error";

const nf = new Intl.NumberFormat("pt-BR");
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
const num = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);

async function loadInsights(courseId: string): Promise<{ data: Insights | null; denied: boolean; failed: boolean }> {
  const res = (await supabase.rpc("get_course_insights" as never, { _course_id: courseId } as never)) as unknown as { data: unknown; error: { message?: string; code?: string } | null };
  if (!res.error && res.data) {
    const d = res.data as { summary: Record<string, unknown>; lessons: LessonStat[]; top: TopRow[] };
    const s = d.summary ?? {};
    return {
      data: {
        summary: { total_lessons: num(s.total_lessons), enrolled: num(s.enrolled), started: num(s.started), active_7d: num(s.active_7d), certificates: num(s.certificates), comments: num(s.comments), quiz_attempts: num(s.quiz_attempts), quiz_avg: s.quiz_avg === null || s.quiz_avg === undefined ? null : Number(s.quiz_avg) },
        lessons: (d.lessons ?? []).map((l) => ({ ...l, completed: num(l.completed) })),
        top: (d.top ?? []).map((t) => ({ ...t, completed: num(t.completed) })),
      },
      denied: false, failed: false,
    };
  }
  if (res.error && /access denied/i.test(res.error.message ?? "")) return { data: null, denied: true, failed: false };
  if (res.error && !isMissingFunction(res.error)) return { data: null, denied: false, failed: true };
  // Banco sem a função nova: o resumo antigo, sem detalhe por aula.
  const [old, counts] = await Promise.all([supabase.rpc("get_course_analytics", { _course_id: courseId }), fetchStudentCounts()]);
  if (old.error) return { data: null, denied: /access denied/i.test(old.error.message ?? ""), failed: !/access denied/i.test(old.error.message ?? "") };
  const a = (old.data ?? {}) as Record<string, unknown>;
  return {
    data: {
      summary: { total_lessons: num(a.total_lessons), enrolled: counts ? counts[courseId] ?? 0 : null, started: num(a.total_students), active_7d: num(a.active_7d), certificates: num(a.completions), comments: num(a.total_comments), quiz_attempts: null, quiz_avg: num(a.avg_quiz_score) > 0 ? num(a.avg_quiz_score) : null },
      lessons: null,
      top: null,
    },
    denied: false, failed: false,
  };
}

export default function CourseAnalytics() {
  useSellerSkin();
  const { courseId } = useParams<{ courseId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const fromList = (location.state as { from?: string } | null)?.from === "list";

  const [state, setState] = useState<ScreenState>("loading");
  const [title, setTitle] = useState<string | null>(null);
  const [data, setData] = useState<Insights | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!courseId) return;
    const id = ++request.current;
    setState("loading");
    const [courseRes, result] = await Promise.all([
      supabase.from("courses").select("title").eq("id", courseId).maybeSingle(),
      loadInsights(courseId).catch(() => ({ data: null, denied: false, failed: true })),
    ]);
    if (id !== request.current) return;
    if (result.denied) { setState("denied"); return; }
    if (result.failed || !result.data) { setState("error"); return; }
    setTitle((courseRes.data as { title?: string } | null)?.title ?? null);
    setData(result.data);
    setState("ready");
  }, [courseId]);

  useEffect(() => { void load(); }, [load]);

  const lessons = useMemo(() => data?.lessons ?? null, [data]);
  const drop = useMemo(() => (lessons ? biggestDrop(lessons) : null), [lessons]);

  const back = () => navigate(fromList ? "/vendas/conteudo" : `/vendas/conteudo/${courseId}/builder`);

  if (state === "loading") {
    return (
      <div className="vp-seller-shell vp-stage min-h-[100dvh]" aria-busy="true">
        <div className="flex h-[72px] items-center gap-3 border-b border-border bg-background px-4 sm:px-6">
          <span className="vp-skel h-11 w-11 rounded-full" />
          <span className="vp-skel h-6 w-56 rounded-full" />
        </div>
        <div className="mx-auto max-w-[1180px] space-y-6 px-4 py-8 sm:px-6">
          <span className="vp-skel block h-28 w-full rounded-[22px]" />
          <span className="vp-skel block h-64 w-full rounded-[22px]" />
        </div>
        <span className="sr-only" role="status"><Loader2 className="h-4 w-4 animate-spin" />Carregando estatísticas</span>
      </div>
    );
  }

  if (state !== "ready" || !data) {
    const denied = state === "denied";
    return (
      <div className="vp-seller-shell vp-stage grid min-h-[100dvh] place-items-center px-4">
        <div className="w-full max-w-[460px]">
          <StepEmpty
            icon={<AlertCircle className="h-7 w-7" />}
            title={denied ? "Você não tem acesso a esta área" : "Não foi possível carregar as estatísticas"}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {!denied && <button type="button" onClick={() => void load()} className="vp-cta h-11 px-6">Tentar de novo</button>}
                <button type="button" onClick={() => navigate("/vendas/conteudo")} className="vp-ghost h-11 px-6"><ArrowLeft className="h-4 w-4" />Voltar para a lista</button>
              </div>
            }
          >
            {denied ? "Só quem criou a área pode ver estes números." : "Confira a conexão e tente de novo."}
          </StepEmpty>
        </div>
      </div>
    );
  }

  const s = data.summary;
  const started = s.started;
  const hasActivity = started > 0;
  const groups: Array<{ id: string; title: string; items: LessonStat[] }> = [];
  (lessons ?? []).forEach((l) => {
    const g = groups[groups.length - 1];
    if (g && g.id === l.module_id) g.items.push(l);
    else groups.push({ id: l.module_id, title: l.module_title, items: [l] });
  });

  return (
    <div className="vp-seller-shell vp-stage min-h-[100dvh]">
      <header className="sticky top-0 z-30 border-b border-border bg-background">
        <div className="mx-auto flex h-[72px] max-w-[1180px] items-center gap-3 px-4 sm:px-6">
          <button type="button" onClick={back} aria-label={fromList ? "Voltar para as áreas de membros" : "Voltar para o construtor"} className="vp-orb shrink-0"><ArrowLeft className="h-[18px] w-[18px]" /></button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-heading text-[19px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">{title ?? "Área de membros"}</h1>
            <p className="truncate text-[13px] text-muted-foreground">Estatísticas dos alunos</p>
          </div>
          <div className="hidden shrink-0 sm:block"><button type="button" onClick={() => navigate(`/vendas/conteudo/${courseId}/builder`)} className="vp-ghost"><Pencil className="h-4 w-4" />Editar conteúdo</button></div>
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] space-y-6 px-4 py-8 !pb-16 sm:px-6">
        {!hasActivity && (
          <Notice tone="info" title="Ainda não há atividade">
            {s.enrolled ? "Os números aparecem quando os alunos começarem a assistir às aulas." : "Os números aparecem quando alguém receber o acesso e começar a assistir às aulas."}
          </Notice>
        )}

        <StatBand
          label="Alunos"
          cells={[
            { label: "Alunos com acesso", value: s.enrolled === null ? "—" : nf.format(s.enrolled), sub: s.enrolled === null ? "Contagem indisponível agora" : "Acesso ativo agora", featured: true },
            { label: "Já começaram", value: nf.format(started), sub: s.enrolled ? `${pct(started, s.enrolled)}% de quem tem acesso` : "Assistiram ao menos uma aula", meter: s.enrolled ? Math.min(100, pct(started, s.enrolled)) : undefined },
            { label: "Ativos nos últimos 7 dias", value: nf.format(s.active_7d), sub: hasActivity ? `${pct(s.active_7d, started)}% de quem começou` : "Sem atividade ainda", meter: hasActivity ? pct(s.active_7d, started) : undefined },
            { label: "Concluíram a área", value: nf.format(s.certificates), sub: hasActivity ? `${pct(s.certificates, started)}% de quem começou, com certificado` : "Ninguém concluiu ainda", meter: hasActivity ? pct(s.certificates, started) : undefined },
          ]}
        />

        <StudioPanel
          title="Onde os alunos param"
          subtitle={lessons ? "Quantos alunos concluíram cada aula, na ordem da área. A barra mostra a parte de quem começou." : undefined}
        >
          {!lessons ? (
            <Notice tone="info">O detalhe por aula aparece quando a atualização do servidor da área de membros for aplicada. Os números acima já valem.</Notice>
          ) : lessons.length === 0 ? (
            <p className="text-[14px] text-muted-foreground">A área ainda não tem aulas.</p>
          ) : (
            <div className="space-y-5">
              {drop && hasActivity && (
                <p className="text-[14.5px] leading-relaxed text-foreground">
                  A maior queda é entre <b>{drop.from.title}</b>{drop.from.module_id !== drop.to.module_id ? ` (${drop.from.module_title})` : ""} e <b>{drop.to.title}</b>{drop.from.module_id !== drop.to.module_id ? ` (${drop.to.module_title})` : ""}: {drop.lost} {drop.lost === 1 ? "aluno concluiu" : "alunos concluíram"} uma e não a outra.
                </p>
              )}
              {groups.map((g) => (
                <div key={g.id}>
                  <p className="mb-2 text-[13px] font-semibold text-muted-foreground">{g.title}</p>
                  <ol className="ma-funnel">
                    {g.items.map((l) => {
                      const p = pct(l.completed, started);
                      return (
                        <li key={l.lesson_id} className="ma-funnel-row" title={`${l.title}: ${l.completed} de ${started} (${p}%)`} data-drop={drop && hasActivity && drop.to.lesson_id === l.lesson_id ? true : undefined}>
                          <span className="ma-funnel-name">{l.title}</span>
                          <span className="ma-funnel-bar" aria-hidden><i style={{ width: `${Math.min(100, p)}%` }} /></span>
                          <span className="ma-funnel-val"><b>{nf.format(l.completed)}</b> <span>{p}%</span></span>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ))}
            </div>
          )}
        </StudioPanel>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <StudioPanel title="Alunos mais avançados" subtitle="Os 10 que concluíram mais aulas, sem identificação.">
            {!data.top ? (
              <Notice tone="info">A lista aparece quando a atualização do servidor da área de membros for aplicada.</Notice>
            ) : data.top.length === 0 ? (
              <div className="vp-r16 flex items-center gap-3.5 border border-dashed border-border px-4 py-6">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><Users className="h-[18px] w-[18px]" /></span>
                <p className="text-[14px] leading-snug text-muted-foreground">Nenhuma aula concluída ainda. A lista aparece quando o primeiro aluno terminar uma aula.</p>
              </div>
            ) : (
              <ol className="divide-y divide-border">
                {data.top.map((t) => {
                  const p = Math.min(100, pct(t.completed, s.total_lessons));
                  return (
                    <li key={t.rank} className="flex items-center gap-3.5 py-3 first:pt-0 last:pb-0">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-[13px] font-bold tabular-nums text-accent-foreground">{t.rank}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="truncate text-[14.5px] font-semibold text-foreground">Aluno {t.rank}</p>
                          <p className="shrink-0 text-[13.5px] font-semibold tabular-nums text-foreground">{t.completed} <span className="font-normal text-muted-foreground">de {s.total_lessons} aulas</span></p>
                        </div>
                        <div role="progressbar" aria-label={`Aluno ${t.rank} concluiu ${p}% das aulas`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-primary" style={{ width: `${p}%` }} />
                        </div>
                        <p className="mt-1.5 text-[12.5px] text-muted-foreground">Última aula concluída em {fmtDate(t.last_activity)}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </StudioPanel>

          <StudioPanel title="Conteúdo e participação">
            <dl className="ma-facts">
              <div><dt>Aulas na área</dt><dd>{nf.format(s.total_lessons)}</dd></div>
              <div><dt>Comentários nas aulas</dt><dd>{nf.format(s.comments)}</dd></div>
              <div><dt>Média nos questionários</dt><dd>{s.quiz_avg === null ? "—" : `${nf.format(s.quiz_avg)}%`}</dd></div>
              {s.quiz_attempts !== null && <div><dt>Tentativas nos questionários</dt><dd>{nf.format(s.quiz_attempts)}</dd></div>}
            </dl>
          </StudioPanel>
        </div>
      </main>
    </div>
  );
}
