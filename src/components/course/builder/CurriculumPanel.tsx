import { useRef, useState } from "react";
import "../membros.css";
import { ArrowDown, ArrowUp, ChevronDown, Copy, CornerDownRight, FileText, GripVertical, Layers, MoreHorizontal, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { Reorder, useDragControls } from "framer-motion";

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SellerMenuItem, SellerMenuSeparator, sellerMenuContent } from "@/components/seller-ui/menu";
import { cn } from "@/lib/utils";
import { MAX_MODULE_TITLE } from "./builderModel";
import type { BuilderLesson, BuilderModule } from "./types";

export interface CurriculumPanelProps {
  modules: BuilderModule[];
  selectedLessonId: string | null;
  expanded: Set<string>;
  onToggleExpand: (id: string) => void;
  onSelectLesson: (lesson: BuilderLesson) => void;
  onCreateModule: (title: string) => Promise<boolean>;
  onRenameModule: (id: string, title: string) => void;
  onDuplicateModule: (id: string) => void;
  onDeleteModule: (id: string) => void;
  onMoveModule: (id: string, dir: -1 | 1) => void;
  onCreateLesson: (moduleId: string) => void;
  onDuplicateLesson: (lesson: BuilderLesson) => void;
  onAskMoveLesson: (lesson: BuilderLesson) => void;
  onDeleteLesson: (id: string) => void;
  onMoveLesson: (moduleId: string, lessonId: string, dir: -1 | 1) => void;
  onReorderLessons: (moduleId: string, order: BuilderLesson[]) => void;
  onCommitLessonOrder: (moduleId: string) => void;
  creatingModule: boolean;
  setCreatingModule: (v: boolean) => void;
  /** Módulo ou aula com operação em andamento (duplicando, movendo): trava o menu dele. */
  busyIds: Set<string>;
}

const iconBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40";

