import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Ban, FileWarning, UserRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { fmtDateTime } from "@/features/admin-finance/format";
import {
  AdminButton, DataTable, DetailSheet, EmptyState, IdentityCell, InfoList, Pager, ResultCount, RowMenu, SearchInput, Segmented, SheetSection, StatusBadge, Toolbar,
  count, useLastValue, type Column, type RowMenuItem,
} from "@/features/admin-ui";
import type { BlacklistPreset } from "./AddBlacklistDialog";
import { PAGE_SIZE, parseTrailPage, riskError, trailMatch, trailTypeLabel, useDebouncedValue, usePageClamp, type TrailItem, type TrailType } from "./antifraudModel";
import "./risk.css";

const outcome = (t: TrailItem) => (t.outcome === "blocked" ? { tone: "bad" as const, label: "Barrada" } : { tone: "warn" as const, label: "Só registrada" });
const isIp = (v: string | null) => !!v && (/^\d{1,3}(\.\d{1,3}){3}$/.test(v) || /^[0-9a-f:]+$/i.test(v));

/** O que dá para fazer a partir de um registro: bloquear o e-mail ou o IP (popup já preenchido) e abrir o seller. */
function trailActions(t: TrailItem, onBlock: (p: BlacklistPreset) => void, onSeller: (id: string) => void): RowMenuItem[] {
  const items: RowMenuItem[] = [];
  if (t.customer_email) items.push({ label: "Bloquear este e-mail", icon: Ban, onSelect: () => onBlock({ type: "email", value: t.customer_email! }) });
  if (isIp(t.customer_ip)) items.push({ label: "Bloquear este IP", icon: Ban, onSelect: () => onBlock({ type: "ip", value: t.customer_ip! }) });
  if (t.seller_user_id) items.push({ label: "Abrir ficha do seller", icon: UserRound, separatorBefore: items.length > 0, onSelect: () => onSeller(t.seller_user_id!) });
  return items;
}

/** Trilha de bloqueios: cada compra que a blacklist ou uma regra barrou ou só registrou. Só leitura; o documento vem mascarado do servidor. */
export function TrailPanel({ onBlock }: { onBlock: (preset: BlacklistPreset) => void }) {
  const [type, setType] = useState<TrailType>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<TrailItem | null>(null);
  const [sellerId, setSellerId] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin-fraud-trail", debounced, type, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_fraud_trail" as never, { _search: debounced || null, _type: type, _page: page, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseTrailPage(data);
    },
    placeholderData: keepPreviousData,
  });
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  usePageClamp(page, q.data?.total, q.data?.items.length, setPage);

  const filtersActive = type !== "all" || !!search.trim();
  const clear = () => { setType("all"); setSearch(""); setPage(1); };
  const block = (p: BlacklistPreset) => { setOpen(null); onBlock(p); };

  const columns: Column<TrailItem>[] = [
    {
      key: "buyer", header: "Comprador",
      cell: (t) => <IdentityCell primary={t.customer_email || "E-mail não informado"} secondary={<span className="rk-code">{[t.customer_document, t.customer_ip].filter(Boolean).join(", ") || "Sem documento nem IP"}</span>} />,
    },
    { key: "why", header: "O que barrou", cell: (t) => <span className="rk-two"><b>{t.block_reason}</b><span>{trailTypeLabel(t.block_type)}, {trailMatch(t)}</span></span> },
    { key: "out", header: "Resultado", card: "hide", cell: (t) => <StatusBadge tone={outcome(t).tone}>{outcome(t).label}</StatusBadge> },
    { key: "where", header: "Seller e produto", cell: (t) => <IdentityCell primary={t.seller_name || "Seller não identificado"} secondary={t.product_name ?? undefined} /> },
    { key: "when", header: "Quando", align: "end", tabular: true, soft: true, card: "aside", cell: (t) => fmtDateTime(t.created_at) },
    { key: "act", header: "", align: "end", cell: (t) => <RowMenu label={`Mais ações do registro de ${t.customer_email || "comprador sem e-mail"}`} items={trailActions(t, block, setSellerId)} /> },
  ];

  return (
    <>
      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(total)} {total === 1 ? "registro" : "registros"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar na trilha" placeholder="E-mail, IP, motivo ou seller" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <Segmented<TrailType> label="Origem do bloqueio" value={type} onChange={(v) => { setType(v); setPage(1); }} options={[
          { value: "all", label: "Todos", count: s ? count(s.all) : null },
          { value: "blacklist", label: "Blacklist", count: s ? count(s.blacklist) : null },
          { value: "velocity", label: "Velocidade", count: s ? count(s.velocity) : null },
          ...(s && s.manual > 0 ? [{ value: "manual" as const, label: "Manuais", count: count(s.manual) }] : []),
        ]} />
      </Toolbar>

      <DataTable<TrailItem>
        caption="Trilha de bloqueios"
        columns={columns}
        rows={items}
        rowKey={(t) => t.id}
        onRowClick={setOpen}
        rowLabel={(t) => `Abrir o registro de ${t.customer_email || "comprador sem e-mail"}`}
        cardMeta={(t) => <StatusBadge tone={outcome(t).tone}>{outcome(t).label}</StatusBadge>}
        loading={q.isPending}
        stale={q.isPlaceholderData}
        error={q.isError && !q.isFetching ? { title: "Não foi possível carregar a trilha.", text: riskError(q.error), onRetry: () => void q.refetch() } : null}
        empty={filtersActive
          ? <EmptyState icon={FileWarning} title="Nada por aqui" text="Nenhum registro bate com esses filtros." action={{ label: "Limpar filtros", onClick: clear }} />
          : <EmptyState icon={FileWarning} title="Nenhum bloqueio registrado" text="Quando a cobrança estiver ativa, cada compra barrada pela blacklist ou por uma regra aparece aqui." />}
        footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} />}
      />

      <TrailSheet row={open} onClose={() => setOpen(null)} onBlock={block} onSeller={setSellerId} />
      <SellerSheet userId={sellerId} onClose={() => setSellerId(null)} />
    </>
  );
}

