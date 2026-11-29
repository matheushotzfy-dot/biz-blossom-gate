import { CreditCard, FileText, QrCode, type LucideIcon } from "lucide-react";
import { Money } from "@/components/home/Money";
import { cn } from "@/lib/utils";
import type { DashboardBucket, DashboardStats } from "@/hooks/useQueryData";
import type { SalesPoint } from "@/components/home/RevenueChart";

/**
 * Resumo do período em Vendas: o faturamento líquido com o ritmo do período (uma barra por hora, dia ou mês),
 * três números de apoio e a aprovação separada por forma de pagamento. Tudo vem do mesmo agregado do servidor
 * (`get_seller_dashboard_stats`); nada é calculado em cima da lista paginada.
 */
export interface SalesOverviewProps {
  stats: DashboardStats | undefined;
  /** A série do período já com todos os intervalos (`buildSeries`). */
  points: SalesPoint[];
  bucket: DashboardBucket;
  hidden: boolean;
}

const pct = (part: number, total: number) => (total > 0 ? (part / total) * 100 : 0);
const pctText = (v: number) => `${v.toFixed(1).replace(".", ",").replace(",0", "")}%`;
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "2 a mais que no período anterior", "3 a menos…" ou "igual ao período anterior". */
export function deltaText(current: number, previous: number): string {
  const d = current - previous;
  if (d === 0) return "igual ao período anterior";
  if (previous === 0) return "nenhuma no período anterior";
  const n = Math.abs(d).toLocaleString("pt-BR");
  return `${n} a ${d > 0 ? "mais" : "menos"} que no período anterior`;
}

const UNIT: Record<DashboardBucket, string> = { hour: "por hora", day: "por dia", month: "por mês" };

/** Rótulo de um ponto nas pontas e na legenda: o mês leva o ano ("nov 2026"), porque um período longo repete o mês. */
export function pointLabel(point: SalesPoint, bucket: DashboardBucket): string {
  if (bucket !== "month") return point.label;
  return new Date(point.key).toLocaleDateString("pt-BR", { month: "short", year: "numeric" }).replace(".", "").replace(" de ", " ");
}

