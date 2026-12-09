import { Suspense, lazy, type ReactNode } from "react";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";

// O pacote do gráfico começa a baixar junto com a tela (sem segurar o primeiro desenho dela).
const loadPlot = () => import("./RevenuePlot");
if (typeof window !== "undefined") void loadPlot().catch(() => undefined);
const RevenuePlot = lazy(loadPlot);

export interface SalesPoint { key: number; label: string; full: string; revenue: number; orders: number }
export type ChartBucket = "hour" | "day" | "month";

export interface RevenueChartProps {
  data: SalesPoint[];
  bucket: ChartBucket;
  hidden: boolean;
  loading: boolean;
  /** Chip de período (abre o seletor de datas). */
  action: ReactNode;
}

const PER: Record<ChartBucket, string> = { hour: "por hora", day: "por dia", month: "por mês" };

/**
 * Faturamento aprovado — título, subtítulo, chip de período e uma única área.
 * Os valores aparecem só no tooltip (decisão de produto: gráfico limpo, sem totais).
 */
export function RevenueChart(p: RevenueChartProps) {
  const reduced = usePrefersReducedMotion();
  const empty = !p.loading && p.data.every((d) => d.revenue === 0);
  const peakIdx = empty ? -1 : p.data.reduce((best, d, i) => (d.revenue > (p.data[best]?.revenue ?? 0) ? i : best), 0);
  const peak = peakIdx >= 0 ? p.data[peakIdx] : null;
  const flipLeft = peakIdx > p.data.length * 0.78;

  return (
    <section className="vp-sheet p-6 sm:p-7" aria-label="Faturamento aprovado">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-extrabold tracking-[-0.025em] text-foreground">Faturamento aprovado</h2>
          <p className="mt-0.5 text-[13.5px] text-muted-foreground">Vendas pagas {PER[p.bucket]}</p>
        </div>
        {p.action}
      </header>

      <div className="relative mt-6 h-[300px] sm:h-[330px]">
        {p.loading ? <div className="vp-skel h-full w-full" /> : (
          <Suspense fallback={<div className="vp-skel h-full w-full" />}>
            <RevenuePlot data={p.data} hidden={p.hidden} empty={empty} reduced={reduced} peak={peak} flipLeft={flipLeft} />
          </Suspense>
        )}

        {empty && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center pb-8">
            <div className="rounded-2xl border border-border bg-card/95 px-5 py-3.5 text-center shadow-[0_12px_32px_-18px_hsl(222_47%_11%/.35)]">
              <p className="text-[14px] font-bold text-foreground">Nenhuma venda aprovada neste período</p>
              <p className="mt-0.5 text-[12.5px] text-muted-foreground">Quando você vender, a curva aparece aqui.</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
