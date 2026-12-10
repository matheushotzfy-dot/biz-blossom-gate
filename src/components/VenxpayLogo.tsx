import { cn } from "@/lib/utils";

/**
 * Vemprapay logomark — green tile with the award-plaque "V": two rounded
 * strokes meeting at the bottom, crossed by an outlined pill bar.
 * Inline SVG, theme-token driven, crisp at any size.
 */
export interface VemprapayLogoProps {
  className?: string;
  size?: number;
  withWordmark?: boolean;
  /** Kept for API compatibility; the mark is static by design. */
  animated?: boolean;
  /** Draws the green tile behind the mark. Default: true. */
  plate?: boolean;
}

export function VenxpayLogo({ className, size = 32, withWordmark = false, plate = true }: VemprapayLogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" role="img" aria-label="Vemprapay" className="shrink-0">
        {plate && <rect x="0" y="0" width="64" height="64" rx="18" fill="hsl(var(--primary))" />}
        {/* O V da placa: duas hastes arredondadas que se encontram embaixo e a barra em pílula atravessando. */}
        <path d="M18 15 L32 49 L46 15" stroke={plate ? "hsl(var(--primary-foreground))" : "hsl(var(--primary))"} strokeWidth="9.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="22.5" y="28.5" width="19" height="6" rx="3" fill={plate ? "hsl(var(--primary))" : "hsl(var(--background))"} stroke={plate ? "hsl(var(--primary-foreground))" : "hsl(var(--primary))"} strokeWidth="2.2" />
      </svg>
      {withWordmark && (
        <span className="font-display font-extrabold tracking-[-0.035em] text-[1.15em] leading-none text-foreground">
          vempra<span className="text-primary">pay</span>
        </span>
      )}
    </span>
  );
}

export const VemprapayLogo = VenxpayLogo;
export default VenxpayLogo;