function LessonRow({ lesson, index, total, active, busy, canMoveToOther, onSelect, onDuplicate, onAskMove, onDelete, onMove, onCommit }: {
  lesson: BuilderLesson; index: number; total: number; active: boolean; busy: boolean; canMoveToOther: boolean;
  onSelect: () => void; onDuplicate: () => void; onAskMove: () => void; onDelete: () => void; onMove: (dir: -1 | 1) => void; onCommit: () => void;
}) {
  const controls = useDragControls();
  const hasVideo = !!lesson.video_url;
  const name = lesson.title || "Aula sem título";
  return (
    <Reorder.Item value={lesson} dragListener={false} dragControls={controls} onDragEnd={onCommit} as="li" className="ma-lesson" data-active={active || undefined}>
      <span onPointerDown={(e) => controls.start(e)} style={{ touchAction: "none" }} aria-hidden title="Arraste para mudar a ordem" className="ma-grip">
        <GripVertical className="h-4 w-4" />
      </span>
      <button type="button" onClick={onSelect} aria-current={active ? "true" : undefined} className="ma-lesson-main">
        <span className="ma-lesson-glyph" data-video={hasVideo || undefined} aria-hidden>
          {hasVideo ? <Play className="h-3 w-3 fill-current" /> : <FileText className="h-3.5 w-3.5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="ma-lesson-title">{name}</span>
          <span className="ma-lesson-meta">
            {hasVideo ? "Vídeo" : "Sem vídeo"}
            {lesson.duration_minutes ? `, ${lesson.duration_minutes} min` : ""}
            {lesson.drip_days ? `, libera no dia ${lesson.drip_days}` : ""}
          </span>
        </span>
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" disabled={busy} aria-label={`Mais ações da aula ${name}`} className={iconBtn}><MoreHorizontal className="h-[18px] w-[18px]" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={16} sideOffset={6} className={sellerMenuContent}>
          <SellerMenuItem icon={Copy} label="Duplicar aula" hint="Com os materiais" onSelect={onDuplicate} />
          {canMoveToOther && <SellerMenuItem icon={CornerDownRight} label="Mover para outro módulo" onSelect={onAskMove} />}
          <SellerMenuItem icon={ArrowUp} label="Subir" disabled={index === 0} onSelect={() => onMove(-1)} />
          <SellerMenuItem icon={ArrowDown} label="Descer" disabled={index === total - 1} onSelect={() => onMove(1)} />
          <SellerMenuSeparator />
          <SellerMenuItem icon={Trash2} label="Excluir aula" destructive onSelect={onDelete} />
        </DropdownMenuContent>
      </DropdownMenu>
    </Reorder.Item>
  );
}

export function CurriculumPanel(p: CurriculumPanelProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const renameDone = useRef(false);

  const startRename = (id: string, title: string) => { renameDone.current = false; setRenamingId(id); setRenameValue(title); };
  const finishRename = (id: string, save: boolean) => {
    if (renameDone.current) return;
    renameDone.current = true;
    setRenamingId(null);
    if (save && renameValue.trim()) p.onRenameModule(id, renameValue.trim());
  };

  const submitNew = async () => {
    const title = newTitle.trim();
    if (!title || creating) return;
    setCreating(true);
    const ok = await p.onCreateModule(title);
    setCreating(false);
    if (ok) { setNewTitle(""); p.setCreatingModule(false); }
  };

  return (
    <div className="ma-cur">
      {p.modules.length === 0 && !p.creatingModule && (
        <div className="ma-cur-empty">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-accent text-accent-foreground"><Layers className="h-6 w-6" /></span>
          <p className="mt-4 text-[16px] font-extrabold tracking-[-0.02em] text-foreground">Comece pelo primeiro módulo</p>
          <p className="mt-1 max-w-[280px] text-[14px] leading-relaxed text-muted-foreground">Módulos agrupam as aulas, como capítulos. Depois de criar um, adicione as aulas dentro dele.</p>
          <button type="button" onClick={() => p.setCreatingModule(true)} className="vp-cta mt-5"><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Criar módulo</button>
        </div>
      )}

      {p.modules.map((mod, mi) => {
        const isOpen = p.expanded.has(mod.id);
        const withVideo = mod.lessons.filter((l) => l.video_url).length;
        const busy = p.busyIds.has(mod.id);
        return (
          <section key={mod.id} className="ma-mod" aria-label={`Módulo ${mi + 1}: ${mod.title}`}>
            <div className="ma-mod-head">
              <span className="ma-mod-num" aria-hidden>{mi + 1}</span>
              {renamingId === mod.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  maxLength={MAX_MODULE_TITLE}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => finishRename(mod.id, true)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); finishRename(mod.id, true); } if (e.key === "Escape") { e.preventDefault(); finishRename(mod.id, false); } }}
                  aria-label="Nome do módulo"
                  className="vp-field !h-11 min-w-0 flex-1 font-semibold"
                />
              ) : (
                <button type="button" onClick={() => p.onToggleExpand(mod.id)} onDoubleClick={() => startRename(mod.id, mod.title)} aria-expanded={isOpen} className="ma-mod-toggle">
                  <span className="min-w-0 flex-1">
                    <span className="ma-mod-title">{mod.title}</span>
                    <span className="ma-mod-meta">{mod.lessons.length === 0 ? "Nenhuma aula" : `${mod.lessons.length} ${mod.lessons.length === 1 ? "aula" : "aulas"}, ${withVideo} com vídeo`}</span>
                  </span>
                  <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", !isOpen && "-rotate-90")} />
                </button>
              )}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button type="button" disabled={busy} aria-label={`Mais ações do módulo ${mod.title}`} className={iconBtn}><MoreHorizontal className="h-[18px] w-[18px]" /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" collisionPadding={16} sideOffset={6} className={sellerMenuContent}>
                  <SellerMenuItem icon={Plus} label="Nova aula" onSelect={() => p.onCreateLesson(mod.id)} />
                  <SellerMenuItem icon={Pencil} label="Renomear" onSelect={() => startRename(mod.id, mod.title)} />
                  <SellerMenuItem icon={Copy} label="Duplicar módulo" hint="Com as aulas e os materiais" onSelect={() => p.onDuplicateModule(mod.id)} />
                  <SellerMenuItem icon={ArrowUp} label="Subir módulo" disabled={mi === 0} onSelect={() => p.onMoveModule(mod.id, -1)} />
                  <SellerMenuItem icon={ArrowDown} label="Descer módulo" disabled={mi === p.modules.length - 1} onSelect={() => p.onMoveModule(mod.id, 1)} />
                  <SellerMenuSeparator />
                  <SellerMenuItem icon={Trash2} label="Excluir módulo" destructive onSelect={() => p.onDeleteModule(mod.id)} />
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {isOpen && (
              <div className="ma-mod-body">
                {mod.lessons.length > 0 && (
                  <Reorder.Group axis="y" values={mod.lessons} onReorder={(order) => p.onReorderLessons(mod.id, order)} as="ul" className="ma-lessons" aria-label={`Aulas de ${mod.title}`}>
                    {mod.lessons.map((lesson, li) => (
                      <LessonRow
                        key={lesson.id}
                        lesson={lesson}
                        index={li}
                        total={mod.lessons.length}
                        active={p.selectedLessonId === lesson.id}
                        busy={p.busyIds.has(lesson.id)}
                        canMoveToOther={p.modules.length > 1}
                        onSelect={() => p.onSelectLesson(lesson)}
                        onDuplicate={() => p.onDuplicateLesson(lesson)}
                        onAskMove={() => p.onAskMoveLesson(lesson)}
                        onDelete={() => p.onDeleteLesson(lesson.id)}
                        onMove={(dir) => p.onMoveLesson(mod.id, lesson.id, dir)}
                        onCommit={() => p.onCommitLessonOrder(mod.id)}
                      />
                    ))}
                  </Reorder.Group>
                )}
                <button type="button" onClick={() => p.onCreateLesson(mod.id)} className="ma-add rounded-full">
                  <Plus className="h-4 w-4" strokeWidth={2.4} />
                  Nova aula
                </button>
              </div>
            )}
          </section>
        );
      })}

      {p.creatingModule ? (
        <form className="ma-mod-new" onSubmit={(e) => { e.preventDefault(); void submitNew(); }}>
          <label htmlFor="new-module" className="text-[14px] font-semibold text-foreground">Nome do novo módulo</label>
          <input
            id="new-module" autoFocus value={newTitle} maxLength={MAX_MODULE_TITLE} autoComplete="off" placeholder="Ex.: Primeiros passos" className="vp-field"
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { setNewTitle(""); p.setCreatingModule(false); } }}
          />
          <div className="flex gap-2">
            <button type="button" onClick={() => { setNewTitle(""); p.setCreatingModule(false); }} className="vp-ghost h-11 px-5">Cancelar</button>
            <button type="submit" disabled={!newTitle.trim() || creating} className="vp-cta h-11 flex-1 px-5">{creating ? "Criando…" : "Criar módulo"}</button>
          </div>
        </form>
      ) : (
        p.modules.length > 0 && (
          <button type="button" onClick={() => p.setCreatingModule(true)} className="ma-add ma-add-mod rounded-full">
            <Plus className="h-4 w-4" strokeWidth={2.4} />
            Novo módulo
          </button>
        )
      )}
    </div>
  );
}
