/**
 * Peças da área do aluno: trilha do curso, capa, aviso na tela, diálogo/folha (Radix) e confirmação.
 * Estilo em member.css (prefixo alu-). O que abre em portal leva a classe `alu-layer`, porque fica fora da raiz `.alu`.
 */
import { useRef, type ReactNode } from "react";
import * as D from "@radix-ui/react-dialog";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import type { Segment } from "@/components/member/courseModel";
import "@/components/member/member.css";

/** A trilha: um trecho por módulo, largura proporcional ao número de aulas, cheio até as concluídas. */
export function Track({ segments, label, size }: { segments: Segment[]; label: string; size?: "lg" }) {
  const total = segments.reduce((a, s) => a + s.total, 0);
  const done = segments.reduce((a, s) => a + s.done, 0);
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className="alu-track" data-size={size} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${done} de ${total} aulas concluídas`}>
      <div className="alu-track-row">
        {(segments.length ? segments : [{ id: "vazio", title: "", total: 1, done: 0 }]).map((s) => (
          <span key={s.id} className="alu-seg" style={{ flexGrow: s.total, flexBasis: 0 }} title={s.title ? `${s.title}: ${s.done} de ${s.total}` : undefined}>
            <i style={{ width: `${s.total === 0 ? 0 : (s.done / s.total) * 100}%` }} />
          </span>
        ))}
      </div>
    </div>
  );
}

/** Capa do curso; sem imagem, a inicial do nome em tom baixo (sem degradê de enfeite). */
export function Cover({ src, title }: { src: string | null | undefined; title: string }) {
  if (src) return <img src={src} alt="" loading="lazy" className="alu-cover-img" />;
  const initial = (title.trim()[0] ?? "C").toUpperCase();
  return <div className="alu-cover-blank" aria-hidden><span>{initial}</span></div>;
}

export function Spinner({ label }: { label?: string }) {
  return <Loader2 className="alu-spin" aria-hidden={label ? undefined : true} aria-label={label} role={label ? "status" : undefined} />;
}

export function Note({ tone, children, action, id }: { tone?: "danger" | "ok"; children: ReactNode; action?: ReactNode; id?: string }) {
  const Icon = tone === "danger" ? AlertCircle : tone === "ok" ? CheckCircle2 : Info;
  return (
    <div className="alu-note" data-tone={tone} role={tone === "danger" ? "alert" : "status"} id={id}>
      <Icon aria-hidden />
      <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
      {action && <div className="alu-note-act">{action}</div>}
    </div>
  );
}

type LayerProps = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  /** Trava o fechamento (Esc, fundo, X) enquanto algo está sendo gravado. */
  locked?: boolean;
  children: ReactNode;
};

/** Diálogo no meio (no celular sobe de baixo). */
export function AluDialog({ open, onOpenChange, title, description, locked, children }: LayerProps) {
  return (
    <D.Root open={open} onOpenChange={(v) => { if (!locked) onOpenChange(v); }}>
      <D.Portal>
        <D.Overlay className="alu-scrim" />
        <D.Content className="alu-layer alu-dialog" onEscapeKeyDown={(e) => { if (locked) e.preventDefault(); }}>
          <D.Title className="alu-dlg-title">{title}</D.Title>
          {description ? <D.Description className="alu-dlg-text">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Folha de baixo (lista de aulas no celular). */
export function AluSheet({ open, onOpenChange, title, head, children }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; head?: ReactNode; children: ReactNode }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="alu-scrim" />
        <D.Content className="alu-layer alu-sheet">
          <div className="alu-sheet-head">
            <D.Title className="alu-dlg-title">{title}</D.Title>
            <D.Close className="alu-icon" aria-label="Fechar a lista de aulas"><X aria-hidden /></D.Close>
            {head}
          </div>
          <D.Description className="sr-only">Escolha a aula que quer assistir.</D.Description>
          <div className="alu-sheet-list">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Confirmação com o nome da ação no botão. O erro de quem confirma aparece dentro dela. */
export function Confirm({ open, onOpenChange, title, description, confirmLabel, busy, error, onConfirm, tone = "danger" }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description: string; confirmLabel: string;
  busy?: boolean; error?: string | null; onConfirm: () => void; tone?: "danger" | "green";
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AluDialog open={open} onOpenChange={onOpenChange} title={title} description={description} locked={busy}>
      {error && <div style={{ marginTop: 14 }}><Note tone="danger">{error}</Note></div>}
      <div className="alu-dlg-acts">
        <button ref={cancelRef} type="button" className="alu-btn" data-size="sm" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</button>
        <button type="button" className="alu-btn" data-size="sm" data-tone={tone} onClick={onConfirm} disabled={busy} aria-busy={busy}>
          {busy && <Spinner />}{confirmLabel}
        </button>
      </div>
    </AluDialog>
  );
}
