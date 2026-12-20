/**
 * Curso do aluno: vídeo, lista de aulas, progresso, materiais, questionário, comentários, anotações e certificado.
 * No celular o vídeo fica preso no topo e a barra de baixo tem "Aulas" e a ação principal (concluir, próxima).
 * Dados em useMemberCourse; regras de ordem, progresso e "de onde parou" em courseModel.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { Award, Check, ChevronLeft, ChevronRight, ListVideo, LockKeyhole, RefreshCw, WifiOff } from "lucide-react";
import { Seo } from "@/components/Seo";
import { Curriculum } from "@/components/member/Curriculum";
import { LessonPlayer, type PlayerHandle } from "@/components/member/LessonPlayer";
import { LessonMaterials, useLessonAttachments } from "@/components/member/LessonMaterials";
import { LessonComments } from "@/components/member/LessonComments";
import { LessonNotes } from "@/components/member/LessonNotes";
import { LessonQuiz, useLessonQuiz } from "@/components/member/LessonQuiz";
import { formatMinutes, formatRelease, lessonPosition, moduleSegments, neighbors, pickStartLessonId, totalMinutes } from "@/components/member/courseModel";
import { useCourseCertificate, useMemberCourse, type MemberCourseOk } from "@/components/member/useMemberCourse";
import { claimPendingDeliveries, isAuthError } from "@/components/member/memberApi";
import { AluSheet, Note, Spinner, Track } from "@/components/member/ui";
import type { MemberOutletContext } from "@/pages/membros/MemberLayout";
import { useQueryClient } from "@tanstack/react-query";

type Tab = "sobre" | "materiais" | "questionario" | "comentarios" | "anotacoes";

function StateScreen({ icon, title, children, actions }: { icon: React.ReactNode; title: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="alu alu-state">
      <div>
        <span className="alu-empty-mark" aria-hidden>{icon}</span>
        <h1 className="alu-h2" style={{ fontSize: 23 }}>{title}</h1>
        {children}
        {actions && <div className="alu-state-acts">{actions}</div>}
      </div>
    </div>
  );
}

function CourseSkeleton() {
  return (
    <div className="alu" aria-busy="true" aria-label="Carregando o curso">
      <div className="alu-course">
        <div>
          <div className="alu-stage"><div className="alu-player" /></div>
          <div className="alu-body" style={{ display: "grid", gap: 14 }}>
            <span data-skeleton className="alu-skel" style={{ height: 16, width: 180 }} />
            <span data-skeleton className="alu-skel" style={{ height: 34, width: "70%" }} />
            <span data-skeleton className="alu-skel" style={{ height: 120 }} />
          </div>
        </div>
        <aside className="alu-rail"><div className="alu-rail-head" style={{ display: "grid", gap: 12 }}>{[0, 1, 2].map((i) => <span key={i} data-skeleton className="alu-skel" style={{ height: 22 }} />)}</div></aside>
      </div>
    </div>
  );
}

/** Sem curso na tela: sem acesso (com "Atualizar acesso"), curso fora do ar ou acesso encerrado. */
function ClosedCourse({ state, email, onClaimed }: { state: "no-access" | "offline" | "ended"; email?: string; onClaimed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone?: "danger" | "ok"; text: string } | null>(null);
  const claim = async () => {
    setBusy(true);
    setMsg(null);
    const r = await claimPendingDeliveries();
    setBusy(false);
    if (!r.ok) { setMsg({ tone: "danger", text: r.network ? "Sem conexão. Confira a internet e tente de novo." : "Não deu para conferir agora. Tente de novo em instantes." }); return; }
    if (r.granted > 0) { setMsg({ tone: "ok", text: "Acesso liberado. Abrindo o curso." }); onClaimed(); return; }
    setMsg({ text: "Ainda não encontramos uma compra paga deste curso com o e-mail desta conta." });
  };
  const home = <Link to="/membros-area" className="alu-btn" data-size="sm">Meus cursos</Link>;
  if (state === "offline") {
    return (
      <StateScreen icon={<WifiOff />} title="Este curso está fora do ar" actions={home}>
        <p>O produtor tirou o curso do ar por enquanto. Seu acesso continua valendo e volta assim que ele publicar de novo.</p>
      </StateScreen>
    );
  }
  if (state === "ended") {
    return (
      <StateScreen icon={<LockKeyhole />} title="Seu acesso a este curso terminou" actions={home}>
        <p>O acesso foi encerrado (por reembolso, cancelamento ou fim do prazo). Se achar que é um engano, fale com quem vendeu o curso.</p>
      </StateScreen>
    );
  }
  return (
    <StateScreen
      icon={<LockKeyhole />}
      title="Você ainda não tem acesso a este curso"
      actions={<>
        <button type="button" className="alu-btn" data-tone="green" data-size="sm" onClick={() => void claim()} disabled={busy}>{busy ? <Spinner /> : <RefreshCw aria-hidden />}Atualizar acesso</button>
        {home}
      </>}
    >
      <p>O curso aparece aqui quando a compra é confirmada. Entre com o mesmo e-mail que você usou na compra{email ? `; esta conta é ${email}` : ""}.</p>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
    </StateScreen>
  );
}

