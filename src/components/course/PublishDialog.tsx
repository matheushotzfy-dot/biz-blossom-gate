import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, ShieldAlert } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import { Notice } from "@/components/seller-ui/studio";
import { ReadinessTrack } from "@/components/course/ReadinessTrack";
import { publishWarnings, type Readiness, type ReadyStepId } from "@/components/course/builder/builderModel";

export interface PublishTarget {
  title: string;
  is_published: boolean;
  admin_hold_at?: string | null;
  admin_hold_reason?: string | null;
}

/**
 * Publicar ou despublicar uma área. Mostra o trilho de três passos e o que acontece depois.
 * `onConfirm` devolve a mensagem de erro (fica no popup) ou null quando deu certo (o popup fecha).
 */
export function PublishDialog({ open, onOpenChange, course, readiness, onConfirm, stepActions }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  course: PublishTarget | null;
  readiness: Readiness | null;
  onConfirm: (publish: boolean) => Promise<string | null>;
  stepActions?: Partial<Record<ReadyStepId, { label: string; onClick: () => void }>>;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const lock = useRef(false);
  // segura o conteúdo durante a animação de fechar
  const held = useRef({ course, readiness });
  if (open && course && readiness) held.current = { course, readiness };
  const c = held.current.course;
  const r = held.current.readiness;

  useEffect(() => { if (open) { setFailure(null); setBusy(false); lock.current = false; } }, [open]);

  if (!c || !r) return null;
  const isHeld = !!c.admin_hold_at;
  const publishing = !c.is_published;
  const warnings = publishing ? publishWarnings(r) : [];

  const confirm = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    const error = await onConfirm(publishing);
    lock.current = false;
    setBusy(false);
    if (error) setFailure(error);
    else onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && busy) return; onOpenChange(next); }}>
      <DialogContent className={dialogBox("md")}>
        <DialogHead
          icon={isHeld ? <ShieldAlert className="h-5 w-5" /> : publishing ? <Eye className="h-5 w-5" /> : <EyeOff className="h-5 w-5" />}
          tone={isHeld ? "danger" : publishing ? "brand" : "warning"}
          title={isHeld ? "A equipe tirou esta área do ar" : publishing ? "Publicar a área" : "Despublicar a área"}
          subtitle={<span className="break-words">{c.title}</span>}
        />
        <DialogBody>
          <ReadinessTrack readiness={r} actions={publishing && !isHeld ? stepActions : undefined} />
          {isHeld ? (
            <div className="space-y-2 text-[14.5px] leading-relaxed text-muted-foreground">
              {c.admin_hold_reason && <p><span className="font-semibold text-foreground">Motivo:</span> {c.admin_hold_reason}</p>}
              <p>Você continua editando o conteúdo, mas não consegue publicar de novo. Fale com o suporte para a equipe liberar.</p>
            </div>
          ) : publishing ? (
            <>
              {warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
              <div className="space-y-1.5 text-[14.5px] leading-relaxed text-muted-foreground">
                <p className="font-semibold text-foreground">O que acontece ao publicar</p>
                <p>Quem tem acesso pela compra do produto vinculado passa a ver os módulos e as aulas. Você pode continuar editando com a área no ar: cada mudança aparece para os alunos assim que é salva.</p>
              </div>
            </>
          ) : (
            <p className="text-[14.5px] leading-relaxed text-muted-foreground">
              Os alunos deixam de ver a área agora, mas não perdem o acesso: quando você publicar de novo, eles voltam a entrar. Novas compras continuam liberando o acesso para quando a área voltar.
            </p>
          )}
        </DialogBody>
        {failure && <DialogError>{failure}</DialogError>}
        <DialogFoot>
          {isHeld ? (
            <button type="button" className="vp-cta !h-12 justify-center sm:min-w-[150px]" onClick={() => onOpenChange(false)}>Entendi</button>
          ) : (
            <>
              <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={() => onOpenChange(false)}>Cancelar</button>
              <button type="button" className={publishing ? "vp-cta !h-12 justify-center sm:min-w-[170px]" : "vp-cta vp-cta-danger !h-12 justify-center sm:min-w-[170px]"} disabled={busy} onClick={() => void confirm()}>
                {busy ? (publishing ? "Publicando…" : "Despublicando…") : publishing ? "Publicar área" : "Despublicar área"}
              </button>
            </>
          )}
        </DialogFoot>
      </DialogContent>
    </Dialog>
  );
}
