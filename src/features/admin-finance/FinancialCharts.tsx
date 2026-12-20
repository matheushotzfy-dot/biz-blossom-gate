import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { ErrorState, Section, Segmented, SkeletonRows, money } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { dayLabel, type Series } from "./financialMetricsModel";
import { rpcErrorMessage } from "./types";

/** Série por dia e os 10 maiores sellers do mesmo filtro (`get_financial_series`). */
export function useFinancialSeries(from: string, to: string, seller?: string, acquirer?: string, enabled = true) {
  return useQuery({
    queryKey: ["fin-series", from, to, seller, acquirer], staleTime: 30_000, enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_financial_series", { _from: from, _to: to, _seller: seller || undefined, _acquirer: acquirer || undefined });
      if (error) throw new Error(rpcErrorMessage(error));
      return data as unknown as Series;
    },
  });
}

type Measure = "entradas" | "taxas";
const NAMES: Record<Measure, string> = { entradas: "Entradas", taxas: "Taxas" };
const INK = "hsl(var(--foreground))";
const SOFT = "hsl(var(--muted-foreground))";
const AXIS = { fontSize: 12, stroke: SOFT, tickLine: false, axisLine: false } as const;
const compact = (v: number) => v.toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

interface TipProps { active?: boolean; payload?: Array<{ payload?: Record<string, unknown> }> }
function Tip({ active, payload }: TipProps) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload ?? {};
  return (
    <div className="au-tip">
      <p>{dayLabel(String(row.day ?? ""))}</p>
      <p><span>Entradas</span><b>{money(Number(row.entradas ?? 0))}</b></p>
      <p><span>Taxas</span><b>{money(Number(row.taxas ?? 0))}</b></p>
    </div>
  );
}

/**
 * Um gráfico, uma medida por vez (Entradas ou Taxas), em tinta. Saques e reembolsos saíram do gráfico: o "Saídas"
 * antigo somava tipos de lançamento que não existem e contava saque com outra regra que os números (bug 13).
 */
export function FinancialChart({ q }: { q: ReturnType<typeof useFinancialSeries> }) {
  const [measure, setMeasure] = useState<Measure>("entradas");
  const days = q.data?.days ?? [];
  const rows = days.map((d) => ({ ...d, label: `${d.day.slice(8, 10)}/${d.day.slice(5, 7)}` }));
  const empty = rows.every((r) => Number(r[measure]) === 0);
  return (
    <Section boxed title={`${NAMES[measure]} por dia`}
      description={rows.length > 0 ? `${dayLabel(rows[0].day)} a ${dayLabel(rows[rows.length - 1].day)}.` : undefined}
      action={<Segmented<Measure> label="Medida do gráfico" value={measure} onChange={setMeasure} options={[{ value: "entradas", label: "Entradas" }, { value: "taxas", label: "Taxas" }]} />}>
      {q.isError ? <ErrorState title="Não foi possível carregar o gráfico." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
        : q.isPending ? <SkeletonRows rows={4} label="Carregando o gráfico" />
          : (
            <div className="au-chart" role="img" aria-label={`${NAMES[measure]} por dia${empty ? ", sem movimento" : ""}`}>
              {empty ? <p className="au-empty-text" style={{ paddingTop: 110, textAlign: "center" }}>Sem {measure === "entradas" ? "entradas" : "taxas"} no período.</p> : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={rows} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="label" minTickGap={28} {...AXIS} />
                    <YAxis width={48} tickFormatter={compact} {...AXIS} />
                    <Tooltip content={<Tip />} cursor={{ stroke: SOFT, strokeDasharray: "3 3" }} />
                    <Area type="monotone" dataKey={measure} stroke={INK} strokeWidth={2} fill={INK} fillOpacity={0.06} dot={rows.length <= 3 ? { r: 4, fill: INK, strokeWidth: 0 } : false}
                      activeDot={{ r: 5, fill: INK, stroke: "hsl(var(--card))", strokeWidth: 2 }} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          )}
    </Section>
  );
}
