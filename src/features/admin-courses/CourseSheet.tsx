import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, GraduationCap, Package, PlayCircle, ShieldOff, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, ViewTabs, count, useLastValue,
  type InfoItem, type RowMenuItem,
} from "@/features/admin-ui";
import { copyText } from "@/components/seller-ui/copy";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { accountStatus } from "@/features/admin-finance/sellersModel";
import { fmtDateTime } from "@/features/admin-finance/format";
import { CoverThumb, HistoryLog, kitTone, plural } from "@/features/admin-products/catalog";
import { ProductSheet } from "@/features/admin-products/ProductSheet";
import { courseContentPathFromUrl, signCourseFile } from "@/lib/courseFiles";
import { friendlyError } from "@/lib/friendlyError";
import { openExternal } from "@/lib/safeUrl";
import {
  HOLD_PRESETS, RELEASE_PRESETS, categoryLabel, courseAttention, courseState, dripLabel, durationLabel, historyLabel, looksCut, parseCourseDetail, productNote,
  productStateLabel, videoKind, DESCRIPTION_CUT, type CourseDetail, type CourseItem,
} from "./coursesModel";

type View = "summary" | "content" | "history";

/** Abre o vídeo da aula: link externo direto; arquivo enviado com link assinado e temporário. */
async function openLesson(url: string) {
  if (!courseContentPathFromUrl(url)) {
    if (!openExternal(url)) toast.error("Esse link de vídeo não é válido.");
    return;
  }
  // a janela abre já no clique, senão o navegador bloqueia o pop-up depois de esperar o link assinado
  const w = window.open("", "_blank");
  try {
    const signed = await signCourseFile(url, { expiresIn: 600 });
    if (w) { w.opener = null; w.location.href = signed; } else openExternal(signed);
  } catch {
    w?.close();
    toast.error("Não foi possível abrir o vídeo. Tente de novo.");
  }
}

