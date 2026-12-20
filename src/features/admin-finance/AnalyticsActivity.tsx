import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Section, Segmented, count, money } from "@/features/admin-ui";
import type { AnalyticsSummaryData } from "./analyticsModel";

const LABELS = { sales: "Vendas pagas", sellers: "Sellers vendendo", clients: "Clientes", registrations: "Novos cadastros" } as const;
type ActivityMetric = keyof typeof LABELS;
const OPTIONS: { value: ActivityMetric; label: string }[] = [
  { value: "sales", label: "Vendas" }, { value: "sellers", label: "Sellers" }, { value: "clients", label: "Clientes" }, { value: "registrations", label: "Cadastros" },
];
const INK = "hsl(var(--foreground))";
const AXIS = { fontSize: 12, stroke: "hsl(var(--muted-foreground))", tickLine: false, axisLine: false } as const;
type Row = AnalyticsSummaryData["daily"][number] & { label: string; full: string };

/** Atividade por dia (vendas pagas, horário de Brasília): uma série em tinta, troca de medida, balão com os quatro números e o volume. */
export function AnalyticsActivity({ daily }: { daily: AnalyticsSummaryData["daily"] }) {
  const [metric, setMetric] = useState<ActivityMetric>("sales");
  const data: Row[] = daily.map((r) => ({ ...r, label: `${r.day.slice(8, 10)}/${r.day.slice(5, 7)}`, full: r.day.split("-").reverse().join("/") }));
  const empty = data.every((r) => Number(r[metric]) === 0);
  return (
    <Section boxed title="Atividade por dia" description="Pelas vendas pagas, no horário de Brasília."
      action={<Segmented<ActivityMetric> label="Medida da atividade" value={metric} onChange={setMetric} options={OPTIONS} />}>
      <div className="au-chart" role="img" aria-label={`${LABELS[metric]} por dia${empty ? ", sem movimento" : ""}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis dataKey="label" minTickGap={28} {...AXIS} />
            <YAxis allowDecimals={false} width={40} {...AXIS} />
            <Tooltip cursor={{ fill: "hsl(var(--foreground) / .05)" }} content={({ active, payload }) => {
              const row = payload?.[0]?.payload as Row | undefined;
              if (!active || !row) return null;
              return (
                <div className="au-tip">
                  <p>{row.full}</p>
                  {(Object.keys(LABELS) as ActivityMetric[]).map((k) => <p key={k}><span>{LABELS[k]}</span><b>{count(row[k])}</b></p>)}
                  <p><span>Volume pago</span><b>{money(row.volume)}</b></p>
                </div>
              );
            }} />
            <Bar dataKey={metric} fill={INK} fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Section>
  );
}
