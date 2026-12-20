import { useCallback, useEffect, useState } from "react";
import { StickyNote } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatClock, parseClock } from "@/components/member/courseModel";
import { Confirm, Note, Spinner } from "@/components/member/ui";

type NoteRow = { id: string; content: string; timestamp_seconds: number | null; created_at: string };

const MAX = 1000;

type Props = {
  lessonId: string;
  userId: string;
  /** Prévia e vitrine: dá para ver como funciona, mas nada é gravado. */
  readOnly?: boolean;
  /** Minuto atual do vídeo enviado (null quando o vídeo é incorporado e não deixa ler). */
  currentTime?: () => number | null;
  /** Leva o vídeo enviado até o minuto da anotação. */
  seek?: ((s: number) => void) | null;
};

function NoteForm({ idBase, initial, initialClock, busy, error, submitLabel, onSubmit, onCancel, currentTime, readOnly }: {
  idBase: string; initial: string; initialClock: string; busy: boolean; error: string | null; submitLabel: string;
  onSubmit: (text: string, seconds: number) => void; onCancel?: () => void; currentTime?: () => number | null; readOnly?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [clock, setClock] = useState(initialClock);
  const seconds = parseClock(clock);
  const invalid = seconds === null;
  const canSave = text.trim().length > 0 && !invalid && !busy && !readOnly;
  const now = currentTime?.();
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (canSave && seconds !== null) onSubmit(text.trim().slice(0, MAX), seconds); }}>
      <label htmlFor={`${idBase}-text`} className="sr-only">Texto da anotação</label>
      <textarea id={`${idBase}-text`} className="alu-field" value={text} onChange={(e) => setText(e.target.value.slice(0, MAX))} rows={3} placeholder="O que você quer lembrar desta aula?" disabled={busy || readOnly} />
      <div className="alu-clock">
        <label htmlFor={`${idBase}-clock`} className="sr-only">Minuto do vídeo, opcional</label>
        <input
          id={`${idBase}-clock`} className="alu-field" value={clock} inputMode="numeric" placeholder="Minuto, ex. 4:30"
          onChange={(e) => setClock(e.target.value.replace(/[^\d:]/g, "").slice(0, 8))}
          aria-invalid={invalid} aria-describedby={invalid ? `${idBase}-clock-err` : undefined} disabled={busy || readOnly}
        />
        {currentTime && now !== null && now !== undefined && (
          <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => setClock(formatClock(currentTime() ?? 0))} disabled={busy || readOnly}>Usar o minuto atual</button>
        )}
      </div>
      {invalid && <p id={`${idBase}-clock-err`} className="alu-hint" style={{ color: "hsl(var(--destructive))" }}>Escreva o minuto como 4:30 ou deixe em branco.</p>}
      {error && <div style={{ marginTop: 10 }}><Note tone="danger">{error}</Note></div>}
      <div className="alu-row-end">
        {onCancel && <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={onCancel} disabled={busy}>Cancelar</button>}
        <button type="submit" className="alu-btn" data-tone="green" data-size="sm" disabled={!canSave}>{busy && <Spinner />}{submitLabel}</button>
      </div>
    </form>
  );
}