/** Ficha do curso: o que a equipe precisa ver para decidir, e a ação de tirar do ar ou liberar. */
export function CourseSheet({ id, seed, onClose }: { id: string | null; seed: CourseItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const openId = useLastValue(id);
  const base = useLastValue(seed);
  const [view, setView] = useState<View>("summary");
  const [holding, setHolding] = useState<boolean | null>(null);
  const shownHold = useLastValue(holding);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const [productOf, setProductOf] = useState<string | null>(null);

  useEffect(() => { if (id) { setView("summary"); setHolding(null); } }, [id]);

  const q = useQuery({
    queryKey: ["admin-course-detail", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_course_detail" as never, { _id: openId } as never);
      if (error) throw error;
      return parseCourseDetail(data);
    },
  });
  if (!openId) return null;
  const d = q.data && q.data.course.id === openId ? q.data : null;
  const head = d?.course ?? (base?.id === openId ? base : null);
  const st = head ? courseState(head) : null;
  const sellerName = d?.seller.name ?? (base && base.id === openId ? base.seller_name : undefined) ?? "Seller";
  const held = !!d?.course.hold_at;

  const menu: RowMenuItem[] = !d ? [] : [
    ...(d.seller.user_id ? [{ label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => setSellerOf(d.seller.user_id) }] : []),
    ...(d.product ? [{ label: "Abrir o produto ligado", icon: Package, onSelect: () => setProductOf(d.product?.id ?? null) }] : []),
    { label: "Copiar código do curso", icon: Copy, onSelect: () => { void copyText(d.course.id, "Código copiado"); } },
  ];
  const footer = d ? (held
    ? <AdminButton variant="primary" onClick={() => setHolding(false)}>Liberar curso</AdminButton>
    : <AdminButton variant="danger" icon={ShieldOff} onClick={() => setHolding(true)}>Tirar do ar</AdminButton>) : undefined;

  const effect = shownHold
    ? `${d?.course.is_published ? "Os alunos deixam de ver o curso agora. " : ""}O seller recebe o motivo e não consegue publicar de novo até você liberar.`
    : "O curso continua como rascunho: o seller decide quando publicar. Ele recebe um aviso de que foi liberado.";
  const label = shownHold ? "Tirar do ar" : "Liberar curso";

  return (
    <>
      <DetailSheet open={!!id} onClose={onClose} wide title={head?.title ?? "Curso"}
        subtitle={`${sellerName}${head?.created_at ? `, criado em ${fmtDateTime(head.created_at)}` : ""}`}
        badge={st ? { tone: kitTone(st.tone), label: st.label } : null}
        menu={menu.length ? <RowMenu items={menu} label="Mais ações do curso" /> : null} footer={footer}>
        {q.isError && !d ? (
          <div className="cat-gap"><ErrorState title="Não foi possível abrir este curso." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cat-gap"><SkeletonRows rows={6} label="Carregando a ficha do curso" /></div>
        ) : (
          <>
            <Notices d={d} />
            <div className="cat-tabs">
              <ViewTabs<View> label="Assuntos da ficha" value={view} onChange={setView} panelId="course-panel" tabs={[
                { value: "summary", label: "Resumo" }, { value: "content", label: "Conteúdo", count: d.stats.lessons }, { value: "history", label: "Histórico" },
              ]} />
            </div>
            <div id="course-panel" role="tabpanel" className="cat-panel" aria-label={{ summary: "Resumo", content: "Conteúdo", history: "Histórico" }[view]}>
              {view === "summary" && <Summary d={d} onSeller={() => setSellerOf(d.seller.user_id)} onProduct={() => setProductOf(d.product?.id ?? null)} />}
              {view === "content" && <Content d={d} />}
              {view === "history" && (
                <SheetSection title="Histórico da equipe" description="As 20 ações mais recentes.">
                  <HistoryLog items={d.history.map((h) => ({ id: h.id, title: historyLabel(h.action), created_at: h.created_at, admin_name: h.admin_name, reason: h.reason }))} />
                </SheetSection>
              )}
            </div>
          </>
        )}
      </DetailSheet>

      <ReasonDialog open={holding !== null && !!d} onClose={() => setHolding(null)}
        icon={shownHold ? <ShieldOff className="h-5 w-5" /> : <PlayCircle className="h-5 w-5" />}
        title={`${label}?`} subtitle={d ? `${d.course.title}, ${sellerName}` : undefined}
        confirmLabel={label} danger={!!shownHold} reason="required" presets={shownHold ? HOLD_PRESETS : RELEASE_PRESETS}
        confirmText={d ? `${label}: ${d.course.title}, de ${sellerName}. ${effect}` : ""}
        onSubmit={async (reason) => {
          if (!d || shownHold === null) return;
          const { error } = await supabase.rpc("admin_set_course_hold" as never, { _id: d.course.id, _hold: shownHold, _reason: reason } as never);
          if (error) throw error;
          toast.success(shownHold ? "Curso tirado do ar. O seller não consegue publicar de novo." : "Curso liberado. O seller já pode publicar quando quiser.");
          void qc.invalidateQueries({ queryKey: ["admin-courses"] });
          void qc.invalidateQueries({ queryKey: ["admin-course-detail", d.course.id] });
        }}>
        <p className="cat-effect">{effect}{shownHold ? " O seller vê o motivo que você escrever." : ""}</p>
      </ReasonDialog>

      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
      <ProductSheet id={productOf} onClose={() => setProductOf(null)} />
    </>
  );
}

function Notices({ d }: { d: CourseDetail }) {
  const c = d.course, p = d.product;
  const att = courseAttention({ is_published: c.is_published, lessons: d.stats.lessons, hold_at: c.hold_at });
  const note = productNote({ is_published: c.is_published, product_id: p?.id ?? null, product_status: p?.status ?? null, product_deleted: p?.deleted ?? false });
  const list: JSX.Element[] = [];
  if (c.hold_at) list.push(<Notice key="held" tone="bad">Tirado do ar em {fmtDateTime(c.hold_at)}{c.hold_reason ? `. Motivo: ${c.hold_reason}` : ""}. O seller não consegue publicar de novo até você liberar.</Notice>);
  if (att) list.push(<Notice key="att" tone="warn">{att}: o aluno entra e não encontra nada para assistir.</Notice>);
  if (note) list.push(<Notice key="prod" tone="info">{note}. Quem já comprou continua com acesso.</Notice>);
  if (list.length === 0) return null;
  return <div className="cat-stack cat-gap">{list}</div>;
}

function Summary({ d, onSeller, onProduct }: { d: CourseDetail; onSeller: () => void; onProduct: () => void }) {
  const { course: c, seller: s, stats: x, product: p } = d;
  const acc = s.account_status ? accountStatus(s.account_status) : null;
  const off = productStateLabel(p ? { status: p.status, deleted: p.deleted } : null);
  const info: InfoItem[] = [
    { label: "Categoria", value: categoryLabel(c.category) },
    { label: "Criado em", value: fmtDateTime(c.created_at) },
    { label: "Atualizado em", value: fmtDateTime(c.updated_at), hidden: !c.updated_at },
    { label: "Código do curso", value: c.id, copy: c.id },
  ];
  const owner: InfoItem[] = [
    { label: "Seller", value: s.name },
    { label: "E-mail", value: s.email, copy: s.email, hidden: !s.email },
    { label: "Situação da conta", value: acc?.label, tone: acc?.tone === "bad" ? "bad" : acc?.tone === "warn" ? "warn" : undefined, hidden: !acc },
    { label: "Produto ligado", value: p ? `${p.name}${off ? ` (${off})` : ""}` : "Nenhum: curso solto, sem venda ligada" },
  ];
  const students: InfoItem[] = [
    { label: "Com acesso", value: count(x.students), strong: true },
    { label: "Acesso retirado", value: count(x.revoked), hidden: x.revoked === 0 },
    { label: "Já assistiram alguma aula", value: count(x.with_progress) },
    { label: "Ativos nos últimos 7 dias", value: count(x.active_7d) },
    { label: "Certificados emitidos", value: count(x.certificates) },
    { label: "Comentários nas aulas", value: count(x.comments) },
  ];
  return (
    <>
      <SheetSection title="Curso"><InfoList items={info} /></SheetSection>
      <SheetSection title="Descrição">
        <div className="cat-cover">
          <CoverThumb url={c.thumbnail_url} name={c.title} size={88} icon={GraduationCap} />
          <div>
            {c.description.trim() ? <p className="cat-text cat-desc">{c.description}</p> : <p className="cat-none">O seller não escreveu descrição.</p>}
            {looksCut(c.description) && <p className="cat-meta">O servidor manda só os primeiros {DESCRIPTION_CUT} caracteres: o texto pode continuar.</p>}
          </div>
        </div>
      </SheetSection>
      <SheetSection title="Seller e produto">
        <InfoList items={owner} />
        <div className="cat-shortcuts">
          {s.user_id && <AdminButton size="sm" icon={UserRound} onClick={onSeller}>Abrir a ficha do seller</AdminButton>}
          {p && <AdminButton size="sm" icon={Package} onClick={onProduct}>Abrir o produto</AdminButton>}
        </div>
      </SheetSection>
      <SheetSection title="Alunos" description="O certificado sai quando o aluno conclui todas as aulas e pede."><InfoList items={students} /></SheetSection>
    </>
  );
}

function Content({ d }: { d: CourseDetail }) {
  const x = d.stats;
  const parts = [plural(x.modules, "módulo", "módulos"), plural(x.lessons, "aula", "aulas"), x.minutes > 0 ? durationLabel(x.minutes) : null].filter(Boolean).join(", ");
  const extra = [
    x.free_lessons > 0 ? `${plural(x.free_lessons, "aula grátis aparece", "aulas grátis aparecem")} na vitrine para quem não comprou` : null,
    x.without_video > 0 ? `${plural(x.without_video, "aula sem vídeo", "aulas sem vídeo")} (pode ser só texto ou material)` : null,
  ].filter(Boolean).join(". ");
  return (
    <SheetSection title="Módulos e aulas" description={`${parts}.${extra ? ` ${extra}.` : ""} Os materiais anexos aparecem só como contagem.`}>
      {d.modules.length === 0 ? <p className="cat-none">O seller ainda não criou nenhum módulo.</p> : d.modules.map((m) => (
        <div key={m.id} className="cat-module">
          <h4>{m.title}</h4>
          {m.lessons.length === 0 ? <p className="cat-none">Módulo sem aulas.</p> : (
            <ul className="cat-list">
              {m.lessons.map((l) => {
                const v = videoKind(l.video_url);
                const drip = dripLabel(l.drip_days);
                return (
                  <li key={l.id}>
                    <span className="cat-list-main"><b title={l.title}>{l.title}</b>{drip && <span>{drip}</span>}</span>
                    <span className="cat-lesson-tags">
                      {l.is_free && <StatusBadge tone="info">Grátis na vitrine</StatusBadge>}
                      {l.attachments > 0 && <span>{plural(l.attachments, "material", "materiais")}</span>}
                      {l.minutes > 0 && <span>{durationLabel(l.minutes)}</span>}
                      <span data-tone={v.kind === "none" ? "warn" : undefined}>{v.label}</span>
                      {l.video_url && v.label !== "Link inválido" && (
                        <AdminButton size="sm" icon={PlayCircle} onClick={() => void openLesson(l.video_url as string)} aria-label={`Abrir o vídeo de ${l.title}`}>Abrir vídeo</AdminButton>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
    </SheetSection>
  );
}
