import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { EmptyState, Notice, Stat, StatRow, count, money, percent } from "@/features/admin-ui";
import { dateKey, overviewSchema, ratio, type OverviewMetrics } from "./overviewModel";

/**
 * Números da Visão geral. Uma consulta só (`get_admin_overview_metrics`, dias de São Paulo, só venda real)
 * alimenta a faixa de números, o gráfico e as formas de pagamento. Quem refaz é o "Atualizar" da casca
 * (ele relê as consultas abertas) e a releitura de 2 em 2 minutos com a aba visível.
 */
export function useOverviewMetrics(dateRange?: { from: Date; to: Date }) {
  const { user } = useAuth();
  const from = dateKey(dateRange?.from ?? new Date());
  const to = dateKey(dateRange?.to ?? new Date());
  return useQuery({
    queryKey: ["admin-overview-metrics", user?.id, from, to],
    enabled: Boolean(user),
    staleTime: 30_000,
    refetchInterval: 120_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_overview_metrics" as never, { _from: from, _to: to } as never);
      if (error) throw error;
      return overviewSchema.parse(data);
    },
  });
}

export const METHOD_NAME: Record<string, string> = { pix: "Pix", credit_card: "Cartão", card: "Cartão", boleto: "Boleto", other: "Outros" };
export const methodName = (m: string) => METHOD_NAME[m] ?? "Outros";

export interface AdminOverviewMetricsProps {
  query: ReturnType<typeof useOverviewMetrics>;
  onNavigate?: (tab: string) => void;
}

/** Quatro números do período: total em tinta, cor só quando sinaliza (resultado negativo). */
export function AdminOverviewMetrics({ query, onNavigate }: AdminOverviewMetricsProps) {
  if (query.isError) {
    return <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void query.refetch(), busy: query.isFetching }}>Não foi possível carregar os números deste período.</Notice>;
  }
  const s = query.data?.summary;
  const wait = "Carregando";
  const nav = (tab: string) => (onNavigate ? () => onNavigate(tab) : undefined);
  return (
    <StatRow cols={4} label="Números do período">
      <Stat label="Volume pago" value={s ? money(s.gross) : "—"} hint={s ? `${count(s.sales)} ${s.sales === 1 ? "venda paga" : "vendas pagas"}` : wait} onClick={nav("transactions")} actionLabel="Abrir Transações" />
      <Stat label="Conversão" value={s ? percent(ratio(s.sales, s.attempts)) : "—"} hint={s ? `${count(s.sales)} pagas de ${count(s.attempts)} tentativas` : wait} onClick={nav("transactions")} actionLabel="Abrir Transações" />
      <Stat label="Resultado de taxas" value={s ? money(s.profit) : "—"} hint={s ? "Taxas menos o custo da adquirente" : wait} tone={s && s.profit < 0 ? "bad" : "neutral"} onClick={nav("fin-metrics")} actionLabel="Abrir Métricas financeiras" />
      <Stat label="Ticket médio" value={s ? money(s.sales > 0 ? s.gross / s.sales : 0) : "—"} hint={s ? "Por venda paga" : wait} />
    </StatRow>
  );
}

/** Aprovação por forma de pagamento: barra em tinta, percentual, "N de M pagas" e o valor. */
export function PaymentMethods({ methods }: { methods: OverviewMetrics["methods"] }) {
  if (methods.length === 0) return <EmptyState title="Nenhuma cobrança neste período" text="As formas de pagamento aparecem aqui quando houver venda real." />;
  return (
    <div className="au-bars-box"><ul className="au-bars">
      {methods.map((m) => {
        const rate = ratio(m.sales, m.total);
        return (
          <li key={m.method}>
            <span className="au-bars-name">{methodName(m.method)}</span>
            <span className="au-bars-track" role="img" aria-label={`${percent(rate)} de aprovação`}><i style={{ width: `${Math.max(0, Math.min(100, rate))}%` }} /></span>
            <span className="au-bars-rate">{percent(rate)}</span>
            <span className="au-bars-note"><span>{count(m.sales)} de {count(m.total)} pagas</span><span>{money(m.gross)}</span></span>
          </li>
        );
      })}
    </ul></div>
  );
}