/** Anotações pessoais da aula (só o aluno vê), com o minuto do vídeo para voltar nele depois. */
export function LessonNotes({ lessonId, userId, readOnly, currentTime, seek }: Props) {
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<NoteRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    const { data, error } = await supabase
      .from("lesson_notes")
      .select("id, content, timestamp_seconds, created_at")
      .eq("user_id", userId)
      .eq("lesson_id", lessonId)
      .order("timestamp_seconds", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) setFailed(true);
    else setNotes(((data ?? []) as NoteRow[]).slice().sort((a, b) => (a.timestamp_seconds ?? 0) - (b.timestamp_seconds ?? 0) || a.created_at.localeCompare(b.created_at)));
    setLoading(false);
  }, [lessonId, userId]);

  useEffect(() => {
    setNotes([]); setEditing(null); setSaveError(null);
    if (readOnly) { setLoading(false); return; }
    void load();
  }, [load, readOnly]);

  const add = async (content: string, seconds: number) => {
    setSaving(true);
    setSaveError(null);
    const { error } = await supabase.from("lesson_notes").insert({ user_id: userId, lesson_id: lessonId, content, timestamp_seconds: seconds });
    setSaving(false);
    if (error) { setSaveError("A anotação não foi salva. Confira a internet e tente de novo; o texto continua aqui."); return; }
    setFormKey((k) => k + 1);
    void load();
  };

  const update = async (id: string, content: string, seconds: number) => {
    setEditBusy(true);
    setEditError(null);
    const { error } = await supabase.from("lesson_notes").update({ content, timestamp_seconds: seconds }).eq("id", id).eq("user_id", userId);
    setEditBusy(false);
    if (error) { setEditError("Não salvou a alteração. Tente de novo."); return; }
    setEditing(null);
    void load();
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    const { error } = await supabase.from("lesson_notes").delete().eq("id", toDelete.id).eq("user_id", userId);
    setDeleting(false);
    if (error) { setDeleteError("Não deu para excluir. Tente de novo."); return; }
    setNotes((n) => n.filter((x) => x.id !== toDelete.id));
    setToDelete(null);
  };

  return (
    <section aria-label="Minhas anotações">
      <div className="alu-box">
        <p className="alu-box-title">Nova anotação</p>
        <p className="alu-box-sub">{readOnly ? "Na prévia as anotações não são salvas. O aluno vê este espaço assim." : "Só você vê. Marque o minuto do vídeo para voltar nele depois."}</p>
        <NoteForm key={formKey} idBase={`alu-n-${lessonId}`} initial="" initialClock="" busy={saving} error={saveError} submitLabel="Salvar anotação" onSubmit={(t, s) => void add(t, s)} currentTime={currentTime} readOnly={readOnly} />
      </div>

      {readOnly ? null : loading ? (
        <div style={{ display: "grid", gap: 10, marginTop: 22 }} aria-busy="true" aria-label="Carregando suas anotações">{[0, 1].map((i) => <span key={i} data-skeleton className="alu-skel" style={{ height: 60 }} />)}</div>
      ) : failed ? (
        <div style={{ marginTop: 22 }}><Note tone="danger" action={<button type="button" className="alu-btn" data-size="sm" onClick={() => void load()}>Tentar de novo</button>}>Suas anotações não carregaram.</Note></div>
      ) : notes.length === 0 ? (
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 22 }}>
          <StickyNote aria-hidden style={{ width: 20, height: 20, color: "hsl(var(--muted-foreground))", flex: "none" }} />
          <p className="alu-muted">Você ainda não anotou nada nesta aula.</p>
        </div>
      ) : (
        <ul className="alu-notes">
          {notes.map((n) => {
            const sec = n.timestamp_seconds ?? 0;
            if (editing === n.id) {
              return (
                <li key={n.id} className="alu-note-item" data-editing="">
                  <NoteForm idBase={`alu-e-${n.id}`} initial={n.content} initialClock={sec > 0 ? formatClock(sec) : ""} busy={editBusy} error={editError} submitLabel="Salvar alteração" onSubmit={(t, s) => void update(n.id, t, s)} onCancel={() => setEditing(null)} currentTime={currentTime} />
                </li>
              );
            }
            return (
              <li key={n.id} className="alu-note-item" data-nostamp={sec > 0 ? undefined : ""}>
                {sec > 0 ? (
                  seek ? (
                    <button type="button" className="alu-stamp" onClick={() => seek(sec)} aria-label={`Ir para ${formatClock(sec)} no vídeo`}>{formatClock(sec)}</button>
                  ) : (
                    <button type="button" className="alu-stamp" data-plain="" disabled aria-label={`Minuto ${formatClock(sec)}`}>{formatClock(sec)}</button>
                  )
                ) : null}
                <p className="alu-note-text" style={{ margin: sec > 0 ? "4px 0 0" : "4px 0 0" }}>{n.content}</p>
                <div className="alu-note-acts">
                  <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => { setEditError(null); setEditing(n.id); }}>Editar</button>
                  <button type="button" className="alu-btn" data-tone="text" data-size="sm" onClick={() => { setDeleteError(null); setToDelete(n); }}>Excluir</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Confirm open={!!toDelete} onOpenChange={(v) => { if (!v) setToDelete(null); }} title="Excluir anotação?" description="A anotação sai de vez. Não dá para desfazer." confirmLabel="Excluir" busy={deleting} error={deleteError} onConfirm={() => void confirmDelete()} />
    </section>
  );
}
