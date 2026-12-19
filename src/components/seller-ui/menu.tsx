import type { LucideIcon } from "lucide-react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";

/** Painel dos menus ⋯ do seller (aparência em `.vp-menu`, no index.css). Use com `collisionPadding={16}` no DropdownMenuContent. */
export const sellerMenuContent = "vp-menu max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 overflow-y-auto";

interface Props {
  icon: LucideIcon;
  label: string;
  /** Linha de apoio embaixo do rótulo. */
  hint?: string;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

/** Item de menu: quadradinho com ícone + rótulo. `rounded-[14px]` (não `rounded-xl`) para o CSS legado não pôr borda. */
export function SellerMenuItem({ icon: Icon, label, hint, onSelect, destructive, disabled }: Props) {
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect} data-tone={destructive ? "danger" : undefined} className="vp-menu-item rounded-[14px]">
      <span className="vp-menu-chip"><Icon aria-hidden strokeWidth={2} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint && <span className="vp-menu-hint truncate">{hint}</span>}
      </span>
    </DropdownMenuItem>
  );
}

/** Fio entre grupos de itens do menu (separa as ações que apagam ou arquivam). */
export function SellerMenuSeparator() {
  return <DropdownMenuSeparator className="vp-menu-sep" />;
}
