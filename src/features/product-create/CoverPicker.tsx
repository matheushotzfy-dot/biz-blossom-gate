import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Package, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { IMAGE_ACCEPT, imageProblem } from "./productRules";
import "./productCreate.css";

/**
 * Foto escolhida mas ainda não enviada: guarda o arquivo, a prévia local e o motivo quando o arquivo não serve.
 * A prévia (`blob:`) nunca vai para o banco; quem grava envia o arquivo e usa o endereço público que voltar.
 */
export function useCoverFile() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const last = useRef<string | null>(null);

  const release = () => { if (last.current && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(last.current); last.current = null; };
  useEffect(() => release, []);

  const pick = useCallback((next: File) => {
    const reason = imageProblem(next);
    if (reason) { setProblem(reason); return false; }
    release();
    last.current = typeof URL.createObjectURL === "function" ? URL.createObjectURL(next) : null;
    setFile(next); setPreview(last.current); setProblem(null);
    return true;
  }, []);

  const clear = useCallback(() => { release(); setFile(null); setPreview(null); setProblem(null); }, []);

  return { file, preview, problem, pick, clear, setProblem };
}

/**
 * Quadro da foto do produto: clicar ou arrastar uma imagem. Com foto, mostra "Trocar foto" e "Remover foto".
 * `image` é o que aparece (prévia local ou a foto já salva).
 */
export function CoverPicker({ image, onPick, onClear, invalid, disabled, size = "md", describedBy, buttonId }: {
  image: string | null;
  onPick: (file: File) => void;
  onClear: () => void;
  invalid?: boolean;
  disabled?: boolean;
  size?: "md" | "lg";
  describedBy?: string;
  /** id do botão "Adicionar foto" (para levar o foco até ele). */
  buttonId?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const open = () => { if (!disabled) input.current?.click(); };

  const drop = (event: DragEvent) => {
    event.preventDefault(); setDrag(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped && !disabled) onPick(dropped);
  };

  return (
    <div
      className={cn("pq-cover", size === "lg" && "pq-cover-lg")} data-filled={image ? "true" : undefined} data-drag={drag ? "true" : undefined} data-invalid={invalid ? "true" : undefined}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={drop}
    >
      <input
        ref={input} type="file" accept={IMAGE_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Arquivo da foto do produto" disabled={disabled}
        onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ""; if (picked) onPick(picked); }}
      />
      {image ? (
        <>
          <img src={image} alt="Foto do produto" className="h-full w-full object-cover" />
          <div className="pq-cover-actions">
            <button type="button" onClick={open} disabled={disabled} aria-label="Trocar foto" title="Trocar foto" className="pq-cover-btn"><ImagePlus className="h-4 w-4" aria-hidden /></button>
            <button type="button" onClick={onClear} disabled={disabled} aria-label="Remover foto" title="Remover foto" className="pq-cover-btn pq-cover-btn-danger"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </>
      ) : (
        <button id={buttonId} type="button" onClick={open} disabled={disabled} aria-describedby={describedBy} className="pq-cover-add">
          <ImagePlus className="h-6 w-6" aria-hidden />
          <span className="text-[13.5px] font-semibold leading-tight text-foreground">Adicionar foto</span>
        </button>
      )}
    </div>
  );
}

/** Miniatura do produto (foto ou, sem foto, o ícone da caixa). */
export function ProductThumb({ image, className }: { image: string | null | undefined; className?: string }) {
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-[14px] bg-accent text-accent-foreground", className)}>
      {image ? <img src={image} alt="" className="h-full w-full object-cover" /> : <Package className="h-5 w-5" aria-hidden />}
    </span>
  );
}
