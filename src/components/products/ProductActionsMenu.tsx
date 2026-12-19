import {
  Copy,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  MoreHorizontal,
  Palette,
  Pencil,
  GraduationCap,
  Trash2,
  Files,
  Pause,
  Play,
  Package,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SellerMenuItem } from "@/components/seller-ui/menu";
import { StatusPill } from "@/components/seller-ui/tx";
import { cn } from "@/lib/utils";

import type { Product } from "./productPresentation";
import { STAGE_META, formatCurrency, isCheckoutLive, productStage } from "./productPresentation";

export type ProductMenuHandlers = {
  onCopyLink: (product: Product) => void;
  onOpenCheckout: (product: Product) => void;
  onOpenPixels: (product: Product) => void;
  onEditProduct: (product: Product) => void;
  onOpenMembers: (product: Product) => void;
  onDeleteProduct: (product: Product) => void;
  onDuplicateProduct: (product: Product) => void;
  onToggleStatus: (product: Product) => void;
};

type ProductActionsMenuProps = ProductMenuHandlers & {
  copied: boolean;
  product: Product;
  triggerClassName?: string;
  triggerLabel?: string;
};

/**
 * Pausar só existe para produto no ar; reativar, só para o que o próprio vendedor pausou. Rascunho e produto em revisão
 * não têm o que ligar, e o que a equipe desativou (inativo com motivo) só volta pela análise: o banco recusa a reativação.
 */
export function toggleAction(product: Pick<Product, "status" | "rejection_reason">): "pause" | "resume" | null {
  if (product.status === "active") return "pause";
  if (product.status === "inactive") return product.rejection_reason?.trim() ? null : "resume";
  return null;
}

export function ProductActionsMenu({
  copied,
  product,
  triggerClassName,
  triggerLabel,
  onCopyLink,
  onDeleteProduct,
  onEditProduct,
  onOpenCheckout,
  onOpenMembers,
  onOpenPixels,
  onDuplicateProduct,
  onToggleStatus,
}: ProductActionsMenuProps) {
  const navigate = useNavigate();
  const stage = productStage(product);
  const meta = STAGE_META[stage];
  const live = isCheckoutLive(product);
  const toggle = toggleAction(product);
  const labeledTrigger = Boolean(triggerLabel);

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={triggerLabel ? undefined : "Mais ações do produto"}
          className={cn(
            "group relative flex items-center justify-center transition-colors",
            labeledTrigger
              ? "vp-ghost h-10 gap-2 px-4 text-[13.5px]"
              : "h-10 w-10 rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            triggerClassName,
          )}
        >
          <MoreHorizontal className={labeledTrigger ? "h-4 w-4" : "h-[18px] w-[18px]"} strokeWidth={2.25} />
          {triggerLabel && <span>{triggerLabel}</span>}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" side="bottom" sideOffset={8} collisionPadding={16} className="vp-menu max-h-[var(--radix-dropdown-menu-content-available-height)] w-[304px] overflow-y-auto">
        {/* De qual produto é o menu, e em que situação ele está. */}
        <div className="flex items-center gap-3 px-2 pb-2.5 pt-1.5">
          <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[13px] bg-muted text-muted-foreground">
            {product.image_url ? <img src={product.image_url} alt="" className="h-full w-full object-cover" /> : <Package className="h-5 w-5" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-extrabold tracking-[-0.02em] text-foreground">{product.name || "Sem nome"}</p>
            <p className="mt-0.5 flex items-center gap-2 text-[13px] text-muted-foreground">
              <span className="tabular-nums">{formatCurrency(Number(product.price))}</span>
              <StatusPill tone={meta.tone} label={meta.label} />
            </p>
          </div>
        </div>

        {/* O link de venda é o que mais se usa: fica em cima, em dois botões. Sem link no ar, o menu diz por quê. */}
        {live ? (
          <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2 px-1 pb-1.5">
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); onCopyLink(product); }} className="vp-menu-tile rounded-[14px]">
              {copied ? <CheckCircle2 aria-hidden /> : <Copy aria-hidden />}
              {copied ? "Link copiado" : "Copiar link"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenCheckout(product)} className="vp-menu-tile rounded-[14px]">
              <ExternalLink aria-hidden />
              Abrir checkout
            </DropdownMenuItem>
          </div>
        ) : (
          <p className="mx-1 mb-1.5 rounded-[14px] bg-muted px-3.5 py-2.5 text-[12.5px] leading-snug text-muted-foreground">
            {stage === "review" ? "Em análise pela equipe. O link de venda abre quando o produto for aprovado."
              : stage === "held" ? "A equipe desativou este produto. Abra em Editar para ver o motivo e enviar de novo para a análise."
              : stage === "paused" ? "Vendas pausadas: o link de venda está fora do ar."
              : "Rascunho: complete o cadastro em Editar e envie para a análise."}
          </p>
        )}

        <div role="separator" className="vp-menu-sep" />
        <SellerMenuItem icon={Pencil} label="Editar produto" onSelect={() => onEditProduct(product)} />
        <SellerMenuItem icon={Palette} label="Personalizar checkout" onSelect={() => navigate(`/vendas/produtos/${product.id}/checkout-builder`, { state: { product } })} />
        <SellerMenuItem icon={GraduationCap} label="Área de membros" onSelect={() => onOpenMembers(product)} />
        <SellerMenuItem icon={Crosshair} label="Pixels e rastreamento" onSelect={() => onOpenPixels(product)} />

        <div role="separator" className="vp-menu-sep" />
        <SellerMenuItem icon={Files} label="Duplicar" onSelect={() => onDuplicateProduct(product)} />
        {toggle && <SellerMenuItem icon={toggle === "pause" ? Pause : Play} label={toggle === "pause" ? "Pausar vendas" : "Reativar vendas"} onSelect={() => onToggleStatus(product)} />}

        <div role="separator" className="vp-menu-sep" />
        <SellerMenuItem icon={Trash2} label="Excluir produto" destructive onSelect={() => onDeleteProduct(product)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
