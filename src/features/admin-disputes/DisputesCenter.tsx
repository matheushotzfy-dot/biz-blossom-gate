import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, ShieldCheck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, Notice, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, money, useAdminShell, type BadgeSpec, type ViewTab,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { DisputeSheet } from "./DisputeSheet";
import { disputeCardMeta, disputeColumns, disputeRowLabel } from "./DisputesList";
import { OpenDisputeDialog } from "./OpenDisputeDialog";
import { RefundDialog } from "./RefundDialog";
import { PAGE_SIZE, TYPES, deadlineTone, lastPage, type DisputeItem, type StatusFilter, type TypeFilter } from "./disputesModel";
import { DISPUTES_KEY, useDisputeSale, useDisputesOverview, useDisputesPage } from "./useDisputeData";
import "./disputes.css";

interface Props {
  /** Tipo com que a tela abre (vem do item do menu: MED Pix, Chargeback, Reembolsos, Pré-MED). Dá para trocar na barra. */
  initialType?: TypeFilter;
  /** Troca de tela do admin (o toast do reembolso leva para Reembolsos a confirmar). Sem ele, usa o da casca. */
  onNavigate?: (tab: string) => void;
}

const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [{ value: "all", label: "Todos os tipos" }, ...TYPES.map((t) => ({ value: t.value as TypeFilter, label: t.label }))];

const EMPTY_TEXT: Record<StatusFilter, string> = {
  active: "Nenhuma disputa em aberto",
  ready: "Nenhuma disputa pronta para decidir",
  seller: "Nenhuma disputa decidida a favor do seller",
  buyer: "Nenhuma disputa decidida contra o seller",
  all: "Nenhuma disputa registrada",
};

function useDebounced(value: string, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(t); }, [value, ms]);
  return v;
}

/**
 * Disputas: MED Pix, Pré-MED, chargeback e reembolso contestado numa tela só, lida do servidor por página. O valor
 * contestado fica congelado no saldo do seller até a decisão, registrada com senha.
 */