function Rhythm({ points, bucket, hidden }: { points: SalesPoint[]; bucket: DashboardBucket; hidden: boolean }) {
  const max = Math.max(0, ...points.map((s) => s.revenue));
  const peak = points.find((s) => s.revenue === max && max > 0);
  if (hidden || max === 0 || points.length < 2) {
    return (
      <div className="mt-6 flex flex-1 flex-col justify-end">
        <div className="flex h-[72px] items-end" aria-hidden><span className="block h-px w-full bg-border" /></div>
        <p className="mt-2 text-[12.5px] text-muted-foreground">{hidden ? "O ritmo do período fica escondido junto com os valores." : "Sem venda paga neste período."}</p>
      </div>
    );
  }
  return (
    <div className="mt-6 flex flex-1 flex-col justify-end">
      <div
        role="img"
        aria-label={`Vendas pagas ${UNIT[bucket]}. O maior valor foi ${brl(max)}${peak ? `, em ${pointLabel(peak, bucket)}` : ""}.`}
        className={cn("flex h-[72px] min-h-[72px] flex-1 items-end lg:max-h-[150px]", points.length > 40 ? "gap-px" : "gap-[3px]")}
      >
        {points.map((s) => (
          <span
            key={s.key}
            title={`${s.full}: ${brl(s.revenue)}`}
            className={cn("min-w-0 flex-1 rounded-t-[3px]", s.revenue === 0 ? "bg-border" : s.revenue === max ? "bg-primary" : "bg-primary/35")}
            style={{ height: s.revenue === 0 ? 2 : `${Math.max(6, (s.revenue / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-2 flex justify-between gap-3 text-[12.5px] tabular-nums text-muted-foreground">
        <span>{pointLabel(points[0], bucket)}</span>
        <span className="truncate">Vendas pagas {UNIT[bucket]}{peak ? `, maior em ${pointLabel(peak, bucket)}` : ""}</span>
        <span>{pointLabel(points[points.length - 1], bucket)}</span>
      </div>
    </div>
  );
}

function Side({ label, value, sub, loading }: { label: string; value: React.ReactNode; sub: string; loading: boolean }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 bg-card px-5 py-4 sm:px-7 lg:block lg:px-6 lg:py-5">
      <dt className="min-w-0">
        <span className="block text-[13.5px] font-medium text-foreground lg:text-muted-foreground">{label}</span>
        <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground lg:hidden">{sub}</span>
      </dt>
      <dd className="shrink-0 text-right lg:mt-2 lg:text-left">
        {loading ? <span className="vp-skel block h-7 w-24" /> : <span className="vp-num block text-[22px] font-extrabold leading-none tracking-[-0.04em] text-foreground lg:truncate lg:text-[26px]">{value}</span>}
        <span className="mt-2 hidden text-[13px] leading-snug text-muted-foreground lg:block">{sub}</span>
      </dd>
    </div>
  );
}

function MethodRow({ icon: Icon, label, approved, total, hidden }: { icon: LucideIcon; label: string; approved: number; total: number; hidden: boolean }) {
  const rate = pct(approved, total);
  return (
    <li className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-foreground"><Icon className="h-4 w-4 text-muted-foreground" aria-hidden />{label}</span>
        <span className="vp-num text-[15px] font-extrabold text-foreground">{hidden ? "••••" : pctText(rate)}</span>
      </div>
      <span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {!hidden && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, rate)}%` }} />}
      </span>
      <p className="mt-2 text-[12.5px] text-muted-foreground">
        {hidden ? "••••" : `${approved.toLocaleString("pt-BR")} de ${total.toLocaleString("pt-BR")} ${total === 1 ? "cobrança paga" : "cobranças pagas"}`}
      </p>
    </li>
  );
}

export function SalesOverview({ stats, points, bucket, hidden }: SalesOverviewProps) {
  const cur = stats?.current;
  const loading = !cur;
  const approved = Number(cur?.approved_count ?? 0);
  const total = Number(cur?.total_count ?? 0);
  const net = Number(cur?.net_revenue ?? 0);
  const gross = Number(cur?.revenue ?? 0);
  const customers = Number(cur?.unique_customers ?? 0);
  const previous = Number(stats?.previous?.approved_count ?? 0);
  const mask = (v: string) => (hidden ? "••••" : v);
  // Só entra a forma de pagamento que teve cobrança no período: conta sem boleto não ganha uma linha vazia.
  const methods = [
    { icon: QrCode, label: "Pix", approved: Number(cur?.pix_approved ?? 0), total: Number(cur?.pix_total ?? 0) },
    { icon: CreditCard, label: "Cartão", approved: Number(cur?.card_approved ?? 0), total: Number(cur?.card_total ?? 0) },
    { icon: FileText, label: "Boleto", approved: Number(cur?.boleto_approved ?? 0), total: Number(cur?.boleto_total ?? 0) },
  ].filter((m) => m.total > 0);

  return (
    <section className="vp-sheet overflow-hidden" aria-label="Resumo do período">
      <div className="grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col px-5 py-6 sm:px-7 sm:py-7">
          <p className="text-[13.5px] font-medium text-muted-foreground">Faturamento líquido</p>
          {loading ? (
            <span className="vp-skel mt-3 block h-11 w-52" />
          ) : (
            <p className="mt-2.5">
              {hidden
                ? <span className="vp-num vp-green-ink text-[38px] font-extrabold leading-none tracking-[-0.045em] sm:text-[44px]">R$ ••••</span>
                : <Money value={net} className="vp-green-ink text-[38px] font-extrabold leading-none tracking-[-0.045em] sm:text-[44px]" centsClassName="opacity-70" />}
            </p>
          )}
          <p className="mt-2.5 text-[13.5px] leading-snug text-muted-foreground">
            Depois das taxas{!loading && !hidden && gross > 0 ? `. Os clientes pagaram ${brl(gross)}.` : "."}
          </p>
          {loading ? <span className="vp-skel mt-6 block h-[72px]" /> : <Rhythm points={points} bucket={bucket} hidden={hidden} />}
        </div>

        <dl className="grid grid-cols-[minmax(0,1fr)] gap-px border-t border-border bg-border lg:border-l lg:border-t-0">
          <Side label="Vendas pagas" loading={loading} value={mask(approved.toLocaleString("pt-BR"))}
            sub={hidden ? "••••" : `de ${total.toLocaleString("pt-BR")} ${total === 1 ? "tentativa" : "tentativas"}, ${deltaText(approved, previous)}`} />
          <Side label="Ticket médio" loading={loading} value={hidden ? "R$ ••••" : <Money value={approved > 0 ? net / approved : 0} centsClassName="opacity-70" />} sub="Líquido por venda paga" />
          <Side label="Clientes" loading={loading} value={mask(customers.toLocaleString("pt-BR"))} sub={customers === 1 ? "Pessoa que comprou no período" : "Pessoas que compraram no período"} />
        </dl>
      </div>

      <div className="border-t border-border px-5 py-5 sm:px-7 sm:py-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-[14.5px] font-bold text-foreground">Aprovação por forma de pagamento</h3>
          {!loading && total > 0 && <p className="text-[13px] text-muted-foreground">{hidden ? "••••" : `${pctText(pct(approved, total))} no geral`}</p>}
        </div>
        {loading ? (
          <span className="vp-skel mt-4 block h-14" />
        ) : methods.length === 0 ? (
          <p className="mt-2 text-[13.5px] text-muted-foreground">Nenhuma cobrança foi gerada neste período.</p>
        ) : (
          <ul className={cn("mt-4 grid gap-x-10 gap-y-5", methods.length === 3 ? "sm:grid-cols-[repeat(3,minmax(0,1fr))]" : methods.length === 2 ? "sm:grid-cols-[repeat(2,minmax(0,1fr))]" : "sm:max-w-[420px]")}>
            {methods.map((m) => <MethodRow key={m.label} {...m} hidden={hidden} />)}
          </ul>
        )}
      </div>
    </section>
  );
}
