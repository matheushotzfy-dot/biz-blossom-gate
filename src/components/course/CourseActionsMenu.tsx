import { BarChart3, Copy, Eye, EyeOff, MonitorPlay, MoreHorizontal, Pencil, Settings2, Trash2 } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SellerMenuItem, SellerMenuSeparator, sellerMenuContent } from "@/components/seller-ui/menu";
import { cn } from "@/lib/utils";

export interface CourseMenuHandlers {
  onOpenBuilder: () => void;
  onOpenEdit: () => void;
  onOpenAnalytics: () => void;
  onTogglePublish: () => void;
  onCopyLink: () => void;
  onOpenPreview: () => void;
  onDelete: () => void;
}

/** Menu ⋯ de uma área de membros (cartão e linha da lista). */
export function CourseActionsMenu({ title, isLive, held = false, handlers, triggerClassName }: { title: string; isLive: boolean; held?: boolean; handlers: CourseMenuHandlers; triggerClassName?: string }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={`Mais ações de ${title}`}
          className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", triggerClassName)}
        >
          <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={2.25} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" sideOffset={6} collisionPadding={16} className={sellerMenuContent}>
        <SellerMenuItem icon={Settings2} label="Editar conteúdo" hint="Módulos, aulas e vídeos" onSelect={handlers.onOpenBuilder} />
        <SellerMenuItem icon={Pencil} label="Editar detalhes" hint="Nome, capa e produto" onSelect={handlers.onOpenEdit} />
        <SellerMenuItem icon={BarChart3} label="Ver estatísticas" onSelect={handlers.onOpenAnalytics} />
        <SellerMenuItem icon={MonitorPlay} label="Ver como aluno" onSelect={handlers.onOpenPreview} />
        {isLive && <SellerMenuItem icon={Copy} label="Copiar link da área" onSelect={handlers.onCopyLink} />}
        <SellerMenuSeparator />
        {held
          ? <SellerMenuItem icon={Eye} label="Tirada do ar pela equipe" hint="Fale com o suporte" onSelect={handlers.onTogglePublish} />
          : <SellerMenuItem icon={isLive ? EyeOff : Eye} label={isLive ? "Despublicar" : "Publicar"} onSelect={handlers.onTogglePublish} />}
        <SellerMenuItem icon={Trash2} label="Excluir área" destructive onSelect={handlers.onDelete} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