export default function MemberCourse() {
  const { courseId } = useParams();
  const { user, name } = useOutletContext<MemberOutletContext>();
  return <CoursePlayer key={courseId} courseId={courseId} userId={user.id} email={user.email ?? undefined} name={name} fullName={(user.user_metadata?.full_name as string | undefined) ?? name} />;
}

function CoursePlayer({ courseId, userId, email, fullName }: { courseId: string | undefined; userId: string; email?: string; name: string; fullName: string }) {
  const course = useMemberCourse(courseId, userId);
  const qc = useQueryClient();
  const location = useLocation();

  if (course.isPending) return <CourseSkeleton />;
  if (course.isError) {
    const expired = isAuthError(course.error as { message?: string; code?: string });
    return (
      <StateScreen
        icon={<WifiOff />}
        title={expired ? "Sua sessão terminou" : "O curso não abriu"}
        actions={expired
          ? <Link to={`/membros-area/login?voltar=${encodeURIComponent(location.pathname + location.search)}&motivo=sessao`} className="alu-btn" data-tone="green" data-size="sm">Entrar de novo</Link>
          : <><button type="button" className="alu-btn" data-tone="green" data-size="sm" onClick={() => void course.refetch()}>Tentar de novo</button><Link to="/membros-area" className="alu-btn" data-size="sm">Meus cursos</Link></>}
      >
        <p>{expired ? "Por segurança, entre de novo. Você volta direto para esta aula." : "Confira a internet e tente de novo."}</p>
      </StateScreen>
    );
  }
  if (course.closed) return <ClosedCourse state={course.closed} email={email} onClaimed={() => void qc.invalidateQueries({ queryKey: ["member-course", courseId, userId] })} />;
  if (!course.data) return <CourseSkeleton />;
  return <CourseView data={course.data} course={course} userId={userId} fullName={fullName} />;
}

type CourseHook = ReturnType<typeof useMemberCourse>;

