import { X } from "lucide-react";
import { Money } from "@/components/home/Money";
import { usePrivacyMode } from "@/hooks/usePrivacyMode";
import { cn } from "@/lib/utils";
import { NoticeGlyph } from "./parts";
import { burstText, whenLabel, type Burst } from "./noticeModel";

/** Aviso na tela de venda aprovada ou Pix gerado. Várias seguidas viram um aviso só, com o total. */
export function SaleToast({ burst, onOpen, onClose }: { burst: Burst; onOpen: (href: string) => void; onClose: () => void }) {
  const { hidden } = usePrivacyMode();
  const t = burstText(burst);
  const sale = burst.kind === "sale";
  const multi = burst.items.length > 1;
  return (
    <div
      className={cn(
        "relative w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-[18px] border bg-card p-4 text-foreground [filter:drop-shadow(0_16px_28px_rgb(15_23_42/0.16))]",
        sale ? "border-success/35" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <NoticeGlyph icon={sale ? "sale" : "pix"} tone={sale ? "success" : "info"} />
        <div className="min-w-0 flex-1 pr-6">
          <p className="text-[14px] font-bold leading-tight">{t.title}</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{whenLabel(new Date(burst.startedAt).toISOString())}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="absolute right-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Fechar aviso"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3">
        <p className="text-[12.5px] font-medium text-muted-foreground">{t.caption}</p>
        <Money value={burst.total} hidden={hidden} className={cn("mt-0.5 block text-[28px] font-extrabold leading-none tracking-[-0.03em]", sale && "text-success")} />
        {t.line && <p className="mt-2 truncate text-[13.5px] font-semibold text-foreground" title={t.line}>{t.line}</p>}
        {t.sub && !hidden && <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{t.sub}</p>}
      </div>

      <button type="button" onClick={() => onOpen(t.href)} className="vp-ghost mt-3.5 !h-9 w-full justify-center text-[13px]">
        {multi ? "Ver as vendas" : sale ? "Ver a venda" : "Ver a cobrança"}
      </button>
    </div>
  );
}
