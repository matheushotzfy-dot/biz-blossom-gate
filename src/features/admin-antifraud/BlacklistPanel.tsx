import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Ban, RotateCcw, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useReason } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { fmtDateTime } from "@/features/admin-finance/format";
import {
  AdminButton, DataTable, DetailSheet, EmptyState, FilterSelect, IdentityCell, InfoList, Pager, ResultCount, RowMenu, SearchInput, Segmented,
  SheetSection, StatusBadge, Toolbar, count, useLastValue, type Column,
} from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import type { BlacklistPreset } from "./AddBlacklistDialog";
import {
  ENTRY_TYPES, PAGE_SIZE, blacklistFirstBlock, blacklistWhen, entryLabel, parseBlacklistPage, parseTrailPage, riskError, trailMatch, useDebouncedValue, usePageClamp,
  type BlacklistItem, type BlacklistStatus, type EntryType,
} from "./antifraudModel";
import "./risk.css";

type TypeFilter = EntryType | "all";
const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [{ value: "all", label: "Todos os tipos" }, ...ENTRY_TYPES.map((t) => ({ value: t.value, label: t.label }))];

/** Remover da blacklist: motivo escrito, senha de novo e só então a RPC (o servidor confere `assert_recent_auth`). */
function useRemoveEntry(onDone?: () => void) {
  const qc = useQueryClient();
  const sensitive = useSensitiveConfirm();
  const { ask, dialog: reasonDialog } = useReason();
  const remove = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await supabase.rpc("admin_blacklist_remove" as never, { _id: id, _reason: reason } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Removido da blacklist.");
      void qc.invalidateQueries({ queryKey: ["admin-blacklist"] });
      void qc.invalidateQueries({ queryKey: ["admin-antifraud-overview"] });
      onDone?.();
    },
    onError: (e) => toast.error("Não foi possível remover. A entrada continua bloqueada.", { description: friendlyError(e, "Tente de novo em instantes.") }),
  });
  const run = async (b: BlacklistItem) => {
    const reason = await ask({
      title: "Remover da blacklist?", label: "Motivo da remoção", minLength: 3, confirmLabel: "Continuar", tone: "danger",
      description: `Compras com ${entryLabel(b.entry_type)} ${b.entry_value} voltam a ser aceitas. A remoção fica registrada com o seu nome.`,
    });
    if (!reason) return;
    sensitive.confirm(`Remover ${entryLabel(b.entry_type)} ${b.entry_value} da blacklist.`, async () => {
      await remove.mutateAsync({ id: b.id, reason }).catch(() => undefined);
    });
  };
  return { run, busy: remove.isPending, dialogs: <>{reasonDialog}{sensitive.dialog}</> };
}

/** Blacklist: CPFs, CNPJs, e-mails, IPs e BINs que não podem comprar em nenhum seller. */
export function BlacklistPanel({ onBlock }: { onBlock: (preset: BlacklistPreset | null) => void }) {
  const [status, setStatus] = useState<BlacklistStatus>("active");
  const [type, setType] = useState<TypeFilter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<BlacklistItem | null>(null);
  const remover = useRemoveEntry(() => setOpen(null));

  const q = useQuery({
    queryKey: ["admin-blacklist", debounced, type, status, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_blacklist_page" as never, { _search: debounced || null, _type: type, _status: status, _page: page, _page_size: PAGE_SIZE } as never);
      if (error) throw error;
      return parseBlacklistPage(data);
    },
    placeholderData: keepPreviousData,
  });
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  usePageClamp(page, q.data?.total, q.data?.items.length, setPage);

  const filtersActive = status !== "active" || type !== "all" || !!search.trim();
  const clear = () => { setStatus("active"); setType("all"); setSearch(""); setPage(1); };
  const again = (b: BlacklistItem) => onBlock({ type: b.entry_type as EntryType, value: b.entry_value });

  const columns: Column<BlacklistItem>[] = [
    { key: "value", header: "Dado", cell: (b) => <IdentityCell primary={<span className="rk-code">{b.entry_value}</span>} secondary={entryLabel(b.entry_type)} /> },
    { key: "reason", header: "Motivo", cell: (b) => <span className="rk-wrap">{b.reason || "Sem motivo registrado"}</span> },
    { key: "status", header: "Situação", card: "hide", cell: (b) => <StatusBadge tone={b.is_active ? "bad" : "neutral"}>{b.is_active ? "Bloqueado" : "Removido"}</StatusBadge> },
    {
      key: "when", header: "Quando", tabular: true, soft: true,
      cell: (b) => <span>{b.is_active ? "Bloqueado" : "Removido"} em {fmtDateTime(blacklistWhen(b))}{b.is_active && b.added_by_name ? <span className="rk-sub">por {b.added_by_name}</span> : null}</span>,
    },
    {
      key: "act", header: "", align: "end",
      cell: (b) => <RowMenu label={`Mais ações de ${b.entry_value}`} items={b.is_active
        ? [{ label: "Remover da blacklist", icon: Undo2, danger: true, disabled: remover.busy, onSelect: () => void remover.run(b) }]
        : [{ label: "Bloquear de novo", icon: RotateCcw, onSelect: () => again(b) }]} />,
    },
  ];

  return (
    <>
      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{count(total)} {total === 1 ? "dado" : "dados"}</ResultCount>}
      </>}>
        <SearchInput label="Buscar na blacklist" placeholder="Valor ou motivo" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <FilterSelect<TypeFilter> label="Filtrar por tipo" value={type} onChange={(v) => { setType(v); setPage(1); }} options={TYPE_OPTIONS} />
        <Segmented<BlacklistStatus> label="Situação" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[
          { value: "active", label: "Bloqueados", count: s ? count(s.active) : null },
          { value: "removed", label: "Removidos", count: s ? count(s.removed) : null },
          { value: "all", label: "Todos", count: s ? count(s.all) : null },
        ]} />
      </Toolbar>

      <DataTable<BlacklistItem>
        caption="Blacklist"
        columns={columns}
        rows={items}
        rowKey={(b) => b.id}
        onRowClick={setOpen}
        rowLabel={(b) => `Abrir ${entryLabel(b.entry_type)} ${b.entry_value}`}
        cardMeta={(b) => <StatusBadge tone={b.is_active ? "bad" : "neutral"}>{b.is_active ? "Bloqueado" : "Removido"}</StatusBadge>}
        loading={q.isPending}
        stale={q.isPlaceholderData}
        error={q.isError && !q.isFetching ? { title: "Não foi possível carregar a blacklist.", text: riskError(q.error), onRetry: () => void q.refetch() } : null}
        empty={filtersActive
          ? <EmptyState icon={Ban} title="Nada por aqui" text="Nenhum dado bate com esses filtros." action={{ label: "Limpar filtros", onClick: clear }} />
          : <EmptyState icon={Ban} title="A blacklist está vazia" text="Bloqueie um CPF, e-mail, IP ou BIN quando houver fraude confirmada." action={{ label: "Bloquear um dado", onClick: () => onBlock(null) }} />}
        footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} />}
      />

      <BlacklistSheet entry={open} onClose={() => setOpen(null)} onRemove={(b) => void remover.run(b)} removing={remover.busy} onAgain={(b) => { setOpen(null); again(b); }} />
      {remover.dialogs}
    </>
  );
}