function CourseView({ data, course, userId, fullName }: { data: MemberCourseOk; course: CourseHook; userId: string; fullName: string }) {
  const [params, setParams] = useSearchParams();
  const { mode, lessons } = { mode: data.mode, lessons: course.lessons };
  const [activeId, setActiveId] = useState<string | null>(() => pickStartLessonId(lessons, data.done, params.get("aula") ?? params.get("lesson"), data.resumeId));
  const [tab, setTab] = useState<Tab>("sobre");
  const [listOpen, setListOpen] = useState(false);
  const [playerKind, setPlayerKind] = useState<"file" | "embed" | "link" | "none">("none");
  const player = useRef<PlayerHandle>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Curso que ganhou a primeira aula depois de aberto, ou aula pedida que sumiu: escolhe de novo.
  useEffect(() => {
    if (activeId && lessons.some((l) => l.id === activeId)) return;
    setActiveId(pickStartLessonId(lessons, data.done, null, data.resumeId));
  }, [activeId, lessons, data.done, data.resumeId]);

  const lesson = useMemo(() => lessons.find((l) => l.id === activeId) ?? null, [lessons, activeId]);
  const { prev, next } = useMemo(() => neighbors(lessons, activeId), [lessons, activeId]);
  const position = lessonPosition(lessons, activeId);
  const numbering = useMemo(() => Object.fromEntries(lessons.map((l, i) => [l.id, i + 1])), [lessons]);
  const moduleIdx = data.modules.findIndex((m) => m.id === lesson?.module_id);
  const locked = !!lesson?.locked;
  const writes = mode === "student";
  const canMark = mode !== "showcase" && !locked;
  const lessonDone = !!(lesson && data.done[lesson.id]);
  const finished = course.progress.total > 0 && course.progress.done === course.progress.total;
  const attachments = useLessonAttachments(activeId, mode !== "showcase" && !locked);
  const quiz = useLessonQuiz(activeId, userId, mode === "preview", mode !== "showcase" && !locked);
  const hasQuiz = !!quiz.data && quiz.data.questions.length > 0;
  const cert = useCourseCertificate(data.course.id, userId, finished && writes);
  const segments = useMemo(() => moduleSegments(data.modules, data.done), [data.modules, data.done]);

  const tabs = useMemo(() => {
    const list: { id: Tab; label: string; count?: number; green?: boolean }[] = [{ id: "sobre", label: "Sobre a aula" }];
    if (mode !== "showcase" && !locked) {
      list.push({ id: "materiais", label: "Materiais", count: attachments.data?.length || undefined });
      if (hasQuiz) list.push({ id: "questionario", label: "Questionário" });
      list.push({ id: "comentarios", label: "Dúvidas" });
      list.push({ id: "anotacoes", label: "Anotações" });
    }
    return list;
  }, [mode, locked, attachments.data?.length, hasQuiz]);
  const activeTab: Tab = tabs.some((t) => t.id === tab) ? tab : "sobre";

  const select = useCallback((id: string) => {
    setActiveId(id);
    setTab("sobre");
    setListOpen(false);
    course.clearProblem();
    setParams((p) => { const n = new URLSearchParams(p); n.delete("lesson"); n.set("aula", id); return n; }, { replace: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setParams]);

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === activeTab);
    let to = -1;
    if (e.key === "ArrowRight") to = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") to = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = tabs.length - 1;
    if (to < 0) return;
    e.preventDefault();
    setTab(tabs[to].id);
    tabRefs.current[tabs[to].id]?.focus();
  };

  const onEnded = useCallback(() => {
    if (lesson && canMark && !data.done[lesson.id]) course.toggle(lesson.id, true);
  }, [lesson, canMark, data.done, course]);

  const onPosition = useCallback((s: number) => { if (lesson && mode !== "showcase") course.savePosition(lesson.id, s); }, [lesson, mode, course]);

  const title = data.course.title;
  const totalMin = formatMinutes(totalMinutes(lessons));
  const summary = course.progress.total === 0 ? "Sem aulas ainda" : `${course.progress.done} de ${course.progress.total} ${course.progress.total === 1 ? "aula concluída" : "aulas concluídas"}${totalMin ? `, ${totalMin} de conteúdo` : ""}`;
  const pending = !!lesson && course.pendingId === lesson.id;
  const nextOpen = next && !next.locked ? next : null;

  // A ação principal: concluir; concluída, ir para a próxima; última, o certificado.
  const primary = (() => {
    if (!lesson) return null;
    if (locked) return { label: lesson.release_at ? `Libera ${formatRelease(lesson.release_at)}` : "Só para quem comprou", disabled: true, onClick: () => undefined };
    if (canMark && !lessonDone) return { label: "Concluir aula", icon: pending ? <Spinner /> : <Check aria-hidden strokeWidth={3} />, disabled: pending, onClick: () => course.toggle(lesson.id, true) };
    if (nextOpen) return { label: "Próxima aula", icon: <ChevronRight aria-hidden />, disabled: false, onClick: () => select(nextOpen.id), after: true };
    if (next?.locked) return { label: next.release_at ? `Próxima libera ${formatRelease(next.release_at)}` : "Só para quem comprou", disabled: true, onClick: () => undefined };
    return null;
  })();

  const previewNote = mode === "preview"
    ? (data.course.user_id === userId
      ? "Prévia do produtor. Você vê o curso como o aluno vê. Progresso, anotações e questionário não são gravados; comentários sim, porque é por eles que você responde."
      : "Prévia da equipe. Você vê o curso como o aluno vê. Nada do que fizer aqui é gravado, menos comentários.")
    : mode === "showcase"
      ? "Você está vendo as aulas grátis deste curso. As outras abrem para quem comprou."
      : null;

  const curriculum = (
    <Curriculum modules={data.modules} done={data.done} seconds={data.seconds} activeId={activeId} onSelect={select} numbering={numbering} />
  );

  return (
    <div className="alu">
      <Seo title={`${title} | Área de membros`} description="Aulas do seu curso." path={`/membros-area/curso/${data.course.id}`} noindex />
      <div className="alu-course">
        <main style={{ minWidth: 0 }}>
          <div className="alu-cbar">
            <Link to="/membros-area" className="alu-icon" aria-label="Voltar para meus cursos"><ChevronLeft aria-hidden /></Link>
            <p className="alu-cbar-title">{title}</p>
          </div>

          {lesson && (
            <div className="alu-stage">
              {locked ? (
                <div className="alu-player">
                  <div className="alu-player-msg" data-tone="lock">
                    <div>
                      <span className="alu-pm-mark" aria-hidden><LockKeyhole /></span>
                      <b>{lesson.release_at ? `Esta aula abre ${formatRelease(lesson.release_at)}` : "Aula para quem comprou o curso"}</b>
                      <p>{lesson.release_at ? "O produtor programou as aulas para abrirem aos poucos, contando da sua compra." : "As aulas grátis estão abertas. As outras abrem depois da compra."}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <LessonPlayer
                  key={lesson.id}
                  ref={player}
                  url={lesson.video_url}
                  title={lesson.title}
                  startAt={lessonDone ? 0 : data.seconds[lesson.id] ?? 0}
                  onPosition={onPosition}
                  onEnded={onEnded}
                  onKind={setPlayerKind}
                  next={next ? { title: next.title, locked: !!next.locked, onGo: () => select(next.id) } : null}
                />
              )}
            </div>
          )}

          <div className="alu-body">
            {previewNote && <div className="alu-preview-note"><Note>{previewNote}</Note></div>}

            {!lesson ? (
              <div className="alu-empty" style={{ marginTop: 24 }}>
                <h1 className="alu-h2">Este curso ainda não tem aulas</h1>
                <p>Assim que o produtor publicar as aulas, elas aparecem aqui.</p>
              </div>
            ) : (
              <>
                <p className="alu-kicker">
                  Aula {position.index} de {position.total}
                  {moduleIdx >= 0 ? `, ${data.modules[moduleIdx].title}` : ""}
                  {formatMinutes(lesson.duration_minutes) ? `, ${formatMinutes(lesson.duration_minutes)}` : ""}
                </p>
                <h1 className="alu-title">{lesson.title}</h1>

                <div className="alu-acts">
                  {primary && (
                    <button type="button" className="alu-btn" data-tone={primary.disabled ? undefined : "green"} onClick={primary.onClick} disabled={primary.disabled}>
                      {!primary.after && primary.icon}{primary.label}{primary.after && primary.icon}
                    </button>
                  )}
                  {canMark && lessonDone && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 14, color: "hsl(var(--muted-foreground))" }}>
                      <Check aria-hidden style={{ width: 17, height: 17, color: "hsl(var(--primary))" }} strokeWidth={3} /> Aula concluída
                      <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => course.toggle(lesson.id, false)} disabled={pending}>Desmarcar</button>
                    </span>
                  )}
                  <div className="alu-acts-nav">
                    <button type="button" className="alu-icon" aria-label={prev ? `Aula anterior: ${prev.title}` : "Não há aula anterior"} disabled={!prev} onClick={() => prev && select(prev.id)}><ChevronLeft aria-hidden /></button>
                    <button type="button" className="alu-icon" aria-label={next ? `Próxima aula: ${next.title}` : "Não há próxima aula"} disabled={!next} onClick={() => next && select(next.id)}><ChevronRight aria-hidden /></button>
                  </div>
                </div>

                {/* No celular a ação principal fica na barra de baixo; aqui só o estado da aula e o desmarcar. */}
                {canMark && lessonDone && (
                  <p className="alu-mobile-done">
                    <Check aria-hidden strokeWidth={3} /> Aula concluída
                    <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => course.toggle(lesson.id, false)} disabled={pending}>Desmarcar</button>
                  </p>
                )}

                {course.problem && course.problem.lessonId === lesson.id && (
                  <div style={{ marginTop: 16 }}>
                    <Note tone="danger" action={<button type="button" className="alu-btn" data-size="sm" onClick={() => course.toggle(course.problem!.lessonId, course.problem!.done)}>Tentar de novo</button>}>{course.problem.message}</Note>
                  </div>
                )}

                {finished && <Finished mode={mode} cert={cert} />}

                <div className="alu-tabs" role="tablist" aria-label="Conteúdo da aula" onKeyDown={onTabKey}>
                  {tabs.map((t) => (
                    <button
                      key={t.id} ref={(el) => { tabRefs.current[t.id] = el; }} type="button" role="tab" id={`alu-tab-${t.id}`}
                      className="alu-tab" aria-selected={activeTab === t.id} aria-controls={`alu-panel-${t.id}`} tabIndex={activeTab === t.id ? 0 : -1}
                      onClick={() => setTab(t.id)}
                    >
                      {t.label}{t.count ? <span className="alu-count" aria-label={`${t.count} arquivos`}>{t.count}</span> : null}
                    </button>
                  ))}
                </div>

                <div className="alu-panel" role="tabpanel" id={`alu-panel-${activeTab}`} aria-labelledby={`alu-tab-${activeTab}`} tabIndex={0} style={{ outlineOffset: 6 }}>
                  {activeTab === "sobre" && (
                    <>
                      {locked ? (
                        <p className="alu-muted">{lesson.release_at ? `O conteúdo desta aula abre ${formatRelease(lesson.release_at)}.` : "O conteúdo desta aula abre para quem comprou o curso."}</p>
                      ) : lesson.description?.trim() ? (
                        <p className="alu-prose">{lesson.description}</p>
                      ) : (
                        <p className="alu-muted">O produtor não escreveu uma descrição para esta aula.</p>
                      )}
                      {hasQuiz && (
                        <div style={{ marginTop: 20 }}>
                          <Note action={<button type="button" className="alu-btn" data-size="sm" data-tone="wash" onClick={() => { setTab("questionario"); requestAnimationFrame(() => tabRefs.current.questionario?.focus()); }}>Responder</button>}>
                            Esta aula tem um questionário com {quiz.data!.questions.length} {quiz.data!.questions.length === 1 ? "pergunta" : "perguntas"}.
                          </Note>
                        </div>
                      )}
                    </>
                  )}
                  {activeTab === "materiais" && <LessonMaterials attachments={attachments.data ?? []} loading={attachments.isPending} failed={attachments.isError} onRetry={() => void attachments.refetch()} />}
                  {activeTab === "questionario" && <LessonQuiz lessonId={lesson.id} userId={userId} preview={mode === "preview"} />}
                  {activeTab === "comentarios" && <LessonComments lessonId={lesson.id} currentUserId={userId} ownerId={data.course.user_id} ownName={fullName} moderator={mode === "preview" && data.course.user_id === userId} />}
                  {activeTab === "anotacoes" && (
                    <LessonNotes
                      lessonId={lesson.id} userId={userId} readOnly={!writes}
                      currentTime={playerKind === "file" ? () => player.current?.currentTime() ?? null : undefined}
                      seek={playerKind === "file" ? (s) => player.current?.seek(s) : null}
                    />
                  )}
                </div>

                <nav className="alu-pager" aria-label="Outras aulas">
                  {prev ? <button type="button" data-side="prev" onClick={() => select(prev.id)}><small>Anterior</small><b>{prev.title}</b></button> : <span />}
                  {next ? <button type="button" data-side="next" onClick={() => select(next.id)}><small>{next.locked ? "Próxima (trancada)" : "Próxima"}</small><b>{next.title}</b></button> : <span />}
                </nav>
              </>
            )}
          </div>
        </main>

        <aside className="alu-rail" aria-label="Aulas do curso">
          <div className="alu-rail-head">
            <Link to="/membros-area" className="alu-back"><ChevronLeft aria-hidden /> Meus cursos</Link>
            <h2 className="alu-rail-title">{title}</h2>
            <Track segments={segments} label="Progresso no curso" />
            <p className="alu-rail-sum">{summary}</p>
          </div>
          <nav className="alu-rail-list" aria-label="Lista de aulas">{curriculum}</nav>
        </aside>
      </div>

      {lesson && (
        <div className="alu-dock">
          <button type="button" className="alu-btn alu-dock-list" onClick={() => setListOpen(true)} aria-haspopup="dialog">
            <ListVideo aria-hidden /> Aulas {mode !== "showcase" && <span className="alu-dock-count">{course.progress.done}/{course.progress.total}</span>}
          </button>
          {primary ? (
            <button type="button" className="alu-btn alu-dock-main" data-tone={primary.disabled ? undefined : "green"} onClick={primary.onClick} disabled={primary.disabled}>
              {!primary.after && primary.icon}<span>{primary.label}</span>{primary.after && primary.icon}
            </button>
          ) : finished && cert.state.status === "issued" ? (
            <Link to={`/certificado/${cert.state.code}`} className="alu-btn alu-dock-main" data-tone="green"><Award aria-hidden /><span>Ver certificado</span></Link>
          ) : null}
        </div>
      )}

      <AluSheet
        open={listOpen}
        onOpenChange={setListOpen}
        title="Aulas"
        head={<><Track segments={segments} label="Progresso no curso" /><p>{summary}</p></>}
      >
        {curriculum}
      </AluSheet>
    </div>
  );
}

