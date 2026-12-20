import { useState, type ReactNode } from "react";
import { Package, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { ToneTag } from "@/features/admin-disputes/parts";

/* Peças antigas usadas por outras telas do admin (Assinaturas, Indicações, Avisos, Erros...). As quatro telas de conteúdo usam `catalog.tsx`. */

export { ToneTag };

/** Capa do produto; se a imagem falhar ou não existir, aparece o ícone. */
export function Thumb({ url, name, size = 44, className, icon: Icon = Package }: { url: string | null; name: string; size?: number; className?: string; icon?: LucideIcon }) {
  const [broken, setBroken] = useState(false);
  const safe = url ? safeNavigationUrl(url) : null;
  return (
    <div className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-muted/50", className)} style={{ width: size, height: size }}>
      {safe && !broken
        ? <img src={safe} alt={`Capa de ${name}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover" />
        : <Icon className="h-[42%] w-[42%] text-muted-foreground" aria-hidden />}
    </div>
  );
}

/** Um bloco da raio-X: título e conteúdo. */
export const Block = ({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={className}>
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <h3 className="text-[14px] font-bold text-foreground">{title}</h3>
      {aside && <span className="text-[12.5px] text-muted-foreground">{aside}</span>}
    </div>
    {children}
  </section>
);

/** Número em destaque com rótulo, usado nos blocos de financeiro. */
export const Figure = ({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "warning" | "destructive" }) => (
  <div className="min-w-0 rounded-[14px] bg-muted/40 px-3.5 py-3">
    <p className="text-[12px] font-medium text-muted-foreground">{label}</p>
    <p className={cn("mt-0.5 truncate text-[16px] font-bold tabular-nums", tone === "warning" ? "text-warning" : tone === "destructive" ? "text-destructive" : "text-foreground")}>{value}</p>
    {sub && <p className="truncate text-[12px] text-muted-foreground">{sub}</p>}
  </div>
);
