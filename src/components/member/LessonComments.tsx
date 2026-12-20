import { useCallback, useEffect, useMemo, useState } from "react";
import { MessageCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { shortName, timeAgo } from "@/components/member/courseModel";
import { Confirm, Note, Spinner } from "@/components/member/ui";

type Comment = { id: string; lesson_id: string; user_id: string; parent_id: string | null; content: string; created_at: string };
type Author = { name: string; producer: boolean };

const MAX = 2000;
const LIMIT = 300;

function Composer({ id, value, onChange, onSubmit, busy, label, submitLabel, autoFocus, onCancel, error }: {
  id: string; value: string; onChange: (v: string) => void; onSubmit: () => void; busy: boolean; label: string; submitLabel: string;
  autoFocus?: boolean; onCancel?: () => void; error?: string | null;
}) {
  const empty = value.trim().length === 0;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!empty && !busy) onSubmit(); }}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <textarea id={id} className="alu-field" value={value} onChange={(e) => onChange(e.target.value.slice(0, MAX))} rows={autoFocus ? 2 : 3} autoFocus={autoFocus} placeholder={label} disabled={busy} />
      {error && <div style={{ marginTop: 10 }}><Note tone="danger">{error}</Note></div>}
      <div className="alu-row-end">
        {value.length > MAX - 200 && <span className="alu-counter">{value.length} de {MAX}</span>}
        {onCancel && <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={onCancel} disabled={busy}>Cancelar</button>}
        <button type="submit" className="alu-btn" data-tone="green" data-size="sm" disabled={busy || empty}>{busy && <Spinner />}{submitLabel}</button>
      </div>
    </form>
  );
}

/**
 * Dúvidas da aula. Os nomes vêm de `get_lesson_comment_authors` (primeiro nome e inicial, selo "Produtor"); sem a
 * função, os outros aparecem como "Aluno". O produtor (na prévia) pode apagar qualquer comentário; o aluno, os dele.
 */
