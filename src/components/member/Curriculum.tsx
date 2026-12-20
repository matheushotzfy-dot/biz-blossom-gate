import { useEffect, useState } from "react";
import { Check, ChevronDown, LockKeyhole } from "lucide-react";
import { formatClock, formatMinutes, formatRelease, progressOf, type ModuleLite } from "@/components/member/courseModel";

type Props = {
  modules: ModuleLite[];
  done: Readonly<Record<string, boolean>>;
  seconds?: Readonly<Record<string, number>>;
  activeId: string | null;
  onSelect: (lessonId: string) => void;
  /** Numeração contínua do curso (aula 1, 2, 3…): é a ordem real das aulas. */
  numbering?: Record<string, number>;
};

function lessonNote(l: ModuleLite["lessons"][number], isDone: boolean, sec: number | undefined): { text: string; green?: boolean } | null {
  if (l.locked) return { text: l.release_at ? `Libera ${formatRelease(l.release_at)}` : "Para quem comprou o curso" };
  const dur = formatMinutes(l.duration_minutes);
  if (isDone) return { text: dur ? `Concluída, ${dur}` : "Concluída", green: true };
  if (sec && sec > 0) return { text: `Parou em ${formatClock(sec)}${dur ? ` de ${dur}` : ""}` };
  if (l.is_free) return { text: dur ? `Aula grátis, ${dur}` : "Aula grátis", green: true };
  return dur ? { text: dur } : null;
}

/** Módulos que abrem e fecham; cada aula é um ponto num fio que acende até onde o aluno chegou. */
export function Curriculum({ modules, done, seconds = {}, activeId, onSelect, numbering }: Props) {
  const activeModule = modules.find((m) => m.lessons.some((l) => l.id === activeId))?.id ?? modules[0]?.id ?? null;
  const [open, setOpen] = useState<Record<string, boolean>>(() => (activeModule ? { [activeModule]: true } : {}));

  // Ao trocar de aula, abre o módulo dela sem fechar os que o aluno abriu.
  useEffect(() => {
    if (activeModule) setOpen((o) => (o[activeModule] ? o : { ...o, [activeModule]: true }));
  }, [activeModule]);

  if (modules.length === 0) return <p className="alu-muted" style={{ padding: "28px 20px", textAlign: "center" }}>Este curso ainda não tem aulas.</p>;

  return (
    <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
      {modules.map((mod, i) => {
        const prog = progressOf(mod.lessons, done);
        const isOpen = !!open[mod.id];
        const listId = `alu-mod-${mod.id}`;
        return (
          <li key={mod.id} className="alu-mod">
            <button type="button" className="alu-mod-head" aria-expanded={isOpen} aria-controls={listId} onClick={() => setOpen((o) => ({ ...o, [mod.id]: !o[mod.id] }))}>
              <span style={{ minWidth: 0 }}>
                <small>Módulo {i + 1}</small>
                <b>{mod.title}</b>
              </span>
              <span className="alu-mod-count" data-done={prog.total > 0 && prog.done === prog.total ? "" : undefined} aria-label={`${prog.done} de ${prog.total} aulas concluídas`}>{prog.done}/{prog.total}</span>
              <ChevronDown aria-hidden />
            </button>
            {isOpen && (
              <ul className="alu-lessons" id={listId}>
                {mod.lessons.length === 0 && <li><p className="alu-muted" style={{ padding: "0 20px 10px", fontSize: 13.5 }}>Sem aulas neste módulo.</p></li>}
                {mod.lessons.map((lesson) => {
                  const active = lesson.id === activeId;
                  const isDone = !!done[lesson.id];
                  const state = lesson.locked ? "locked" : isDone ? "done" : active ? "current" : "todo";
                  const note = lessonNote(lesson, isDone, seconds[lesson.id]);
                  return (
                    <li key={lesson.id} data-done={isDone ? "" : undefined}>
                      <button type="button" className="alu-lesson" data-state={state} aria-current={active ? "true" : undefined} onClick={() => onSelect(lesson.id)}>
                        <span className="alu-node" aria-hidden>
                          {state === "done" ? <Check strokeWidth={3.2} /> : state === "locked" ? <LockKeyhole /> : numbering?.[lesson.id] ?? ""}
                        </span>
                        <span className="alu-lesson-text">
                          <b>{lesson.title}</b>
                          {note && <small data-tone={note.green ? "green" : undefined}>{note.text}</small>}
                          {state === "locked" && <span className="sr-only">Aula trancada.</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
