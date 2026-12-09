import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Plus } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Money } from "@/components/home/Money";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { Pager } from "@/components/seller-ui/Pager";
import { StatBand } from "@/components/seller-ui/StatBand";
import { StatusPill } from "@/components/seller-ui/tx";
import { cn } from "@/lib/utils";
import { SALE_STATUS, affiliateCode, isHeldLink, isPaidSale, sinceLabel, type AffiliateLink, type AffiliateSale } from "./affiliateMeta";
import { CodeBadge, Thumb } from "./Thumb";

export interface ProgramProductRow {
  id: string; name: string; price: number; status: string; image_url: string | null;
  enabled: boolean; commission: number;
}

const LINK_COLS = "lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_90px_90px_130px_96px]";
const SALE_COLS = "lg:grid-cols-[130px_minmax(0,1.3fr)_minmax(0,1fr)_130px_130px_120px]";
const PAGE = 8;

export interface ProgramTabProps {
  loading: boolean;
  hidden: boolean;
  products: ProgramProductRow[];
  /** Links de outras pessoas nos seus produtos. */
  links: AffiliateLink[];
  /** Vendas feitas por afiliados nos seus produtos. */
  sales: AffiliateSale[];
  productName: (id: string) => string;
  busyLinkId: string | null;
  /** `intent`: true = abrir o programa, false = encerrar, ausente = ajustar a comissão. */
  onConfigure: (id: string, intent?: boolean) => void;
  onToggleLink: (l: AffiliateLink) => void;
}

