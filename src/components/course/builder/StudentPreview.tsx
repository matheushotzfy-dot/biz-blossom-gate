import { useState } from "react";
import { ExternalLink, Monitor, MonitorPlay, RotateCw, Smartphone } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogHead, dialogBox } from "@/components/seller-ui/form";
import { studentPreviewPath } from "./builderModel";

/**
 * Prévia do aluno: a página real da área do aluno num iframe do mesmo site, aberta na aula escolhida.
 * O dono entra em modo prévia (nada é gravado), mesmo com a área em rascunho.
 */
export function StudentPreview({ open, onOpenChange, courseId, lessonId, published }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: string;
  lessonId: string | null;
  published: boolean;
}) {
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [nonce, setNonce] = useState(0);
  const path = studentPreviewPath(courseId, lessonId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={dialogBox("wide", "ma-preview-box")}>
        <DialogHead
          icon={<MonitorPlay className="h-5 w-5" />}
          title="Como o aluno vê"
          subtitle={published ? "A página real da área, no modo prévia: nada que você fizer aqui conta como progresso." : "A área está em rascunho: só você vê. É a página real, no modo prévia."}
        />
        <div className="ma-preview-bar">
          <div role="group" aria-label="Tamanho da tela" className="ma-seg">
            <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")} className="rounded-full"><Monitor className="h-4 w-4" />Computador</button>
            <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")} className="rounded-full"><Smartphone className="h-4 w-4" />Celular</button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setNonce((n) => n + 1)} className="vp-ghost h-10 px-4 text-[13.5px]"><RotateCw className="h-4 w-4" />Recarregar</button>
            <a href={path} target="_blank" rel="noopener noreferrer" className="vp-ghost h-10 px-4 text-[13.5px]"><ExternalLink className="h-4 w-4" />Abrir em outra aba</a>
          </div>
        </div>
        <div className="ma-preview-stage" data-device={device}>
          {open && <iframe key={`${nonce}-${lessonId ?? ""}`} src={path} title="Prévia da área do aluno" className="ma-preview-frame" />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