function BlacklistSheet({ entry, onClose, onRemove, removing, onAgain }: {
  entry: BlacklistItem | null; onClose: () => void; onRemove: (b: BlacklistItem) => void; removing: boolean; onAgain: (b: BlacklistItem) => void;
}) {
  const b = useLastValue(entry);
  const trail = useQuery({
    queryKey: ["admin-fraud-trail", "entry", b?.entry_value ?? ""],
    enabled: !!entry,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_fraud_trail" as never, { _search: b!.entry_value, _type: "blacklist", _page: 1, _page_size: 5 } as never);
      if (error) throw error;
      return parseTrailPage(data);
    },
  });
  if (!b) return null;
  const hits = trail.data?.items ?? [];
  return (
    <DetailSheet open={!!entry} onClose={onClose} title={<span className="rk-code">{b.entry_value}</span>} subtitle={entryLabel(b.entry_type)}
      badge={{ tone: b.is_active ? "bad" : "neutral", label: b.is_active ? "Bloqueado" : "Removido" }}
      footer={b.is_active
        ? <AdminButton variant="danger" icon={Undo2} busy={removing} onClick={() => onRemove(b)}>Remover da blacklist</AdminButton>
        : <AdminButton variant="primary" icon={RotateCcw} onClick={() => onAgain(b)}>Bloquear de novo</AdminButton>}>
      <SheetSection title="Bloqueio">
        <InfoList items={[
          { label: "Tipo", value: entryLabel(b.entry_type) },
          { label: "Valor", value: <span className="rk-code">{b.entry_value}</span>, copy: b.entry_value },
          { label: "Motivo", value: b.reason || "Sem motivo registrado" },
          { label: b.is_active ? "Bloqueado em" : "Removido em", value: fmtDateTime(blacklistWhen(b)) },
          { label: "Primeiro bloqueio em", value: blacklistFirstBlock(b) ? fmtDateTime(b.created_at) : null, hidden: !blacklistFirstBlock(b) },
          { label: "Bloqueado por", value: b.added_by_name, hidden: !b.added_by_name },
        ]} />
        {!b.is_active && <p className="rk-meta">Quem removeu e o motivo ficam em Sistema, Auditoria.</p>}
      </SheetSection>
      <SheetSection title="Na trilha de bloqueios">
        {trail.isPending ? <p className="rk-none">Procurando registros…</p>
          : trail.isError ? <p className="rk-none" role="alert">Não foi possível ler a trilha. {riskError(trail.error)} <button type="button" className="au-link" onClick={() => void trail.refetch()}>Tentar de novo</button></p>
            : hits.length === 0 ? <p className="rk-none">Nenhuma compra foi barrada por este dado.</p>
              : (
                <>
                  <ul className="rk-list">
                    {hits.map((t) => (
                      <li key={t.id}>
                        <b>{t.customer_email || "E-mail não informado"}</b>
                        <span>{fmtDateTime(t.created_at)}, {t.outcome === "blocked" ? "barrada" : "só registrada"}{t.seller_name ? `, seller ${t.seller_name}` : ""}</span>
                        <p>{trailMatch(t)}</p>
                      </li>
                    ))}
                  </ul>
                  {(trail.data?.total ?? 0) > hits.length && <p className="rk-meta">Mostrando {hits.length} de {count(trail.data?.total ?? 0)}. A lista completa está em Trilha de bloqueios.</p>}
                </>
              )}
      </SheetSection>
    </DetailSheet>
  );
}

/** Bloco de erro antigo, usado por várias telas do admin fora desta área. Fica igual. */
export function ErrorBlock({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-[12px] border border-destructive/30 bg-destructive/5 p-4 text-[13px]">
      <p className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle className="h-4 w-4" /> {title}</p>
      <p className="text-muted-foreground">{friendlyError(error, "Tente de novo em instantes.")}</p>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>Tentar de novo</Button>
    </div>
  );
}
