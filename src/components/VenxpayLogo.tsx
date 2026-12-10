import { useId } from "react";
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
  const gid = `vp-tile-${useId().replace(/:/g, "")}`;
  const ink = plate ? "hsl(var(--primary-foreground))" : "hsl(var(--primary))";
  const gap = plate ? "hsl(var(--primary))" : "hsl(var(--background))";
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg width={size} height={size} viewBox="0 0 64 64" fill="none" role="img" aria-label="Vemprapay" className="shrink-0">
        {plate && (
          <>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#fff" stopOpacity="0.2" />
                <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
                <stop offset="1" stopColor="#000" stopOpacity="0.12" />
              </linearGradient>
            </defs>
            <rect x="0" y="0" width="64" height="64" rx="18" fill="hsl(var(--primary))" />
            <rect x="0" y="0" width="64" height="64" rx="18" fill={`url(#${gid})`} />
            <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="17.25" fill="none" stroke="hsl(0 0% 100% / .18)" strokeWidth="1.5" />
          </>
        )}
        {/* O V da placa de 100 mil: hastes arredondadas e a barra em pílula com o encaixe no meio. */}
        <g transform="translate(32 32.5) scale(0.09) translate(-225 -230)"><path d="M75 75 L232 385 L375 70" fill="none" stroke={ink} strokeWidth="78" strokeLinecap="round" strokeLinejoin="round"/><rect x="128" y="172" width="194" height="46" rx="23" fill={ink} stroke={gap} strokeWidth={size >= 40 ? 12 : 18}/>{size >= 40 && <rect x="156" y="190" width="138" height="10" rx="5" fill={gap}/>}</g>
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
