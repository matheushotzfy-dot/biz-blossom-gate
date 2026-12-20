import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity, FileDown } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, Notice, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, type FilterOption,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { AUDIT_KEY, ExportTooBig, callRpc, downloadCsv, pageArgs, runAuditExport, useRefreshAudit } from "./auditApi";
import { auditCardMeta, auditColumns, auditRowKey, auditRowLabel } from "./AuditList";
import { AuditSheet, type AuditTarget } from "./AuditSheet";
import {
  DEFAULT_FILTERS, PAGE_SIZE, PERIODS, SOURCES, actorName, agoLabel, auditFileName, dayLabel, entityGroups, entityLabel, filtersActive, heroStatus, parseAuditPage, periodText, plural, roleLabel, toAuditCsv,
  type AuditFilters, type AuditItem, type PeriodKey, type SourceFilter,
} from "./auditModel";

/** Sem realtime garantido nas três tabelas, a lista se relê sozinha a cada 30 s. */
export const AUDIT_REFRESH_MS = 30_000;

interface Running { done: number; total: number }
type Sens = "all" | "only";
/** Valor da opção "todos" nos seletores (o Select não aceita valor vazio). */
const ANY = "__all";

const PERIOD_OPTIONS: FilterOption<PeriodKey>[] = PERIODS.map((p) => ({ value: p.value, label: p.value === "all" ? "Todo o período" : p.value === "1" ? "Hoje" : `Últimos ${p.label}` }));
// a primeira opção é a "sem filtro" do kit; o padrão da auditoria é 30 dias, então ele vem primeiro
const PERIOD_SELECT: FilterOption<PeriodKey>[] = [PERIOD_OPTIONS.find((o) => o.value === DEFAULT_FILTERS.period)!, ...PERIOD_OPTIONS.filter((o) => o.value !== DEFAULT_FILTERS.period)];
const SENS_OPTIONS: FilterOption<Sens>[] = [{ value: "all", label: "Todas" }, { value: "only", label: "Só sensíveis" }];

/** O recorte em palavras, para a confirmação da exportação: período, origem e TODO filtro ligado. */
export function exportScope(f: AuditFilters, names: { actor?: string | null; entity?: string | null }): string {
  const parts = [periodText(f.period)];
  if (f.source !== "all") parts.push(`origem ${SOURCES.find((s) => s.value === f.source)?.label.toLowerCase()}`);
  if (f.actor) parts.push(`feitas por ${names.actor ?? "uma conta"}`);
  if (f.entity) parts.push(`alvo ${names.entity ?? "escolhido"}`);
  if (f.sensitive) parts.push("só sensíveis");
  if (f.search.trim()) parts.push(`busca "${f.search.trim()}"`);
  return parts.join(", ");
}

