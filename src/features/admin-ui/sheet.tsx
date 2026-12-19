import "./admin.css";
import { useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Copy, X } from "lucide-react";
import { copyText } from "@/components/seller-ui/copy";
import { StatusBadge, type BadgeSpec, type Tone } from "./base";

/** Guarda o último valor não nulo: o conteúdo da ficha continua na tela enquanto ela desliza para fora. */
export function useLastValue<T>(value: T | null | undefined): T | null {
  const last = useRef<T | null>(null);
  if (value !== null && value !== undefined) last.current = value;
  return value ?? last.current;
}

export interface DetailSheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Uma linha embaixo do título (data, de quem é). */
  subtitle?: ReactNode;
  badge?: BadgeSpec | null;
  /** 720px em vez de 560px, para ficha com tabela ou duas colunas. */
  wide?: boolean;
  /** Menu "Mais ações" do item (um `RowMenu`), ao lado do fechar. */
  menu?: ReactNode;
  /** Ações do item, fixas no pé: a principal por último, à direita. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Ficha lateral: todo detalhe de item abre aqui (nada de linha expandida nem popup só para ler).
 * Cabeçalho, seções (`SheetSection`) que rolam e rodapé de ações fixo. No celular ocupa a tela inteira.
 */
export function DetailSheet({ open, onClose, title, subtitle, badge, wide, menu, footer, children }: DetailSheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="au-sheet-scrim" />
        <Dialog.Content className="au-sheet" data-wide={wide ? "true" : undefined} aria-describedby={undefined}>
          <header className="au-sheet-head">
            <div className="au-sheet-id">
              <div className="au-sheet-title">
                <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
                {badge && <StatusBadge tone={badge.tone} pulse={badge.pulse}>{badge.label}</StatusBadge>}
              </div>
              {subtitle && <p className="au-sheet-sub">{subtitle}</p>}
            </div>
            <div className="au-sheet-tools">
              {menu}
              <Dialog.Close asChild>
                <button type="button" className="au-btn" data-variant="quiet" data-size="sm" data-square="true" aria-label="Fechar"><X aria-hidden /></button>
              </Dialog.Close>
            </div>
          </header>
          <div className="au-sheet-body">{children}</div>
          {footer && <footer className="au-sheet-foot">{footer}</footer>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Bloco da ficha, separado do anterior por um fio. */
export function SheetSection({ title, description, children }: { title?: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="au-sheet-sec" aria-label={title}>
      {title && <h3>{title}</h3>}
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

export interface InfoItem {
  label: string;
  value: ReactNode;
  /** Texto que o botão de copiar leva para a área de transferência. */
  copy?: string | null;
  tone?: Extract<Tone, "good" | "warn" | "bad">;
  strong?: boolean;
  /** Esconde a linha (valor vazio que não vale a pena mostrar). */
  hidden?: boolean;
}

/** Lista "rótulo ... valor": rótulo à esquerda em cinza, valor à direita. */
export function InfoList({ items }: { items: InfoItem[] }) {
  const shown = items.filter((i) => !i.hidden);
  if (shown.length === 0) return null;
  return (
    <dl className="au-info">
      {shown.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd data-tone={item.tone} data-strong={item.strong ? "true" : undefined}>
            <span style={{ minWidth: 0 }}>{item.value}</span>
            {item.copy && (
              <button type="button" className="au-copy" aria-label={`Copiar ${item.label.toLowerCase()}`} title={`Copiar ${item.label.toLowerCase()}`} onClick={() => { void copyText(item.copy as string, `${item.label} copiado`); }}>
                <Copy aria-hidden />
              </button>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