export function ProgramTab(p: ProgramTabProps) {
  const [view, setView] = useState<"affiliates" | "sales">("affiliates");
  const [page, setPage] = useState(1);

  const paid = useMemo(() => p.sales.filter(isPaidSale), [p.sales]);
  const stats = useMemo(() => ({
    revenue: paid.reduce((s, x) => s + Number(x.sale_amount), 0),
    commissions: paid.reduce((s, x) => s + Number(x.commission_amount), 0),
    affiliates: new Set(p.links.map((l) => l.affiliate_user_id)).size,
    inProgram: p.products.filter((x) => x.enabled).length,
  }), [paid, p.links, p.products]);

  const byProduct = (id: string) => {
    const l = p.links.filter((x) => x.product_id === id);
    const s = paid.filter((x) => x.product_id === id);
    return { links: l.length, sales: s.length, revenue: s.reduce((a, x) => a + Number(x.sale_amount), 0), commissions: s.reduce((a, x) => a + Number(x.commission_amount), 0) };
  };
  const byLink = (id: string) => {
    const s = paid.filter((x) => x.affiliate_link_id === id);
    return { sales: s.length, earned: s.reduce((a, x) => a + Number(x.commission_amount), 0) };
  };

  const pagedSales = p.sales.slice((page - 1) * PAGE, page * PAGE);
  const money = (v: number, c?: string) => <Money value={v} hidden={p.hidden} className={c} centsClassName="opacity-70" />;

  return (
    <div className="space-y-5 lg:space-y-6">
      {stats.inProgram === 0 && p.links.length === 0 && paid.length === 0 && !p.loading ? (
        <ol className="af-steps" aria-label="Como funciona">
          <li><span aria-hidden>1</span><p><b>Abra o programa num produto</b> e escolha quanto o afiliado ganha por venda.</p></li>
          <li><span aria-hidden>2</span><p><b>O produto aparece em Encontrar produtos</b> para outros vendedores pegarem o link.</p></li>
          <li><span aria-hidden>3</span><p><b>Cada venda pelo link paga a comissão sozinha</b>, descontada do seu saldo quando o pagamento é aprovado.</p></li>
        </ol>
      ) : (
      <StatBand
        label="Resumo do seu programa de afiliados"
        cells={[
          { label: "Vendas por afiliados", featured: true, loading: p.loading, value: money(stats.revenue), sub: `${paid.length} ${paid.length === 1 ? "venda paga" : "vendas pagas"}` },
          { label: "Comissões pagas", loading: p.loading, value: money(stats.commissions), sub: "Descontadas do seu saldo" },
          { label: "Afiliados", loading: p.loading, value: String(stats.affiliates), sub: `${p.links.length} ${p.links.length === 1 ? "link criado" : "links criados"}` },
          { label: "Produtos no programa", loading: p.loading, value: String(stats.inProgram), sub: `${p.products.length} ${p.products.length === 1 ? "produto" : "produtos"} no total` },
        ]}
      />
      )}

      {/* Produtos */}
      <section className="vp-sheet overflow-hidden" aria-label="Produtos e programa de afiliados">
        <div className="border-b border-border px-5 py-4 sm:px-7">
          <h2 className="text-[17px] font-extrabold tracking-[-0.025em] text-foreground">Seus produtos</h2>
          <p className="mt-0.5 text-[13.5px] text-muted-foreground">Escolha em quais produtos outras pessoas podem divulgar e quanto ganham por venda.</p>
        </div>
        {p.loading && p.products.length === 0 ? (
          <div className="space-y-3 p-5 sm:p-7">{Array.from({ length: 3 }, (_, i) => <div key={i} className="vp-skel h-16" />)}</div>
        ) : p.products.length === 0 ? (
          <EmptyPanel title="Você ainda não tem produtos" text="Publique um produto para poder abrir o programa de afiliados nele." action={<Link to="/vendas/produtos" className="vp-cta"><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Ir para produtos</Link>} />
        ) : (
          <ul aria-label="Produtos" className="divide-y divide-border">
            {p.products.map((pr) => {
              const d = byProduct(pr.id);
              return (
                <li key={pr.id} className="af-product">
                  <span className="flex min-w-0 flex-1 items-center gap-3.5">
                    <Thumb src={pr.image_url} />
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-bold text-foreground">{pr.name}</span>
                      <span className="block text-[12.5px] text-muted-foreground">
                        {pr.enabled
                          ? <>{d.links} {d.links === 1 ? "afiliado" : "afiliados"}, {d.sales} {d.sales === 1 ? "venda" : "vendas"}{d.sales > 0 && <>, {money(d.commissions)} em comissões</>}</>
                          : pr.status === "active" ? "Ninguém pode divulgar ainda" : pr.status === "pending_review" ? "Em revisão" : "Produto pausado"}
                      </span>
                    </span>
                  </span>
                  {pr.enabled ? (
                    <span className="flex shrink-0 items-center gap-2">
                      <button type="button" className="af-pct" onClick={() => p.onConfigure(pr.id)} aria-label={`Comissão de ${pr.commission}% em ${pr.name}. Alterar`}>
                        <span className="text-[15px] font-extrabold tabular-nums text-foreground">{pr.commission}%</span>
                        <span className="text-[12.5px] text-muted-foreground">por venda</span>
                        <Pencil aria-hidden className="h-3.5 w-3.5 text-primary" />
                      </button>
                      <Switch checked onCheckedChange={() => p.onConfigure(pr.id, false)} aria-label={`Encerrar o programa em ${pr.name}`} />
                    </span>
                  ) : (
                    <button type="button" className="vp-ghost !h-10 shrink-0 !text-[13.5px]" onClick={() => p.onConfigure(pr.id, true)}>
                      <Plus className="h-4 w-4" />Aceitar afiliados
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Afiliados e vendas */}
      <section className="vp-sheet overflow-hidden" aria-label="Afiliados e vendas do programa">
        <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div>
            <h2 className="text-[17px] font-extrabold tracking-[-0.025em] text-foreground">{view === "affiliates" ? "Quem divulga seus produtos" : "Vendas feitas por afiliados"}</h2>
            <p className="mt-0.5 text-[13.5px] text-muted-foreground">{view === "affiliates" ? "Cada afiliado aparece com um código, sem dados pessoais. Pause o link de quem não está ajudando." : "Cada venda traz quanto o afiliado recebeu de comissão."}</p>
          </div>
          <FilterPills<"affiliates" | "sales"> label="Ver afiliados ou vendas" value={view} onChange={(v) => { setView(v); setPage(1); }} options={[{ value: "affiliates", label: "Afiliados", count: p.links.length }, { value: "sales", label: "Vendas", count: p.sales.length }]} />
        </div>

        {view === "affiliates" ? (
          p.links.length === 0 ? (
            <EmptyPanel title="Ninguém divulga seus produtos ainda" text={stats.inProgram === 0 ? "Abra o programa em um produto. Ele passa a aparecer em Encontrar produtos para outros vendedores." : "Seu produto já está em Encontrar produtos. Quando alguém criar um link, ele aparece aqui."} />
          ) : (
            <div role="table" aria-label="Afiliados">
              <div role="row" className={cn("hidden border-b border-border bg-muted/50 px-7 py-2.5 text-[12.5px] font-semibold text-muted-foreground lg:grid lg:items-center lg:gap-4", LINK_COLS)}>
                <span role="columnheader">Afiliado</span><span role="columnheader">Produto</span><span role="columnheader" className="text-right">Comissão</span><span role="columnheader" className="text-right">Vendas</span><span role="columnheader" className="text-right">Ganhou</span><span role="columnheader" className="text-right">Link ativo</span>
              </div>
              <ul>
                {p.links.map((l) => {
                  const d = byLink(l.id);
                  return (
                    <li key={l.id} role="row" className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-border px-5 py-3.5 first:border-t-0 sm:px-7 lg:gap-4", LINK_COLS, p.busyLinkId === l.id && "opacity-60", !l.is_active && "opacity-75")}>
                      <span role="cell" className="flex min-w-0 items-center gap-3.5">
                        <CodeBadge code={affiliateCode(l.affiliate_user_id)} active={l.is_active} />
                        <span className="min-w-0"><span className="block truncate text-[14.5px] font-bold text-foreground">Afiliado {affiliateCode(l.affiliate_user_id)}</span><span className="block text-[12.5px] text-muted-foreground">{isHeldLink(l) ? <span className="font-medium text-destructive">Pausado pela equipe</span> : <>Desde {sinceLabel(l.created_at)}</>}</span></span>
                      </span>
                      <span role="cell" className="col-start-2 row-start-1 justify-self-end lg:col-start-6 lg:row-start-1"><Switch checked={l.is_active} onCheckedChange={() => p.onToggleLink(l)} disabled={p.busyLinkId === l.id || isHeldLink(l)} aria-label={isHeldLink(l) ? `A equipe pausou o link do afiliado ${affiliateCode(l.affiliate_user_id)}; só o suporte libera` : l.is_active ? `Pausar o link do afiliado ${affiliateCode(l.affiliate_user_id)}` : `Reativar o link do afiliado ${affiliateCode(l.affiliate_user_id)}`} /></span>
                      <span role="cell" className="col-span-2 truncate text-[13.5px] font-medium text-foreground lg:col-span-1 lg:col-start-2 lg:row-start-1">{p.productName(l.product_id)}</span>
                      <span role="cell" className="col-span-2 flex items-center justify-between gap-3 text-[13px] text-muted-foreground lg:contents">
                        <span className="lg:text-right lg:text-[14px] lg:font-semibold lg:text-foreground">{Number(l.commission_pct)}% <span className="lg:hidden">de comissão</span></span>
                        <span className="tabular-nums lg:text-right lg:text-[14px] lg:font-semibold lg:text-foreground">{d.sales} {d.sales === 1 ? "venda" : "vendas"}</span>
                        <span className="tabular-nums lg:text-right lg:text-[14px] lg:font-semibold lg:text-foreground">{money(d.earned)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        ) : p.sales.length === 0 ? (
          <EmptyPanel title="Nenhuma venda por afiliado ainda" text="Quando um cliente comprar por um link de afiliado, a venda aparece aqui com a comissão paga." />
        ) : (
          <div role="table" aria-label="Vendas por afiliados">
            <div role="row" className={cn("hidden border-b border-border bg-muted/50 px-7 py-2.5 text-[12.5px] font-semibold text-muted-foreground lg:grid lg:items-center lg:gap-4", SALE_COLS)}>
              <span role="columnheader">Data</span><span role="columnheader">Produto</span><span role="columnheader">Afiliado</span><span role="columnheader" className="text-right">Venda</span><span role="columnheader" className="text-right">Comissão</span><span role="columnheader" className="text-right">Situação</span>
            </div>
            <ul>
              {pagedSales.map((s) => {
                const st = SALE_STATUS[s.status] ?? { label: s.status, tone: "idle" as const };
                return (
                  <li key={s.id} role="row" className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-t border-border px-5 py-3.5 first:border-t-0 sm:px-7 lg:gap-4", SALE_COLS)}>
                    <span role="cell" className="col-start-1 row-start-1 text-[13px] tabular-nums text-muted-foreground lg:col-start-1 lg:text-[13.5px]">{sinceLabel(s.created_at)}</span>
                    <span role="cell" className="col-start-2 row-start-1 justify-self-end lg:col-start-6 lg:justify-self-end"><StatusPill label={st.label} tone={st.tone} /></span>
                    <span role="cell" className="col-span-2 truncate text-[14px] font-bold text-foreground lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:font-medium">{p.productName(s.product_id)}</span>
                    <span role="cell" className="col-span-2 text-[13px] text-muted-foreground lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:text-[13.5px]">Afiliado {affiliateCode(s.affiliate_user_id)}</span>
                    <span role="cell" className="col-span-2 flex items-center justify-between text-[13px] text-muted-foreground lg:contents">
                      <span className="tabular-nums lg:text-right lg:text-[14px] lg:font-semibold lg:text-foreground"><span className="lg:hidden">Venda </span>{money(Number(s.sale_amount))}</span>
                      <span className="tabular-nums lg:text-right lg:text-[14px] lg:font-semibold lg:text-foreground"><span className="lg:hidden">Comissão </span>{money(Number(s.commission_amount))}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <Pager page={page} pageSize={PAGE} total={p.sales.length} onPage={setPage} />
          </div>
        )}
      </section>
    </div>
  );
}
