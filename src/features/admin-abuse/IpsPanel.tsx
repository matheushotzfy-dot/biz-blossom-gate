import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Network } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fmtDateTime } from "@/features/admin-finance/format";
import { AdminButton, DataTable, EmptyState, MoneyCell, Pager, ResultCount, SearchInput, StatusBadge, Toolbar, count, type Column } from "@/features/admin-ui";
import { riskError, useDebouncedValue, usePageClamp } from "@/features/admin-antifraud/antifraudModel";
import { BlockIpDialog } from "./BlockIpDialog";
import { PAGE_SIZE, lastLabel, parseIps, shortHash, untilLabel, type IpRow } from "./abuseModel";
import { useAbuseActions } from "./useAbuseActions";
import "@/features/admin-antifraud/risk.css";

/** IPs mais ativos: mais tentativas de login com erro na janela. O IP aparece só como código (hash). */
export function IpsPanel({ hours }: { hours: number }) {
  const act = useAbuseActions();
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [blocking, setBlocking] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin-abuse-ips", hours, debounced, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_abuse_ips" as never, { _hours: hours, _search: debounced || null, _page: page, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseIps(data);
    },
    placeholderData: keepPreviousData,
  });
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  usePageClamp(page, q.data?.total, q.data?.items.length, setPage);
  const clear = () => { setSearch(""); setPage(1); };

  const columns: Column<IpRow>[] = [
    { key: "ip", header: "IP (código)", cell: (r) => <span className="rk-code" title={r.ip_hash}><b>{shortHash(r.ip_hash)}</b></span> },
    {
      key: "events", header: "Tentativas", align: "end", card: "aside",
      cell: (r) => <MoneyCell value={count(r.events)} sub={`${count(r.failed)} com erro${r.rate_limited > 0 ? `, ${count(r.rate_limited)} barradas` : ""}`} />,
    },
    { key: "accounts", header: "E-mails diferentes", align: "end", tabular: true, cell: (r) => count(r.accounts) },
    { key: "last", header: "Última tentativa", tabular: true, soft: true, cell: (r) => fmtDateTime(r.last_at) },
    {
      key: "state", header: "Situação", card: "hide",
      cell: (r) => (r.blocked_until ? <StatusBadge tone="warn">Em quarentena até {untilLabel(r.blocked_until)}</StatusBadge> : <StatusBadge tone="neutral">Livre</StatusBadge>),
    },
    {
      key: "act", header: "", align: "end",
      cell: (r) => (r.block_id
        ? <AdminButton size="sm" busy={act.busy === r.block_id} disabled={act.busy !== null} onClick={() => void act.releaseBlock(r.block_id!, r.ip_hash)} aria-label={`Liberar o IP ${shortHash(r.ip_hash)}`}>Liberar</AdminButton>
        : <AdminButton size="sm" variant="danger" onClick={() => setBlocking(r.ip_hash)} aria-label={`Colocar o IP ${shortHash(r.ip_hash)} em quarentena`}>Bloquear</AdminButton>),
    },
  ];

  return (
    <>
      <Toolbar end={<>
        {search.trim() && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {s && <ResultCount>{count(s.ips)} {s.ips === 1 ? "IP" : "IPs"} {lastLabel(hours)}{s.blocked ? `, ${count(s.blocked)} em quarentena` : ""}</ResultCount>}
      </>}>
        <SearchInput label="Buscar IP pelo código" placeholder="Começo do código do IP" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      </Toolbar>

      <DataTable<IpRow>
        caption="IPs mais ativos"
        columns={columns}
        rows={items}
        rowKey={(r) => r.ip_hash}
        rowTone={(r) => (r.blocked_until ? "warn" : undefined)}
        cardMeta={(r) => (r.blocked_until ? <StatusBadge tone="warn">Em quarentena até {untilLabel(r.blocked_until)}</StatusBadge> : <StatusBadge tone="neutral">Livre</StatusBadge>)}
        loading={q.isPending}
        stale={q.isPlaceholderData}
        error={q.isError && !q.isFetching ? { title: "Não foi possível carregar os IPs.", text: riskError(q.error), onRetry: () => void q.refetch() } : null}
        empty={search.trim()
          ? <EmptyState icon={Network} title="Nenhum IP aqui" text="Nenhum código bate com essa busca." action={{ label: "Limpar filtros", onClick: clear }} />
          : <EmptyState icon={Network} title="Nenhum IP com tentativas" text="Quando alguém errar a senha no login, o IP aparece aqui." />}
        footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} />}
      />
      <BlockIpDialog ipHash={blocking} onClose={() => setBlocking(null)} />
      {act.dialogs}
    </>
  );
}
