import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity } from "lucide-react";
import { EmptyState, Section, count } from "@/features/admin-ui";
import { bucketHourly, bucketSize, hourLabel, lastLabel, peakOf, type Overview } from "./abuseModel";
import "@/features/admin-antifraud/risk.css";

const INK = "hsl(var(--foreground))";
const SOFT = "hsl(var(--muted-foreground))";
const GRID = "hsl(var(--border))";
const AXIS = { fontSize: 12, stroke: SOFT, tickLine: false, axisLine: false } as const;

interface TipProps { active?: boolean; payload?: Array<{ payload?: { range?: string; count?: number } }> }
function Tip({ active, payload }: TipProps) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload ?? {};
  return <div className="au-tip"><p>{row.range}</p><p><span>Tentativas com erro</span><b>{count(row.count ?? 0)}</b></p></div>;
}

/**
 * Tentativas de login com erro ao longo da janela (horário de Brasília), em barras de 1, 3 ou 6 horas para caber
 * em qualquer largura. Só o login de sellers e alunos (`gated-login`) grava aqui.
 */
export function ActivityPanel({ o, hours }: { o: Overview; hours: number }) {
  const rows = bucketHourly(o.hourly, hours);
  const peak = peakOf(o.hourly);
  const size = bucketSize(hours);
  const title = size === 1 ? "Tentativas por hora" : `Tentativas a cada ${size} horas`;
  return (
    <Section boxed title={title}
      description={peak
        ? `Horário de Brasília. Hora mais movimentada: ${count(peak.count)} ${peak.count === 1 ? "tentativa" : "tentativas"} em ${hourLabel(peak.bucket)}. Só o login de sellers e alunos registra aqui.`
        : "Horário de Brasília. Só o login de sellers e alunos registra aqui."}>
      {o.total === 0 ? (
        <EmptyState icon={Activity} title="Nenhuma tentativa com erro" text={`Ninguém errou a senha no login de sellers e alunos ${lastLabel(hours)}.`} />
      ) : (
        <div className="rk-chart" role="img" aria-label={`${title}, ${rows[0]?.label ?? ""} até ${rows[rows.length - 1]?.label ?? ""}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="label" minTickGap={24} tickFormatter={(l: string) => (hours <= 24 ? l.slice(6) : l)} {...AXIS} />
              <YAxis width={40} allowDecimals={false} {...AXIS} />
              <Tooltip content={<Tip />} cursor={{ fill: "hsl(var(--foreground) / .05)" }} />
              <Bar dataKey="count" fill={INK} fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Section>
  );
}
