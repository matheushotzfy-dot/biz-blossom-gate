import { usePlatformScope } from "./scope";
import { ChevronRight, BadgeCheck, CreditCard, Hourglass } from "lucide-react";
import { AdminButton, AdminPage, EmptyState, Section, Stat, StatRow } from "@/features/admin-ui";
import { waitingLabel } from "@/features/kyc/kycReviewModel";
import { ROLE_LABEL, greeting, int, money, type Portfolio, type SectionId } from "./staffPanelModel";

/** "2 reembolsos"; zero some da frase. */
const plural = (n: number, one: string, many: string) => (n <= 0 ? "" : `${int(n)} ${n === 1 ? one : many}`);
const day = (d: Date) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

/** Início do painel da equipe: números da carteira no período, verificações esperando e os sellers que mais venderam. */
export function PortfolioSection({ data, loading, range, onOpenSeller, onGo, name = null }: {
  data: Portfolio | null;
  loading: boolean;
  range: { from: Date; to: Date };
  onOpenSeller: (id: string) => void;
  onGo: (id: SectionId) => void;
  /** Primeiro nome de quem entrou; com ele o título vira a saudação ("Boa tarde, Victor"). */
  name?: string | null;
}) {
  const platform = usePlatformScope();
  const m = data?.metrics;
  const pending = loading ? "Carregando…" : "Indisponível";
  const v = (n: number | undefined, f: (x: number) => string = int) => (n === undefined ? "—" : f(n));
  const risk = m ? m.refunds + m.chargebacks + m.med : 0;
  const canReview = !!data && (data.flags.approveKyc || data.flags.rejectKyc);
  const top = (data?.sellers ?? []).filter((s) => s.sales > 0).slice(0, 5);

  return (
    <AdminPage
        title={name ? `${greeting()}, ${name}` : platform ? "Visão geral" : "Sua carteira"}
        description={platform ? `Todos os sellers da plataforma e o que fizeram de ${day(range.from)} a ${day(range.to)}. O que você pode abrir e fazer depende das permissões que o dono marcou para você.` : `Sellers ligados a você e o que fizeram de ${day(range.from)} a ${day(range.to)}. Só conta o que aconteceu depois que cada seller entrou na sua carteira.`}
        badge={data ? { tone: "neutral", label: ROLE_LABEL[data.role] } : null}
      >
      <StatRow cols={4}>
        <Stat label="Sellers" value={v(m?.sellers)} hint={m ? (m.kycPending > 0 ? `${int(m.kycPending)} esperando verificação` : platform ? "Contas na plataforma" : "Todos na carteira") : pending} onClick={data ? () => onGo("sellers") : undefined} actionLabel="Abrir sellers" />
        <Stat label="Vendas pagas" value={v(m?.sales)} hint={m ? (m.sales > 0 ? `Ticket médio ${money(m.ticket)}` : "Nenhuma no período") : pending} onClick={data?.flags.viewTransactions ? () => onGo("vendas") : undefined} actionLabel="Abrir vendas" />
        <Stat label="Volume pago" value={v(m?.volume, money)} hint={m ? "Valor bruto das vendas pagas" : pending} />
        <Stat label="Contestações" value={v(m ? risk : undefined)} tone={risk > 0 ? "warn" : "neutral"}
          hint={m ? (risk > 0 ? [plural(m.refunds, "reembolso", "reembolsos"), plural(m.chargebacks, "chargeback", "chargebacks"), plural(m.med, "MED", "MED")].filter(Boolean).join(", ") : "Nenhuma no período") : pending} />
      </StatRow>

      <div className="au-split" data-even="true">
        <Section boxed title="Verificações esperando" count={data && data.kycQueue.length > 0 ? int(data.kycQueue.length) : undefined}
          description={canReview ? `Sellers${platform ? "" : " da carteira"} que enviaram documentos. Abra para conferir e decidir.` : `Sellers${platform ? "" : " da carteira"} que enviaram documentos. Quem decide é o dono, a não ser que ele libere a verificação para você.`}>
          {!data ? (
            <p className="py-6 text-[13px] text-muted-foreground">{pending}</p>
          ) : data.kycQueue.length === 0 ? (
            <EmptyState icon={BadgeCheck} title="Nenhuma verificação esperando" text={platform ? "Quando um seller enviar os documentos, ele aparece aqui." : "Quando um seller da carteira enviar os documentos, ele aparece aqui."} />
          ) : (
            <ul className="m-0 p-0" style={{ listStyle: "none" }}>
              {data.kycQueue.map((k, i) => (
                <li key={k.id} style={i > 0 ? { borderTop: "1px solid var(--au-line)" } : undefined}>
                  <button type="button" onClick={() => onOpenSeller(k.id)} className="flex min-h-[52px] w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left hover:bg-muted/50">
                    <Hourglass className="h-4 w-4 shrink-0 text-warning" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold text-foreground">{k.name}</span>
                      <span className="block truncate text-[12.5px] text-muted-foreground">{k.email ?? "Sem e-mail"}</span>
                    </span>
                    <span className="shrink-0 text-[12.5px] text-muted-foreground">{k.submittedAt ? `enviado ${waitingLabel(k.submittedAt)}` : "em análise"}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section boxed title="Quem mais vendeu" description={platform ? "Volume pago no período, entre todos os sellers." : "Volume pago no período, entre os sellers da carteira."}
          action={data ? <AdminButton size="sm" variant="quiet" onClick={() => onGo("sellers")}>Ver todos os sellers</AdminButton> : undefined}>
          {!data ? (
            <p className="py-6 text-[13px] text-muted-foreground">{pending}</p>
          ) : top.length === 0 ? (
            <EmptyState icon={CreditCard} title="Sem vendas pagas no período" text={data.metrics.sellers === 0 ? (platform ? "Ainda não há sellers cadastrados." : "Sua carteira ainda não tem sellers. O dono é quem liga sellers a você.") : "Troque o período no topo para ver outros dias."} />
          ) : (
            <ol className="m-0 space-y-1 p-0" style={{ listStyle: "none" }}>
              {top.map((s, i) => (
                <li key={s.id}>
                  <button type="button" onClick={() => onOpenSeller(s.id)} className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left hover:bg-muted/50">
                    <span className="w-5 shrink-0 text-center text-[13px] font-semibold tabular-nums text-muted-foreground">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-foreground">{s.name}</span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[14px] font-semibold tabular-nums text-foreground">{money(s.volume)}</span>
                      <span className="block text-[12px] tabular-nums text-muted-foreground">{int(s.sales)} {s.sales === 1 ? "venda" : "vendas"}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>

      {data?.role === "manager" && (
        <Section boxed title="Sua comissão" description={data.commissionPct !== null ? `${data.commissionPct.toLocaleString("pt-BR")}% da taxa das vendas pagas da carteira.` : "O dono ainda não definiu o seu percentual de comissão."}
          action={<AdminButton size="sm" variant="quiet" onClick={() => onGo("comissao")}>Abrir comissão</AdminButton>}>
          <dl className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-3">
            <div><dt className="text-[12.5px] text-muted-foreground">Disponível</dt><dd className="mt-1 text-[22px] font-bold tabular-nums text-foreground">{money(data.metrics.commissionBalance)}</dd></div>
            <div><dt className="text-[12.5px] text-muted-foreground">Gerada no período</dt><dd className="mt-1 text-[22px] font-bold tabular-nums text-foreground">{money(data.metrics.commissionGenerated)}</dd></div>
            <div><dt className="text-[12.5px] text-muted-foreground">Estornada no período</dt><dd className="mt-1 text-[22px] font-bold tabular-nums text-foreground">{money(data.metrics.commissionReversed)}</dd></div>
          </dl>
        </Section>
      )}
    </AdminPage>
  );
}
