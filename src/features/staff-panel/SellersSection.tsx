import { usePlatformScope } from "./scope";
import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import {
  AdminPage, DataTable, EmptyState, IdentityCell, MoneyCell, Pager, ResultCount, SearchInput, StatusBadge, Toolbar, type Column, type Tone,
} from "@/features/admin-ui";
import { ACCOUNT_STATUS_LABEL } from "@/features/kyc/kycReviewModel";
import { day, int, money, type Portfolio } from "./staffPanelModel";

type SellerRow = Portfolio["sellers"][number];

const toneOf = (status: string): Tone =>
  status === "approved" ? "good"
    : status === "rejected" || status === "blocked" ? "bad"
      : status === "pending_review" ? "warn" : "neutral";

/** Sellers da carteira com o desempenho do período. A busca vai para o servidor (nome, e-mail ou ID). */
export function SellersSection({ data, loading, fetching, failed = false, search, page, onSearch, onPage, onOpen }: {
  data: Portfolio | null;
  loading: boolean;
  fetching: boolean;
  /** A leitura da carteira falhou (o aviso com "Tentar de novo" fica no topo da casca). */
  failed?: boolean;
  search: string;
  page: number;
  onSearch: (v: string) => void;
  onPage: (p: number) => void;
  onOpen: (id: string) => void;
}) {
  const platform = usePlatformScope();
  const [text, setText] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => { if (text.trim() !== search) onSearch(text.trim()); }, 350);
    return () => clearTimeout(t);
  }, [text, search, onSearch]);

  const rows = data?.sellers ?? [];
  const columns: Column<SellerRow>[] = [
    {
      key: "who", header: "Seller",
      cell: (s) => <IdentityCell primary={s.name} secondary={s.email ?? "Sem e-mail"} />,
    },
    { key: "since", header: platform ? "Conta criada em" : "Na carteira desde", tabular: true, soft: true, card: "hide", cell: (s) => (s.since ? day(s.since) : "—") },
    { key: "status", header: "Situação", card: "hide", cell: (s) => <StatusBadge tone={toneOf(s.status)}>{ACCOUNT_STATUS_LABEL[s.status] ?? s.status}</StatusBadge> },
    { key: "sales", header: "Vendas", align: "end", tabular: true, cell: (s) => int(s.sales) },
    { key: "volume", header: "Volume pago", align: "end", card: "aside", cell: (s) => <MoneyCell value={money(s.volume)} /> },
    { key: "net", header: "Líquido", align: "end", cell: (s) => <MoneyCell value={money(s.net)} tone="soft" /> },
  ];

  return (
    <AdminPage title="Sellers"
      description={platform ? "Todos os sellers da plataforma e quanto venderam no período. Abra um seller para ver a ficha e o que você pode fazer por ele." : "Quem está na sua carteira, desde quando, e quanto vendeu no período. Abra um seller para ver a ficha e o que você pode fazer por ele."}>
      <Toolbar end={data ? <ResultCount>{int(data.metrics.sellers)} {data.metrics.sellers === 1 ? "seller" : "sellers"} {platform ? "na plataforma" : "na carteira"}</ResultCount> : undefined}>
        <SearchInput label="Buscar sellers" placeholder="Nome, e-mail ou ID" value={text} onChange={(v) => setText(v.slice(0, 100))} />
      </Toolbar>
      <DataTable<SellerRow>
        caption={platform ? "Sellers da plataforma" : "Sellers da carteira"}
        columns={columns}
        rows={rows}
        rowKey={(s) => s.id}
        onRowClick={(s) => onOpen(s.id)}
        rowLabel={(s) => `Abrir ${s.name}`}
        rowTone={(s) => (s.status === "pending_review" ? "warn" : undefined)}
        loading={loading && !data}
        stale={fetching && !loading}
        cardMeta={(s) => <><StatusBadge tone={toneOf(s.status)}>{ACCOUNT_STATUS_LABEL[s.status] ?? s.status}</StatusBadge>{s.since && <span>{platform ? `Conta criada em ${day(s.since)}` : `Na carteira desde ${day(s.since)}`}</span>}</>}
        empty={failed && !data
          ? <EmptyState icon={Users} title="A lista não carregou" text="Use Tentar de novo no aviso do topo." />
          : <EmptyState icon={Users} title={search ? "Ninguém com essa busca" : platform ? "Nenhum seller cadastrado" : "Sua carteira está vazia"}
            text={search ? "Confira o nome ou o e-mail." : platform ? "Quando alguém criar conta, aparece aqui." : "O dono é quem liga sellers a você. Quando ligar, eles aparecem aqui."} />}
        footer={<Pager page={page} pageSize={data?.pageSize ?? 25} total={data?.total ?? 0} onPage={onPage} busy={fetching} noun="sellers" />}
      />
    </AdminPage>
  );
}
