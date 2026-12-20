import { useEffect, useState } from "react";
import { CornerDownRight } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChoiceGrid, DialogBody, DialogError, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import type { BuilderLesson, BuilderModule } from "./types";

/** Leva uma aula para outro módulo. Ela entra no fim do módulo escolhido. */
export function MoveLessonDialog({ lesson, modules, onOpenChange, onMove }: {
  lesson: BuilderLesson | null;
  modules: BuilderModule[];
  onOpenChange: (open: boolean) => void;
  onMove: (lesson: BuilderLesson, moduleId: string) => Promise<string | null>;
}) {
  const options = modules.filter((m) => m.id !== lesson?.module_id);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => { if (lesson) { setTarget(options[0]?.id ?? ""); setFailure(null); setBusy(false); } }, [lesson]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!lesson || !target || busy) return;
    setBusy(true);
    const error = await onMove(lesson, target);
    setBusy(false);
    if (error) setFailure(error);
    else onOpenChange(false);
  };

  return (
    <Dialog open={!!lesson} onOpenChange={(next) => { if (!next && busy) return; onOpenChange(next); }}>
      <DialogContent className={dialogBox("md")}>
        <DialogHead icon={<CornerDownRight className="h-5 w-5" />} title="Mover para outro módulo" subtitle={<span className="break-words">{lesson?.title || "Aula sem título"}</span>} />
        <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <DialogBody>
            <ChoiceGrid label="Módulo de destino" columns={1} value={target} onChange={setTarget} options={options.map((m) => ({ value: m.id, label: m.title, description: m.lessons.length === 0 ? "Nenhuma aula ainda" : `Entra como aula ${m.lessons.length + 1}` }))} />
            <p className="text-[13px] leading-snug text-muted-foreground">O vídeo, os materiais, o questionário e o progresso dos alunos vão junto com a aula.</p>
          </DialogBody>
          {failure && <DialogError>{failure}</DialogError>}
          <DialogFoot>
            <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={() => onOpenChange(false)}>Cancelar</button>
            <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[150px]" disabled={busy || !target}>{busy ? "Movendo…" : "Mover aula"}</button>
          </DialogFoot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