/** Tudo o que administradores, equipe e vendedores fizeram de importante no sistema. Só administrador (a casca só monta para admin). */
export default function AuditCenter(_props: { isAdmin?: boolean }) {
  const refresh = useRefreshAudit();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [filters, setFilters] = useState<AuditFilters>(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AuditTarget | null>(null);
  const [trail, setTrail] = useState<AuditTarget[]>([]);
  const [running, setRunning] = useState<Running | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const debounced = useDebouncedValue(filters.search.trim());
  const applied: AuditFilters = useMemo(() => ({ ...filters, search: debounced }), [filters, debounced]);
  const change = (patch: Partial<AuditFilters>) => { setFilters((f) => ({ ...f, ...patch })); setPage(1); };
  const clear = () => { setFilters(DEFAULT_FILTERS); setPage(1); };

  const q = useQuery({
    queryKey: [...AUDIT_KEY, "page", applied.source, applied.period, applied.actor, applied.entity, applied.sensitive, applied.search, page],
    queryFn: async () => parseAuditPage(await callRpc("get_admin_audit_page", { ...pageArgs(applied), _page: page, _page_size: PAGE_SIZE })),
    placeholderData: keepPreviousData,
    refetchInterval: AUDIT_REFRESH_MS,
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(timer); timer = setTimeout(refresh, 800); };
    const ch = supabase.channel(uniqueChannelName("admin-audit-center"))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "audit_logs" }, bump)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "staff_audit_log" }, bump)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_logs" }, bump)
      .subscribe();
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data = q.data;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const ov = data?.overview ?? null;
  const narrowed = filtersActive(filters);
  const seed: AuditItem | null = useMemo(() => (open ? items.find((i) => i.id === open.id && i.source === open.source) ?? null : null), [items, open]);

  // a página pode ficar além do fim (novos filtros, registros recém-filtrados): volta para a primeira
  useEffect(() => { if (q.data && q.data.items.length === 0 && page > 1) setPage(1); }, [q.data, page]);

  const dash = q.isError ? "Indisponível" : "Carregando";

  const actorOptions: FilterOption<string>[] = useMemo(() => {
    const list = (data?.actors ?? []).filter((a) => !!a.id).map((a) => ({ value: a.id as string, label: `${actorName(a)} (${roleLabel(a.role).toLowerCase()}${a.n ? `, ${count(a.n)}` : ""})` }));
    if (filters.actor && !list.some((o) => o.value === filters.actor)) list.push({ value: filters.actor, label: "Conta escolhida" });
    return [{ value: ANY, label: "Todos os responsáveis" }, ...list];
  }, [data, filters.actor]);

  // todos os tipos de alvo que o servidor mandou para este recorte (mais o escolhido, para ele poder ser desligado)
  const entityOptions: FilterOption<string>[] = useMemo(() => {
    const list = entityGroups(data?.entities ?? []).map((g) => ({ value: g.value, label: `${g.label} (${count(g.n)})` }));
    if (filters.entity && !list.some((o) => o.value === filters.entity)) list.push({ value: filters.entity, label: entityLabel(filters.entity.split(",")[0]) });
    return [{ value: ANY, label: "Todos os alvos" }, ...list];
  }, [data, filters.entity]);

  const openEntry = (t: AuditTarget) => { setTrail([]); setOpen(t); };
  const jump = (t: AuditTarget) => { if (open) setTrail((s) => [...s, open]); setOpen(t); };
  const back = () => { setTrail((s) => { const prev = s[s.length - 1]; if (prev) setOpen(prev); return s.slice(0, -1); }); };

  const startExport = () => {
    setExportError(null);
    const scope = exportScope(filters, {
      actor: actorOptions.find((o) => o.value === filters.actor)?.label.replace(/ \(.*$/, ""),
      entity: entityOptions.find((o) => o.value === filters.entity)?.label.replace(/ \(.*$/, "").toLowerCase(),
    });
    sensitive.confirm(`Exportar ${plural(total, "registro", "registros")} (${scope}) em CSV, no horário de Brasília e sem senhas, chaves nem documentos. A exportação fica registrada nesta auditoria.`, async () => {
      setRunning({ done: 0, total });
      try {
        const out = await runAuditExport(applied, (done, tot) => { if (alive.current) setRunning({ done, total: tot }); }, () => !alive.current);
        if (out.rows.length === 0) { toast.info("Nenhum registro para exportar neste recorte."); return; }
        downloadCsv(auditFileName(applied.period), toAuditCsv(out.rows));
        toast.success(`${plural(out.rows.length, "registro exportado", "registros exportados")}.`);
      } catch (e) {
        if (alive.current) setExportError(e instanceof ExportTooBig ? e.message : friendlyError(e, "Não foi possível exportar. Nenhum arquivo foi baixado."));
      } finally {
        if (alive.current) setRunning(null);
        refresh();
      }
    });
  };

  const tabs = SOURCES.map((s) => ({ value: s.value, label: s.label, count: data ? data.sources[s.value] : null }));

  // período não conta como "filtro" no vazio: sem nada no período, oferece ver o período todo
  const otherFilters = filters.source !== "all" || !!filters.actor || !!filters.entity || !!filters.search.trim() || filters.sensitive;
  const empty = otherFilters
    ? <EmptyState icon={Activity} title="Nenhum registro bate com esses filtros" text="Troque a origem, o responsável, o alvo ou a busca." action={{ label: "Limpar filtros", onClick: clear }} />
    : ov && ov.total > 0
      ? <EmptyState icon={Activity} title={filters.period === "all" ? "Nenhuma ação registrada" : `Nenhuma ação ${filters.period === "1" ? "hoje" : `nos ${periodText(filters.period)}`}`}
          text={ov.last_at ? `A última foi ${agoLabel(ov.last_at)}, em ${dayLabel(ov.last_at)}.` : undefined} action={filters.period !== "all" ? { label: "Ver todo o período", onClick: () => change({ period: "all" }) } : undefined} />
      : <EmptyState icon={Activity} title="Nenhuma ação registrada ainda" text="Quando alguém da equipe ou um vendedor fizer algo importante, o registro aparece aqui." />;

  return (
    <AdminPage
      title="Auditoria"
      description="Quem fez, em quê e o que mudou. A tela só lê; senhas, chaves e documentos nunca aparecem."
      badge={heroStatus(data, q.isError)}
      actions={<AdminButton variant="primary" icon={FileDown} busy={!!running} disabled={q.isPending || q.isError || total === 0} onClick={startExport}>{running ? "Exportando" : "Exportar CSV"}</AdminButton>}
    >
      <StatRow cols={4} label="Números da auditoria">
        <Stat label="Ações hoje" value={ov ? count(ov.today) : "—"} hint={ov ? (ov.last_at ? `Última ${agoLabel(ov.last_at)}` : "Nada registrado") : dash}
          onClick={ov ? () => change({ period: "1" }) : undefined} actionLabel="Mostrar só as de hoje" />
        <Stat label="Últimos 7 dias" value={ov ? count(ov.week) : "—"} hint={ov ? `${count(ov.total)} no total` : dash}
          onClick={ov ? () => change({ period: "7" }) : undefined} actionLabel="Mostrar os últimos 7 dias" />
        <Stat label="Contas ativas" value={ov ? count(ov.actors_week) : "—"} hint={ov ? "Agiram nos últimos 7 dias" : dash} />
        <Stat label="Sensíveis em 7 dias" value={ov ? count(ov.sensitive_week) : "—"} hint={ov ? "Dinheiro, acesso e dados pessoais" : dash}
          onClick={ov ? () => change({ period: "7", sensitive: true }) : undefined} actionLabel="Mostrar as sensíveis dos últimos 7 dias" />
      </StatRow>

      {running && (
        <Notice tone="info">
          <span className="sis-progress">{running.total > 0 ? `Exportando ${count(running.done)} de ${count(running.total)} registros.` : "Preparando a exportação."}</span> Não saia desta tela até o arquivo baixar.
        </Notice>
      )}
      {exportError && <Notice tone="bad">{exportError}</Notice>}

      <ViewTabs<SourceFilter> label="Origem" value={filters.source} onChange={(v) => change({ source: v })} tabs={tabs} panelId="audit-lista" />

      <Toolbar end={<>
        {narrowed && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {data && <ResultCount>{plural(total, "registro", "registros")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar na auditoria" placeholder="Nome, e-mail, código ou ação" value={filters.search} onChange={(v) => change({ search: v.slice(0, 100) })} />
        <FilterSelect<PeriodKey> label="Período" value={filters.period} onChange={(v) => change({ period: v })} options={PERIOD_SELECT} />
        <FilterSelect<string> label="Filtrar por responsável" value={filters.actor ?? ANY} onChange={(v) => change({ actor: v === ANY ? null : v })} options={actorOptions} />
        <FilterSelect<string> label="Filtrar por tipo de alvo" value={filters.entity ?? ANY} onChange={(v) => change({ entity: v === ANY ? null : v })} options={entityOptions} />
        <FilterSelect<Sens> label="Sensíveis" value={filters.sensitive ? "only" : "all"} onChange={(v) => change({ sensitive: v === "only" })} options={SENS_OPTIONS} />
      </Toolbar>

      <div id="audit-lista" role="tabpanel" aria-label="Registros da auditoria">
        <DataTable<AuditItem>
          caption="Registros da auditoria"
          columns={auditColumns}
          rows={items}
          rowKey={auditRowKey}
          onRowClick={(r) => openEntry({ source: r.source, id: r.id })}
          rowLabel={auditRowLabel}
          cardMeta={auditCardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar a auditoria.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={empty}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="registros" />}
        />
      </div>

      <AuditSheet target={open} seed={seed} onClose={() => { setOpen(null); setTrail([]); }} onJump={jump} onBack={back} canGoBack={trail.length > 0} />
      {sensitive.dialog}
    </AdminPage>
  );
}