function Finished({ mode, cert }: { mode: MemberCourseOk["mode"]; cert: ReturnType<typeof useCourseCertificate> }) {
  if (mode !== "student") {
    return <div className="alu-done"><span className="alu-cert-seal" aria-hidden><Award /></span><b>Todas as aulas concluídas</b><p>{mode === "preview" ? "Na prévia o certificado não é emitido." : "Comprando o curso, você recebe o certificado ao concluir."}</p></div>;
  }
  const s = cert.state;
  return (
    <div className="alu-done" role="status">
      <span className="alu-cert-seal" aria-hidden><Award /></span>
      <b>Você concluiu o curso</b>
      <p>
        {s.status === "issued" ? "Seu certificado está pronto." : s.status === "loading" ? "Conferindo o seu certificado." : s.status === "error" ? "Não deu para conferir o certificado agora." : s.canClaim ? "O certificado ainda não foi emitido." : "O certificado ainda não foi emitido. Avise o produtor pelas dúvidas da aula."}
      </p>
      <div className="alu-done-acts">
        {s.status === "issued" && <Link to={`/certificado/${s.code}`} className="alu-btn" data-tone="green" data-size="sm">Ver certificado</Link>}
        {s.status === "loading" && <Spinner label="Conferindo" />}
        {s.status === "error" && <button type="button" className="alu-btn" data-size="sm" onClick={cert.retry}>Tentar de novo</button>}
        {s.status === "missing" && s.canClaim && <button type="button" className="alu-btn" data-tone="green" data-size="sm" onClick={() => void cert.claim()} disabled={cert.claiming}>{cert.claiming && <Spinner />}Emitir certificado</button>}
      </div>
      {cert.claimError && <div style={{ gridColumn: "1 / -1", marginTop: 8 }}><Note tone="danger">{cert.claimError}</Note></div>}
    </div>
  );
}
