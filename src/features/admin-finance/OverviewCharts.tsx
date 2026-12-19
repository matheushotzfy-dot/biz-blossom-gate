import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Section, Segmented, count, money } from "@/features/admin-ui";
import type { OverviewMetrics } from "./overviewModel";

/**
 * Gráficos do período no desenho do kit: uma série por gráfico em tinta (o verde fica para ação e resultado),
 * linha de 2px, grade discreta, balão ao passar o mouse. Com um dia só o gráfico é por hora (uma área de um
 * ponto não desenha nada).
 */
type Metric = "gross" | "sales" | "profit";
const METRICS: { value: Metric; label: string }[] = [{ value: "gross", label: "Volume" }, { value: "sales", label: "Vendas" }, { value: "profit", label: "Resultado" }];
const NAMES: Record<string, string> = { gross: "Volume pago", sales: "Vendas pagas", profit: "Resultado de taxas", fees: "Taxas arrecadadas", acquirer: "Custo da adquirente" };
const compact = (v: number) => v.toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const fmt = (key: string, v: unknown) => (key === "sales" ? count(Number(v ?? 0)) : money(Number(v ?? 0)));

const INK = "hsl(var(--foreground))";
const SOFT = "hsl(var(--muted-foreground))";
const GRID = "hsl(var(--border))";
const GOOD = "hsl(var(--success))";
const AXIS = { fontSize: 12, stroke: SOFT, tickLine: false, axisLine: false } as const;

interface TipProps { active?: boolean; label?: string | number; payload?: Array<{ dataKey?: string | number; payload?: Record<string, unknown> }>; keys: string[]; hourly?: boolean }
function Tip({ active, payload, label, keys, hourly }: TipProps) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload ?? {};
  return (
    <div className="au-tip">
      <p>{hourly ? `${label}h às ${label}h59` : String(row.full ?? label)}</p>
      {keys.map((k) => <p key={k}><span>{NAMES[k]}</span><b>{fmt(k, row[k])}</b></p>)}
    </div>
  );
}

const dayRows = (data: OverviewMetrics) => data.daily.map((r) => ({ ...r, label: `${r.day.slice(8, 10)}/${r.day.slice(5, 7)}`, full: r.day.split("-").reverse().join("/") }));

/** Um gráfico com troca de medida: por dia, ou por hora quando o período é de um dia só. */
export function VolumeChart({ data, title }: { data: OverviewMetrics; title?: string }) {
  const [metric, setMetric] = useState<Metric>("gross");
  const daily = dayRows(data);
  const hourly = daily.length <= 1;
  const empty = (hourly ? data.hourly : daily).every((r) => Number(r[metric]) === 0);
  return (
    <Section boxed title={title ?? (hourly ? "Volume por hora" : "Volume por dia")}
      description={hourly ? "Horário de Brasília." : `${daily[0]?.full ?? ""} a ${daily[daily.length - 1]?.full ?? ""}.`}
      action={<Segmented<Metric> label="Medida do gráfico" value={metric} onChange={setMetric} options={METRICS} />}>
      <div className="au-chart" role="img" aria-label={`${NAMES[metric]} ${hourly ? "por hora" : "por dia"}${empty ? ", sem movimento" : ""}`}>
        <ResponsiveContainer width="100%" height="100%">
          {hourly ? (
            <BarChart data={data.hourly} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="0" />
              <XAxis dataKey="hour" tickFormatter={(h) => `${h}h`} interval={2} {...AXIS} />
              <YAxis width={48} tickFormatter={compact} allowDecimals={metric !== "sales"} {...AXIS} />
              <Tooltip content={<Tip keys={["gross", "sales", "profit"]} hourly />} cursor={{ fill: "hsl(var(--foreground) / .05)" }} />
              <Bar dataKey={metric} fill={INK} fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            </BarChart>
          ) : (
            <AreaChart data={daily} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="label" minTickGap={28} {...AXIS} />
              <YAxis width={48} tickFormatter={compact} allowDecimals={metric !== "sales"} {...AXIS} />
              <Tooltip content={<Tip keys={["gross", "sales", "profit"]} />} cursor={{ stroke: SOFT, strokeDasharray: "3 3" }} />
              <Area type="monotone" dataKey={metric} stroke={INK} strokeWidth={2} fill={INK} fillOpacity={0.06} dot={daily.length <= 3 ? { r: 4, fill: INK, strokeWidth: 0 } : false}
                activeDot={{ r: 5, fill: INK, stroke: "hsl(var(--card))", strokeWidth: 2 }} isAnimationActive={false} />
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </Section>
  );
}

/** Taxas, custo da adquirente e resultado por dia: três linhas, legenda com a cor ao lado de cada nome. */
export function FeesChart({ data }: { data: OverviewMetrics }) {
  const daily = dayRows(data);
  const lines = [
    { key: "fees", color: INK, dash: undefined },
    { key: "acquirer", color: SOFT, dash: "4 4" },
    { key: "profit", color: GOOD, dash: undefined },
  ];
  return (
    <Section boxed title="Taxas e custo da operação" description="Taxas arrecadadas menos o custo da adquirente dão o resultado.">
      <ul className="au-legend">{lines.map((l) => <li key={l.key}><i style={{ background: l.color }} />{NAMES[l.key]}</li>)}</ul>
      <div className="au-chart" style={{ height: 220 }} role="img" aria-label="Taxas, custo da adquirente e resultado por dia">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={daily} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" minTickGap={28} {...AXIS} />
            <YAxis width={48} tickFormatter={compact} {...AXIS} />
            <Tooltip content={<Tip keys={["fees", "acquirer", "profit"]} />} cursor={{ stroke: SOFT, strokeDasharray: "3 3" }} />
            {lines.map((l) => <Line key={l.key} type="monotone" dataKey={l.key} stroke={l.color} strokeWidth={2} strokeDasharray={l.dash} dot={daily.length <= 3 ? { r: 4, fill: l.color, strokeWidth: 0 } : false} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Section>
  );
}

/** Usado pelo Analytics: o pulso (por dia ou por hora) e, com mais de um dia, taxas e custo. */
export function OverviewCharts({ data }: { data: OverviewMetrics }) {
  const multiDay = data.daily.length > 1;
  return (
    <div className="au-split" data-even={multiDay ? "true" : undefined}>
      <VolumeChart data={data} />
      {multiDay ? <FeesChart data={data} /> : null}
    </div>
  );
}