export default function DisputesCenter({ initialType = "all", onNavigate }: Props) {
  const qc = useQueryClient();
  const shell = useAdminShell();
  const navigate = onNavigate ?? shell.navigate;
  const [type, setType] = useState<TypeFilter>(initialType);
  const [status, setStatus] = useState<StatusFilter>("active");
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<DisputeItem | null>(null);
  const [saleOf, setSaleOf] = useState<DisputeItem | null>(null);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const [openDialog, setOpenDialog] = useState(false);
  const [refundDialog, setRefundDialog] = useState(false);

  const q = useDisputesPage(type, status, debounced, page);
  const overview = useDisputesOverview(type);
  const sale = useDisputeSale(saleOf?.transaction_id ?? null);

  useEffect(() => {
    const ch = supabase.channel(uniqueChannelName("admin-disputes-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "disputes" }, () => { void qc.invalidateQueries({ queryKey: DISPUTES_KEY }); })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [qc]);

  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  const o = overview.data;
  // Em aberto, prontas, prazo vencido e congelado: bloco `program` da própria lista (segue só o tipo, não a busca).
  // Servidor sem o bloco: os mesmos números do resumo sem busca.
  const prog = q.data?.program ?? (o ? { active: o.active, ready: o.ready ?? 0, overdue: o.overdue, held: o.held } : null);

  /* decidir a última disputa de uma página: a página deixa de existir e a lista volta para a última */
  useEffect(() => {
    if (q.data && !q.isPlaceholderData && items.length === 0 && total > 0 && page > lastPage(total)) setPage(lastPage(total));
  }, [q.data, q.isPlaceholderData, items.length, total, page]);

  /* venda que não carregou: avisa e não abre ficha vazia */
  useEffect(() => {
    if (!saleOf) return;
    if (sale.isError) { toast.error("Não foi possível abrir a venda.", { description: friendlyError(sale.error, "Tente de novo em instantes.") }); setSaleOf(null); }
    else if (sale.isSuccess && !sale.data) { toast.error("Venda não encontrada."); setSaleOf(null); }
  }, [saleOf, sale.isError, sale.isSuccess, sale.data, sale.error]);

  const now = useMemo(() => Date.now(), [q.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const columns = useMemo(() => disputeColumns({ now, onOpen: setOpen, onOpenSale: setSaleOf, onOpenSeller: (d) => setSellerOf(d.seller_user_id) }), [now]);

  const filtersActive = type !== "all" || !!search.trim();
  const clear = () => { setType("all"); setSearch(""); setPage(1); };
  const pending = overview.isError ? "Indisponível" : "Carregando";

  const badge: BadgeSpec | null = !prog ? (overview.isError && q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : prog.overdue > 0 ? { tone: "bad", label: `${count(prog.overdue)} com prazo vencido`, pulse: true }
      : prog.ready > 0 ? { tone: "warn", label: `${count(prog.ready)} ${prog.ready === 1 ? "pronta" : "prontas"} para decidir` }
        : prog.active > 0 ? { tone: "warn", label: `${count(prog.active)} em aberto` } : { tone: "good", label: "Nada em aberto" };

  const tabs: ViewTab<StatusFilter>[] = [
    { value: "active", label: "Em aberto", count: s?.active },
    { value: "ready", label: "Prontas para decidir", count: s?.ready },
    { value: "seller", label: "A favor do seller", count: s?.seller },
    { value: "buyer", label: "Contra o seller", count: s?.buyer },
    { value: "all", label: "Todas", count: s?.all },
  ];
  const goActive = () => { setStatus("active"); setPage(1); };
  const goReady = () => { setStatus("ready"); setPage(1); };
  const progPending = q.isError && overview.isError ? "Indisponível" : "Carregando";
  const listError = q.isError && !q.data;

  return (
    <AdminPage
      title="Disputas"
      description="O valor contestado fica congelado no saldo do seller até a sua decisão."
      badge={badge}
      actions={<>
        <AdminButton icon={Undo2} onClick={() => setRefundDialog(true)}>Reembolsar venda</AdminButton>
        <AdminButton variant="primary" icon={Plus} onClick={() => setOpenDialog(true)}>Abrir disputa</AdminButton>
      </>}
    >
      <StatRow cols={4} label={type === "all" ? "Números das disputas, todos os tipos" : `Números das disputas de ${TYPE_OPTIONS.find((t) => t.value === type)?.label}`}>
        <Stat label="Em aberto" value={prog ? count(prog.active) : "—"}
          onClick={prog && prog.ready > 0 ? goReady : goActive} actionLabel={prog && prog.ready > 0 ? "Ver as disputas prontas para decidir" : "Ver as disputas em aberto"}
          hint={prog ? `${count(prog.ready)} ${prog.ready === 1 ? "pronta" : "prontas"} para decidir` : progPending} />
        <Stat label="Prazo vencido" value={prog ? count(prog.overdue) : "—"} tone={prog && prog.overdue > 0 ? "bad" : o && o.soon > 0 ? "warn" : "neutral"}
          hint={o ? (o.soon > 0 ? `${count(o.soon)} ${o.soon === 1 ? "vence" : "vencem"} em 48 h` : "Nenhum vence em 48 h") : prog ? "sem defesa do seller" : progPending} />
        <Stat label="Congelado nos sellers" value={prog ? money(prog.held) : "—"} hint={o ? `de ${money(o.active_amount)} contestados` : prog ? "nas disputas em aberto" : progPending} />
        <Stat label="Perdido pelos sellers" value={o ? money(o.lost_amount) : "—"}
          hint={o ? `${count(o.buyer)} ${o.buyer === 1 ? "decidida" : "decididas"} contra${o.fees > 0 ? `, ${money(o.fees)} em taxas` : ""}` : pending} />
      </StatRow>

      <ViewTabs<StatusFilter> label="Situação das disputas" value={status} onChange={(v) => { setStatus(v); setPage(1); }} tabs={tabs} panelId="dsp-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {s && <ResultCount>{count(total)} {total === 1 ? "disputa" : "disputas"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar disputa" placeholder="Seller, comprador, e-mail ou código da venda" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <FilterSelect<TypeFilter> label="Filtrar por tipo" value={type} onChange={(v) => { setType(v); setPage(1); }} options={TYPE_OPTIONS} />
      </Toolbar>

      {q.isError && q.data && !q.isFetching && (
        <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch() }}>Não foi possível atualizar a lista. Esta é a última leitura.</Notice>
      )}

      <div id="dsp-lista" role="tabpanel" aria-label="Lista de disputas">
        <DataTable<DisputeItem>
          caption="Disputas"
          columns={columns}
          rows={items}
          rowKey={(d) => d.id}
          onRowClick={setOpen}
          rowLabel={disputeRowLabel}
          rowTone={(d) => deadlineTone(d, now)}
          cardMeta={(d) => disputeCardMeta(d, now)}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={listError && !q.isFetching ? { title: "Não foi possível carregar as disputas.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={filtersActive
            ? <EmptyState icon={ShieldCheck} title="Nenhuma disputa com esses filtros" text="Troque o tipo ou a busca." action={{ label: "Limpar filtros", onClick: clear }} />
            : <EmptyState icon={ShieldCheck} title={EMPTY_TEXT[status]}
              text={status === "active" ? "Para registrar uma contestação que chegou do banco ou da operadora, use Abrir disputa."
                : status === "ready" ? "Aparecem aqui as disputas com defesa recebida ou prazo vencido." : undefined}
              action={status === "active" ? { label: "Abrir disputa", onClick: () => setOpenDialog(true) } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="disputas" />}
        />
      </div>

      <DisputeSheet seed={open} onClose={() => setOpen(null)} onOpenSale={setSaleOf} onOpenSeller={(d) => setSellerOf(d.seller_user_id)} />
      <TransactionSheet tx={saleOf && sale.data ? sale.data : null} onClose={() => setSaleOf(null)}
        sellerOf={() => ({ name: saleOf?.seller_name ?? "Seller", email: saleOf?.seller_email })}
        productOf={() => saleOf?.product_name || "Produto"} />
      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
      <OpenDisputeDialog open={openDialog} defaultType={type} onClose={() => setOpenDialog(false)} onNavigate={navigate} />
      <RefundDialog open={refundDialog} onClose={() => setRefundDialog(false)} onNavigate={navigate} />
    </AdminPage>
  );
}
