import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, ShieldAlert, Wallet, TrendingUp, RotateCcw, ArrowDownToLine } from "lucide-react";
import { cn } from "@/lib/utils";
import "./sellerSheet.css";
import { brl, type Seller360 } from "./types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SellerAcquirersSection, SellerRewardsSection, SellerTransactionsSection, SellerWithdrawalsSection } from "./SellerDetailSections";
import { SellerNotesSection } from "@/features/admin-tools/SellerNotesSection";

interface Seller360PanelProps {
  userId: string;
  onChanged?: () => void;
}

const RISK_TONE: Record<Seller360["risk_level"], string> = { low: "success", medium: "warning", high: "destructive" };
const pct = (n: number) => `${Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
/** Valor zerado fica apagado; valor com conteúdo nunca. */
const quiet = (n: number) => (Number(n) ? undefined : "muted" as const);
const RISK_LABEL: Record<Seller360["risk_level"], string> = { low: "Risco baixo", medium: "Risco médio", high: "Risco alto" };

function Headline({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" }) {
  return (
    <div className="s360-head-cell">
      <p className="s360-label">{label}</p>
      <p className={cn("s360-big", tone === "danger" && "text-destructive")}>{value}</p>
      {sub && <p className="s360-sub">{sub}</p>}
    </div>
  );
}

function Row({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" | "muted" }) {
  return (
    <div className="s360-row">
      <dt>{label}{sub && <span>{sub}</span>}</dt>
      <dd className={cn(tone === "danger" && "text-destructive", tone === "muted" && "text-muted-foreground")}>{value}</dd>
    </div>
  );
}

function Section({ icon: Icon, title, children }: { icon: typeof Wallet; title: string; children: React.ReactNode }) {
  return (
    <section className="s360-card">
      <h4 className="s360-card-title"><Icon className="h-4 w-4 text-muted-foreground" />{title}</h4>
      <dl>{children}</dl>
    </section>
  );
}

/** Complete one-screen view of a seller: balances, sales, disputes, withdrawals, risk and balance actions. */
/** Números consolidados do seller (`get_seller_360`), com a mesma chave para a ficha e para este painel. */
export function useSeller360(userId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["seller-360", user?.id, userId], enabled: Boolean(user) && !!userId, staleTime: 30000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc("get_seller_360", { _user_id: userId as string }).abortSignal(signal);
      if (error || !data) throw new Error("Não foi possível carregar a visão do seller");
      return data as unknown as Seller360;
    },
  });
}

export function Seller360Panel({ userId, onChanged }: Seller360PanelProps) {
  const query = useSeller360(userId);
  const load = useCallback(() => query.refetch(), [query.refetch]);
  const data = query.data;
  if (query.isError) return <div role="alert" className="space-y-3 border border-destructive/30 p-4 text-sm text-destructive">Não foi possível carregar a visão do seller.<Button variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>;
  if (!data) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" /></div>;

  const { balance: b, sales: s, disputes: d, withdrawals: w } = data;
  const ticket = s.approved_count > 0 ? s.approved_amount / s.approved_count : 0;

  return (
    <div className="s360">
      <div className="s360-head">
        <Headline label="Disponível para saque" value={brl(b.available)} tone={b.available < 0 ? "danger" : undefined} sub={b.pending_withdrawals > 0 ? `${brl(b.pending_withdrawals)} em saques pendentes` : "Nenhum saque pendente"} />
        <Headline label="Faturamento aprovado" value={brl(s.approved_amount)} sub={`${s.approved_count} ${s.approved_count === 1 ? "venda" : "vendas"}, ticket médio de ${brl(ticket)}`} />
        <Headline label="Últimos 30 dias" value={brl(s.last_30d_amount)} sub={s.last_sale_at ? `Última venda em ${new Date(s.last_sale_at).toLocaleDateString("pt-BR")}` : "Ainda sem venda"} />
        <div className="s360-head-cell s360-risk" data-tone={RISK_TONE[data.risk_level]}>
          <p className="s360-label"><ShieldAlert className="h-3.5 w-3.5" />{RISK_LABEL[data.risk_level]}</p>
          <p className="s360-big">{data.risk_score}<span> de 100</span></p>
          <div className="s360-meter" role="img" aria-label={`Pontuação de risco ${data.risk_score} de 100`}><i style={{ width: `${Math.max(0, Math.min(100, data.risk_score))}%` }} /></div>
          <p className="s360-sub">Conta com {data.account_age_days} {data.account_age_days === 1 ? "dia" : "dias"}</p>
        </div>
      </div>

      {data.chargeback_rate > 1 && (
        <p className="s360-alert" role="status">Chargeback e MED em {pct(data.chargeback_rate)}, acima do limite de 1%.</p>
      )}

      <div className="s360-cards">
        <Section icon={Wallet} title="Saldo">
          <Row label="Bloqueado em disputas" value={brl(b.held_disputes)} tone={b.held_disputes > 0 ? "danger" : "muted"} />
          <Row label="Reserva retida" value={brl(b.retained)} tone={quiet(b.retained)} />
          <Row label="Saques pendentes" value={brl(b.pending_withdrawals)} tone={quiet(b.pending_withdrawals)} />
          <Row label="Saldo negativo" sub={b.negative < 0 ? "Saques travados até quitar" : undefined} value={brl(b.negative)} tone={b.negative < 0 ? "danger" : "muted"} />
          <Row label="Livro-caixa" value={brl(b.ledger)} tone={quiet(b.ledger)} />
        </Section>

        <Section icon={TrendingUp} title="Vendas">
          <Row label="Líquido do seller" value={brl(s.net_amount)} />
          <Row label="Taxas da plataforma" value={brl(s.fees_amount)} />
          <Row label="Ticket médio" value={brl(ticket)} />
          <Row label="Tentativas no total" value={String(s.total_count ?? 0)} tone={quiet(s.total_count ?? 0)} />
          <Row label="Última venda" value={s.last_sale_at ? new Date(s.last_sale_at).toLocaleDateString("pt-BR") : "—"} tone={s.last_sale_at ? undefined : "muted"} />
        </Section>

        <Section icon={RotateCcw} title="Reembolsos e disputas">
          <Row label="Reembolsado" sub={`${s.refunded_count} ${s.refunded_count === 1 ? "venda" : "vendas"}`} value={brl(s.refunded_amount)} tone={quiet(s.refunded_amount)} />
          <Row label="Taxa de reembolso" value={pct(data.refund_rate)} tone={quiet(data.refund_rate)} />
          <Row label="Chargeback e MED" value={pct(data.chargeback_rate)} tone={data.chargeback_rate > 1 ? "danger" : quiet(data.chargeback_rate)} />
          <Row label="Disputas abertas" value={String(d.open)} tone={d.open > 0 ? "danger" : "muted"} />
          <Row label="Ganhas e perdidas" sub={`${d.total} no total`} value={`${d.won} e ${d.lost}`} />
        </Section>

        <Section icon={ArrowDownToLine} title="Saques">
          <Row label="Pagos" sub={`${w.count} ${w.count === 1 ? "pedido" : "pedidos"}`} value={brl(w.paid)} />
          <Row label="Pendentes" value={brl(w.pending)} tone={quiet(w.pending)} />
          <Row label="Recusados" value={String(w.rejected_count)} tone={quiet(w.rejected_count)} />
        </Section>
      </div>

      <Tabs defaultValue="tx">
        <TabsList className="sd-pills">
          <TabsTrigger value="tx">Transações</TabsTrigger>
          <TabsTrigger value="wd">Saques</TabsTrigger>
          <TabsTrigger value="acq">Adquirentes</TabsTrigger>
          <TabsTrigger value="rw">Premiações</TabsTrigger>
          <TabsTrigger value="notes">Notas</TabsTrigger>
        </TabsList>
        <TabsContent value="tx" className="mt-3"><SellerTransactionsSection key={userId} userId={userId} /></TabsContent>
        <TabsContent value="wd" className="mt-3"><SellerWithdrawalsSection key={userId} userId={userId} onChanged={() => { void load(); onChanged?.(); }} /></TabsContent>
        <TabsContent value="acq" className="mt-3"><SellerAcquirersSection userId={userId} /></TabsContent>
        <TabsContent value="rw" className="mt-3"><SellerRewardsSection userId={userId} /></TabsContent>
        <TabsContent value="notes" className="mt-3"><SellerNotesSection key={userId} userId={userId} /></TabsContent>
      </Tabs>
    </div>
  );
}