function TrailSheet({ row, onClose, onBlock, onSeller }: { row: TrailItem | null; onClose: () => void; onBlock: (p: BlacklistPreset) => void; onSeller: (id: string) => void }) {
  const t = useLastValue(row);
  if (!t) return null;
  const menu = trailActions(t, onBlock, onSeller).filter((i) => i.label !== "Abrir ficha do seller");
  return (
    <DetailSheet open={!!row} onClose={onClose} title={t.customer_email || "Comprador sem e-mail"} subtitle={fmtDateTime(t.created_at)} badge={outcome(t)}
      menu={<RowMenu label="Mais ações do registro" items={menu} />}
      footer={t.seller_user_id ? <AdminButton icon={UserRound} onClick={() => onSeller(t.seller_user_id!)}>Abrir ficha do seller</AdminButton> : undefined}>
      <SheetSection title="O que barrou">
        <p className="rk-text">{t.block_reason}</p>
        <InfoList items={[
          { label: "Origem", value: trailTypeLabel(t.block_type) },
          { label: t.block_type === "blacklist" ? "Dado que casou" : "Regra", value: trailMatch(t) },
          { label: "Resultado", value: t.outcome === "blocked" ? "A compra foi barrada" : "A compra passou e ficou registrada", tone: t.outcome === "blocked" ? "bad" : "warn" },
        ]} />
      </SheetSection>
      <SheetSection title="Comprador">
        <InfoList items={[
          { label: "E-mail", value: t.customer_email || "Não informado", copy: t.customer_email },
          { label: "CPF ou CNPJ", value: t.customer_document ? `${t.customer_document} (mascarado)` : "Não informado" },
          { label: "IP", value: t.customer_ip || "Não informado", copy: t.customer_ip },
        ]} />
      </SheetSection>
      <SheetSection title="Onde">
        <InfoList items={[
          { label: "Seller", value: t.seller_name || "Não identificado" },
          { label: "Produto", value: t.product_name, hidden: !t.product_name },
        ]} />
      </SheetSection>
    </DetailSheet>
  );
}