export function LessonComments({ lessonId, currentUserId, ownerId, ownName, moderator }: {
  lessonId: string; currentUserId: string; ownerId?: string | null; ownName?: string; moderator?: boolean;
}) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [authors, setAuthors] = useState<Record<string, Author>>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [capped, setCapped] = useState(false);
  const [content, setContent] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyContent, setReplyContent] = useState("");
  const [busy, setBusy] = useState<"root" | "reply" | null>(null);
  const [postError, setPostError] = useState<{ where: "root" | "reply"; text: string } | null>(null);
  const [toDelete, setToDelete] = useState<Comment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    // Os mais recentes: com muito movimento, o que importa é a conversa de agora.
    const { data, error } = await supabase
      .from("lesson_comments")
      .select("id, lesson_id, user_id, parent_id, content, created_at")
      .eq("lesson_id", lessonId)
      .order("created_at", { ascending: false })
      .limit(LIMIT);
    if (error) { setFailed(true); setLoading(false); return; }
    const rows = ((data ?? []) as Comment[]).slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
    setComments(rows);
    setCapped(rows.length >= LIMIT);
    const { data: people, error: peopleErr } = await supabase.rpc("get_lesson_comment_authors", { _lesson_id: lessonId });
    if (!peopleErr && Array.isArray(people)) {
      const map: Record<string, Author> = {};
      for (const p of people as { user_id: string; display_name: string | null; is_producer: boolean }[]) map[p.user_id] = { name: shortName(p.display_name), producer: !!p.is_producer };
      setAuthors(map);
    }
    setLoading(false);
  }, [lessonId]);

  useEffect(() => { setComments([]); setContent(""); setReplyTo(null); setPostError(null); void load(); }, [load]);

  const author = (uid: string): Author => {
    if (authors[uid]) return authors[uid];
    if (uid === currentUserId) return { name: ownName ? shortName(ownName) : "Você", producer: uid === ownerId };
    return { name: uid === ownerId ? "Produtor" : "Aluno", producer: uid === ownerId };
  };

  const submit = async (parent: string | null, body: string) => {
    const text = body.trim();
    const where = parent ? "reply" : "root";
    if (!text || busy) return;
    setBusy(where);
    setPostError(null);
    const { error } = await supabase.from("lesson_comments").insert({ lesson_id: lessonId, user_id: currentUserId, parent_id: parent, content: text });
    setBusy(null);
    if (error) { setPostError({ where, text: "Não publicou. Confira a internet e tente de novo; o texto continua aqui." }); return; }
    if (parent) { setReplyTo(null); setReplyContent(""); } else setContent("");
    void load();
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    let q = supabase.from("lesson_comments").delete().eq("id", toDelete.id);
    if (!moderator) q = q.eq("user_id", currentUserId);
    const { error } = await q;
    setDeleting(false);
    if (error) { setDeleteError("Não deu para excluir. Tente de novo."); return; }
    setComments((c) => c.filter((x) => x.id !== toDelete.id && x.parent_id !== toDelete.id));
    setToDelete(null);
  };

  const roots = useMemo(() => comments.filter((c) => !c.parent_id), [comments]);
  const repliesOf = (id: string) => comments.filter((c) => c.parent_id === id);
  const deleteReplies = toDelete ? repliesOf(toDelete.id).length : 0;

  const Item = ({ c, small }: { c: Comment; small?: boolean }) => {
    const a = author(c.user_id);
    const mine = c.user_id === currentUserId;
    return (
      <div className="alu-msg" data-small={small ? "" : undefined}>
        <span className="alu-ava" data-producer={a.producer ? "" : undefined} aria-hidden>{(a.name.trim()[0] ?? "A").toUpperCase()}</span>
        <div style={{ minWidth: 0 }}>
          <p className="alu-msg-head" style={{ margin: 0 }}>
            <b>{a.name}</b>
            {a.producer && <span className="alu-badge">Produtor</span>}
            <small>{timeAgo(c.created_at)}</small>
          </p>
          <p className="alu-msg-text">{c.content}</p>
          <div className="alu-msg-acts">
            {!small && <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => { setReplyTo(replyTo === c.id ? null : c.id); setReplyContent(""); setPostError(null); }}>Responder</button>}
            {(mine || moderator) && <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => { setDeleteError(null); setToDelete(c); }}>Excluir</button>}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section aria-label="Comentários da aula">
      <div className="alu-box">
        <p className="alu-box-title">Tem uma dúvida?</p>
        <p className="alu-box-sub">Pergunte aqui. O produtor e os outros alunos do curso veem e podem responder.</p>
        <Composer id={`alu-c-${lessonId}`} value={content} onChange={setContent} onSubmit={() => void submit(null, content)} busy={busy === "root"} label="Escreva sua dúvida ou comentário" submitLabel="Publicar" error={postError?.where === "root" ? postError.text : null} />
      </div>

      {loading ? (
        <div style={{ display: "grid", gap: 14, marginTop: 24 }} aria-busy="true" aria-label="Carregando os comentários">{[0, 1].map((i) => <span key={i} data-skeleton className="alu-skel" style={{ height: 74 }} />)}</div>
      ) : failed ? (
        <div style={{ marginTop: 24 }}><Note tone="danger" action={<button type="button" className="alu-btn" data-size="sm" onClick={() => void load()}>Tentar de novo</button>}>Os comentários não carregaram.</Note></div>
      ) : roots.length === 0 ? (
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 24 }}>
          <MessageCircle aria-hidden style={{ width: 20, height: 20, color: "hsl(var(--muted-foreground))", flex: "none" }} />
          <p className="alu-muted">Ninguém comentou nesta aula ainda.</p>
        </div>
      ) : (
        <>
          {capped && <p className="alu-muted" style={{ marginTop: 20, fontSize: 13.5 }}>Mostrando os {LIMIT} comentários mais recentes.</p>}
          <ul className="alu-thread">
            {roots.map((c) => {
              const replies = repliesOf(c.id);
              return (
                <li key={c.id}>
                  <Item c={c} />
                  {(replies.length > 0 || replyTo === c.id) && (
                    <ul className="alu-replies">
                      {replies.map((r) => <li key={r.id}><Item c={r} small /></li>)}
                      {replyTo === c.id && (
                        <li>
                          <Composer id={`alu-r-${c.id}`} value={replyContent} onChange={setReplyContent} onSubmit={() => void submit(c.id, replyContent)} busy={busy === "reply"} label="Escreva uma resposta" submitLabel="Responder" autoFocus onCancel={() => { setReplyTo(null); setReplyContent(""); }} error={postError?.where === "reply" ? postError.text : null} />
                        </li>
                      )}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <Confirm
        open={!!toDelete}
        onOpenChange={(v) => { if (!v) setToDelete(null); }}
        title="Excluir comentário?"
        description={deleteReplies === 1 ? "A resposta a este comentário também sai. Não dá para desfazer." : deleteReplies > 1 ? `As ${deleteReplies} respostas a este comentário também saem. Não dá para desfazer.` : "O comentário sai para todos. Não dá para desfazer."}
        confirmLabel="Excluir"
        busy={deleting}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
      />
    </section>
  );
}
