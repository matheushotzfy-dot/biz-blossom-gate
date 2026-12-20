import { usePlatformScope } from "./scope";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminPage, DataTable, EmptyState, IdentityCell, MoneyCell, Pager, ResultCount, SearchInput, StatusBadge, Toolbar, count, type Column, type Tone,
} from "@/features/admin-ui";
import { methodLabel } from "@/features/admin-disputes/disputesModel";
import { txStatusMeta } from "@/components/seller-ui/txMeta";
import { deriveTransactionStatus } from "@/lib/utils";
import { dayTime, money, parseTxPage, staffError, type StaffTx } from "./staffPanelModel";

const TONE: Record<string, Tone> = { ok: "good", wait: "warn", alert: "bad", idle: "neutral", info: "info" };
const statusOf = (t: StaffTx) => txStatusMeta(deriveTransactionStatus({ status: t.status, payment_method: t.method, created_at: t.createdAt }));

/** Vendas dos sellers da carteira, só depois do vínculo de cada um. O servidor exige a permissão "Ver as vendas". */
export default function TransactionsSection({ range }: { range: { from: Date; to: Date } }) {
  const platform = usePlatformScope();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setSearch(text.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [text]);
  useEffect(() => { setPage(1); }, [range.from, range.to]);

  const q = useQuery({
    queryKey: ["staff-tx", range.from.toISOString(), range.to.toISOString(), page, search],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_staff_portfolio_transactions", { _from: range.from.toISOString(), _to: range.to.toISOString(), _page: page, _search: search });
      if (error) throw error;
      return parseTxPage(data);
    },
    placeholderData: keepPreviousData,
  });

  const columns: Column<StaffTx>[] = [
    { key: "seller", header: "Seller", cell: (t) => <IdentityCell primary={t.seller} secondary={t.customer ?? "Comprador sem nome"} /> },
    { key: "when", header: "Data", tabular: true, soft: true, card: "hide", cell: (t) => dayTime(t.createdAt) },
    { key: "method", header: "Meio", soft: true, card: "hide", cell: (t) => methodLabel(t.method) },
    { key: "status", header: "Situação", card: "hide", cell: (t) => { const st = statusOf(t); return <StatusBadge tone={TONE[st.tone] ?? "neutral"}>{st.label}</StatusBadge>; } },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (t) => <MoneyCell value={money(t.amount)} tone={statusOf(t).tone === "ok" ? undefined : "soft"} /> },
  ];

  return (
    <AdminPage title="Vendas" description={platform ? "Todas as tentativas de venda da plataforma no período, pagas ou não." : "Todas as tentativas de venda dos sellers da sua carteira no período, pagas ou não. Venda de antes do vínculo não aparece."}>
      <Toolbar end={q.data ? <ResultCount>{count(q.data.total)} {q.data.total === 1 ? "venda no período" : "vendas no período"}</ResultCount> : undefined}>
        <SearchInput label="Buscar vendas" placeholder="Seller, comprador ou ID da venda" value={text} onChange={(v) => setText(v.slice(0, 100))} />
      </Toolbar>
      <DataTable<StaffTx>
        caption={platform ? "Vendas da plataforma" : "Vendas da carteira"}
        columns={columns}
        rows={q.data?.rows ?? []}
        rowKey={(t) => t.id}
        loading={q.isPending && !q.isError}
        stale={q.isPlaceholderData}
        cardMeta={(t) => { const st = statusOf(t); return <><StatusBadge tone={TONE[st.tone] ?? "neutral"}>{st.label}</StatusBadge><span>{methodLabel(t.method)}, {dayTime(t.createdAt)}</span></>; }}
        error={q.isError ? { title: "Não foi possível carregar as vendas.", text: staffError(q.error), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={<EmptyState icon={CreditCard} title={search ? "Nenhuma venda com essa busca" : "Nenhuma venda no período"} text={search ? "Confira o nome ou o ID." : "Troque o período no topo para ver outros dias."} />}
        footer={<Pager page={page} pageSize={q.data?.pageSize ?? 25} total={q.data?.total ?? 0} onPage={setPage} busy={q.isFetching} noun="vendas" />}
      />
    </AdminPage>
  );
}
