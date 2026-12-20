/**
 * Início do aluno: continuar de onde parou, meus cursos (com busca), certificados e "Atualizar acesso".
 * Leituras: acesso ativo + cursos do próprio usuário (prévia), cursos publicados com a estrutura, todo o progresso
 * (em páginas) e, quando o banco tem a liberação programada, as aulas ainda trancadas de cada curso.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useOutletContext } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, GraduationCap, Play, RefreshCw, Search } from "lucide-react";
import { Seo } from "@/components/Seo";
import { supabase } from "@/integrations/supabase/client";
import { formatClock, formatLongDate, mergeLocked, pickContinueIndex, summarizeCourse, type CourseSummary, type ModuleLite } from "@/components/member/courseModel";
import { claimPendingDeliveries, readAllProgress, readReleaseSchedule } from "@/components/member/memberApi";
import { Cover, Note, Spinner, Track } from "@/components/member/ui";
import { useMemberCertificates } from "@/components/member/useMemberCertificates";
import type { MemberOutletContext } from "@/pages/membros/MemberLayout";

type HomeCourse = { id: string; title: string; thumbnail_url: string | null; summary: CourseSummary };
type Home = { courses: HomeCourse[]; offline: number };

type CourseRow = {
  id: string; title: string; thumbnail_url: string | null; user_id: string;
  modules: { id: string; title: string; sort_order: number | null; lessons: { id: string; title: string; sort_order: number | null }[] | null }[] | null;
};

async function fetchHome(userId: string): Promise<Home> {
  const [{ data: access, error: aErr }, { data: owned, error: oErr }] = await Promise.all([
    supabase.from("user_access").select("course_id").eq("user_id", userId).eq("status", "active"),
    supabase.from("courses").select("id").eq("user_id", userId),
  ]);
  if (aErr) throw aErr;
  if (oErr) throw oErr;
  const studentIds = new Set((access ?? []).map((a) => a.course_id as string));
  const ids = [...new Set([...studentIds, ...(owned ?? []).map((o) => o.id as string)])];
  if (ids.length === 0) return { courses: [], offline: 0 };

  const [{ data: rows, error: cErr }, progress] = await Promise.all([
    supabase
      .from("courses")
      .select("id, title, thumbnail_url, user_id, modules ( id, title, sort_order, lessons ( id, title, sort_order ) )")
      .in("id", ids)
      .eq("is_published", true)
      .order("sort_order"),
    readAllProgress(userId),
  ]);
  if (cErr) throw cErr;
  const list = (rows ?? []) as unknown as CourseRow[];

  // Aulas trancadas pela liberação programada contam no total (o curso só termina com elas).
  const locks: Record<string, Awaited<ReturnType<typeof readReleaseSchedule>>["locked"]> = {};
  for (const c of list) {
    if (!studentIds.has(c.id) || c.user_id === userId) continue;
    const s = await readReleaseSchedule(c.id).catch(() => ({ supported: true, locked: [] }));
    if (!s.supported) break;
    locks[c.id] = s.locked;
  }

  const courses = list.map((c) => {
    const modules: ModuleLite[] = (c.modules ?? []).map((m) => ({
      id: m.id, title: m.title, sort_order: m.sort_order,
      lessons: (m.lessons ?? []).map((l) => ({ id: l.id, module_id: m.id, title: l.title, sort_order: l.sort_order })),
    }));
    return { id: c.id, title: c.title, thumbnail_url: c.thumbnail_url, summary: summarizeCourse(mergeLocked(modules, locks[c.id] ?? []), progress) };
  });
  const shown = new Set(list.map((c) => c.id));
  const offline = [...studentIds].filter((id) => !shown.has(id)).length;
  return { courses, offline };
}

const courseLink = (c: HomeCourse) => `/membros-area/curso/${c.id}${c.summary.next && c.summary.status !== "completed" ? `?aula=${c.summary.next.id}` : ""}`;
const lessonsText = (s: CourseSummary) =>
  s.status === "completed" ? "Curso concluído" : s.status === "empty" ? "Sem aulas ainda" : `${s.done} de ${s.total} ${s.total === 1 ? "aula" : "aulas"}`;
const ctaText = (s: CourseSummary) => (s.status === "completed" ? "Rever" : s.status === "in_progress" ? "Continuar" : s.status === "empty" ? "Abrir" : "Começar");

type ClaimMsg = { tone?: "danger" | "ok"; text: string } | null;

export default function MemberHome() {
  const { user } = useOutletContext<MemberOutletContext>();
  const location = useLocation();
  const qc = useQueryClient();
  const home = useQuery({ queryKey: ["member-home", user.id], queryFn: () => fetchHome(user.id), staleTime: 15_000, retry: 1 });
  const certs = useMemberCertificates(user.id);
  const [q, setQ] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimMsg, setClaimMsg] = useState<ClaimMsg>(null);
  const autoClaimed = useRef(false);

  const claim = async (manual: boolean) => {
    if (manual) { setClaiming(true); setClaimMsg(null); }
    const r = await claimPendingDeliveries();
    if (manual) setClaiming(false);
    if (r.ok && r.granted > 0) {
      setClaimMsg({ tone: "ok", text: r.granted === 1 ? "Um curso foi liberado para você." : `${r.granted} cursos foram liberados para você.` });
      await qc.invalidateQueries({ queryKey: ["member-home", user.id] });
      return;
    }
    if (!manual) return;
    if (!r.ok) setClaimMsg({ tone: "danger", text: r.network ? "Sem conexão. Confira a internet e tente de novo." : "Não deu para conferir agora. Tente de novo em instantes." });
    else setClaimMsg({ text: "Nenhuma compra nova com o e-mail desta conta. Se você comprou com outro e-mail, entre com ele." });
    void home.refetch();
  };

  // Quem acabou de criar a conta depois de pagar: tenta liberar sozinho uma vez, em silêncio.
  const empty = home.isSuccess && home.data.courses.length === 0;
  useEffect(() => {
    if (empty && !autoClaimed.current) { autoClaimed.current = true; void claim(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty]);

  // "Certificados" no menu leva até a seção.
  useEffect(() => {
    if (location.hash !== "#certificados" || !certs.isSuccess || !home.isSuccess) return;
    requestAnimationFrame(() => document.getElementById("certificados")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, [location.hash, location.key, certs.isSuccess, home.isSuccess]);

  const courses = useMemo(() => home.data?.courses ?? [], [home.data]);
  const featuredIdx = useMemo(() => pickContinueIndex(courses), [courses]);
  const featured = featuredIdx >= 0 ? courses[featuredIdx] : null;
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? courses.filter((c) => c.title.toLowerCase().includes(t)) : courses;
  }, [courses, q]);

  if (home.isPending) {
    return (
      <div aria-busy="true" aria-label="Carregando seus cursos" className="alu-stack">
        <span data-skeleton className="alu-skel" style={{ height: 300, borderRadius: 24 }} />
        <div className="alu-grid">{[0, 1, 2].map((i) => <span key={i} data-skeleton className="alu-skel" style={{ height: 280 }} />)}</div>
      </div>
    );
  }

  if (home.isError) {
    return (
      <div className="alu-empty" role="alert">
        <h1 className="alu-h2">Seus cursos não carregaram</h1>
        <p>Confira a internet e tente de novo.</p>
        <div style={{ marginTop: 20 }}><button type="button" className="alu-btn" data-tone="green" onClick={() => void home.refetch()}>Tentar de novo</button></div>
      </div>
    );
  }

  const certList = certs.data ?? [];
  const offline = home.data.offline;

  return (
    <div className="alu-stack">
      <Seo title="Meus cursos | Área de membros" description="Seus cursos, progresso e certificados." path="/membros-area" noindex />
      <h1 className="sr-only">Meus cursos</h1>

      {courses.length === 0 ? (
        <section className="alu-empty" aria-labelledby="alu-empty-t">
          <span className="alu-empty-mark" aria-hidden><GraduationCap /></span>
          <h2 id="alu-empty-t" className="alu-h2">Nenhum curso por aqui ainda</h2>
          <p>Se você acabou de comprar, o curso aparece assim que o pagamento é confirmado. Use o mesmo e-mail da compra.</p>
          {user.email && <span className="alu-acct">Conta atual: <b>{user.email}</b></span>}
          {offline > 0 && <p>{offline === 1 ? "Um curso seu está fora do ar agora" : `${offline} cursos seus estão fora do ar agora`}: {offline === 1 ? "ele volta" : "eles voltam"} quando o produtor publicar de novo.</p>}
          <div style={{ marginTop: 22 }}>
            <button type="button" className="alu-btn" data-tone="green" onClick={() => void claim(true)} disabled={claiming}>
              {claiming ? <Spinner /> : <RefreshCw aria-hidden />}Atualizar acesso
            </button>
          </div>
          {claimMsg && <div style={{ marginTop: 16, textAlign: "left" }}><Note tone={claimMsg.tone}>{claimMsg.text}</Note></div>}
        </section>
      ) : (
        <>
          {featured && featured.summary.next && (
            <section aria-labelledby="alu-continue">
              <h2 id="alu-continue" className="sr-only">Continuar</h2>
              <Link to={courseLink(featured)} className="alu-resume">
                <div className="alu-resume-cover"><Cover src={featured.thumbnail_url} title={featured.title} /></div>
                <div className="alu-resume-body">
                  <p className="alu-resume-kicker">{featured.summary.status === "in_progress" ? "Continue de onde parou" : "Comece por aqui"}</p>
                  <h3 className="alu-resume-title">{featured.title}</h3>
                  <div className="alu-resume-next">
                    <span className="alu-play" aria-hidden><Play /></span>
                    <b>{featured.summary.next.title}</b>
                    <small>{featured.summary.next.resumeSeconds ? `Parou em ${formatClock(featured.summary.next.resumeSeconds)}` : featured.summary.next.moduleTitle}</small>
                  </div>
                  <div className="alu-resume-foot">
                    <Track segments={featured.summary.segments} label={`Progresso em ${featured.title}`} size="lg" />
                    <p>{lessonsText(featured.summary)}, {featured.summary.pct}%{featured.summary.locked > 0 ? `. ${featured.summary.locked === 1 ? "1 aula abre" : `${featured.summary.locked} aulas abrem`} mais tarde` : ""}</p>
                  </div>
                </div>
              </Link>
            </section>
          )}

          <section aria-labelledby="alu-mine">
            <div className="alu-head-row">
              <h2 id="alu-mine" className="alu-h2">Meus cursos</h2>
              {courses.length > 3 && (
                <div className="alu-search">
                  <Search aria-hidden />
                  <input type="search" className="alu-field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar curso" aria-label="Buscar curso" />
                </div>
              )}
            </div>
            {offline > 0 && <div style={{ marginBottom: 16 }}><Note>{offline === 1 ? "Um curso seu está fora do ar agora. Ele volta" : `${offline} cursos seus estão fora do ar agora. Eles voltam`} a aparecer quando o produtor publicar de novo.</Note></div>}
            {filtered.length === 0 ? (
              <p className="alu-muted" style={{ padding: "28px 0", textAlign: "center" }}>Nenhum curso com “{q.trim()}”.</p>
            ) : (
              <ul className="alu-grid">
                {filtered.map((c) => (
                  <li key={c.id}>
                    <Link to={courseLink(c)} className="alu-card">
                      <div className="alu-card-cover">
                        <Cover src={c.thumbnail_url} title={c.title} />
                        {c.summary.status === "completed" && <span className="alu-tag">Concluído</span>}
                      </div>
                      <div className="alu-card-body">
                        <h3 className="alu-card-title">{c.title}</h3>
                        <div className="alu-card-foot">
                          <Track segments={c.summary.segments} label={`Progresso em ${c.title}`} />
                          <div className="alu-card-meta">
                            <span data-done={c.summary.status === "completed" ? "" : undefined}>{lessonsText(c.summary)}</span>
                            <b>{ctaText(c.summary)}</b>
                          </div>
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="alu-refresh">
              <span>Comprou outro curso e ele não apareceu?</span>
              <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => void claim(true)} disabled={claiming}>
                {claiming ? <Spinner /> : <RefreshCw aria-hidden />}Atualizar acesso
              </button>
              {claimMsg && <div className="alu-refresh-msg"><Note tone={claimMsg.tone}>{claimMsg.text}</Note></div>}
            </div>
          </section>
        </>
      )}

      {certs.isError ? (
        <Note tone="danger" action={<button type="button" className="alu-btn" data-size="sm" onClick={() => void certs.refetch()}>Tentar de novo</button>}>Seus certificados não carregaram.</Note>
      ) : certList.length > 0 && (
        <section id="certificados" aria-labelledby="alu-certs" style={{ scrollMarginTop: 88 }}>
          <div className="alu-head-row"><h2 id="alu-certs" className="alu-h2">Certificados</h2></div>
          <ul className="alu-certs">
            {certList.map((c) => (
              <li key={c.id}>
                <Link to={`/certificado/${c.code}`} className="alu-cert">
                  <span className="alu-cert-seal" aria-hidden><Award /></span>
                  <span className="alu-cert-text">
                    <b>{c.course_title}</b>
                    <small>Emitido em {formatLongDate(c.issued_at)}</small>
                  </span>
                  <span className="alu-cert-go">Ver</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
