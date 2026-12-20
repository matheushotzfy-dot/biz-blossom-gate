import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bug, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useConfirm } from "@/components/seller-ui/confirm";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, Notice, Pager, ResultCount, RowMenu, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, type BadgeSpec, type FilterOption,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { plural } from "@/features/admin-sistema/parts";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { DeleteDialog } from "./DeleteDialog";
import { ERRORS_KEY, callRpc, useRefreshErrors, useSetResolved } from "./errorsApi";
import { errorCardMeta, errorColumns, errorRowLabel, errorRowTone } from "./ErrorsList";
import { ErrorSheet } from "./ErrorSheet";
import {
  AREAS, PAGE_SIZE, STATUS_PILLS, dayLabel, oldScopePossible, openAgeLabel, parseErrorsPage, resolveAllText, sizeLabel,
  type AreaFilter, type ErrItem, type StatusFilter,
} from "./errorsModel";

/** Sem realtime garantido (a tabela pode não estar na publicação), a lista se relê sozinha a cada 30 s. */
export const ERRORS_REFRESH_MS = 30_000;

const AREA_OPTIONS: FilterOption<AreaFilter>[] = [{ value: "all", label: "Todas as partes" }, ...AREAS.map((a) => ({ value: a.value as AreaFilter, label: a.label }))];

/** Erros que o site mostrou para vendedores, alunos e compradores. Só administrador (a casca só monta para admin). */
export default function ErrorsCenter(_props: { isAdmin?: boolean }) {
  const refresh = useRefreshErrors();
  const set = useSetResolved();
  const confirm = useConfirm();
  const [status, setStatus] = useState<StatusFilter>("open");
  const [area, setArea] = useState<AreaFilter>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [resolvingAll, setResolvingAll] = useState(false);

  const q = useQuery({
    queryKey: [...ERRORS_KEY, status, area, debounced, page],
    queryFn: async () => parseErrorsPage(await callRpc("get_admin_error_logs_page", { _status: status, _area: area === "all" ? null : area, _search: debounced || null, _page: page, _page_size: PAGE_SIZE })),
    placeholderData: keepPreviousData,
    refetchInterval: ERRORS_REFRESH_MS,
  });

  /* Quantos abertos "Resolver abertos" vai atingir: os abertos da parte escolhida, sem a busca (a RPC de resolver só filtra por parte). */
  const openQ = useQuery({
    queryKey: [...ERRORS_KEY, "open-count", area],
    enabled: area !== "all",
    queryFn: async () => parseErrorsPage(await callRpc("get_admin_error_logs_page", { _status: "open", _area: area, _search: null, _page: 1, _page_size: 1 })).summary.open,
    refetchInterval: ERRORS_REFRESH_MS,
  });

  useEffect(() => {
    const ch = supabase.channel(uniqueChannelName("admin-error-logs-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "error_logs" }, () => refresh())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;
  const prog = q.data?.program ?? null;
  const seed: ErrItem | null = useMemo(() => items.find((i) => i.id === openId) ?? null, [items, openId]);

  // resolver o último erro de uma página deixa a página vazia: volta para a primeira
  useEffect(() => { if (q.data && q.data.items.length === 0 && page > 1) setPage(1); }, [q.data, page]);

  const filtersActive = area !== "all" || !!debounced;
  const clear = () => { setArea("all"); setSearch(""); setPage(1); };
  const dash = q.isError ? "Indisponível" : "Carregando";

  /* Abertos que o botão vai resolver: todos do site, ou os da parte escolhida (consulta própria). */
  const openTarget: number | null = area === "all" ? (prog ? prog.open : null) : openQ.data ?? null;
  const canResolveAll = openTarget !== null && openTarget > 0;

  const badge: BadgeSpec | null = !prog ? (q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : prog.open > 0 ? { tone: "warn", label: plural(prog.open, "erro aberto", "erros abertos") }
      : prog.total === 0 ? null : { tone: "good", label: "Nenhum erro aberto" };

  const resolveAll = async () => {
    const ok = await confirm.ask({
      title: resolveAllText(area, openTarget), tone: "warning", icon: <CheckCheck className="h-5 w-5" />, confirmLabel: "Marcar como resolvidos",
      description: `${debounced ? "A busca não entra: vale para todos os abertos" + (area === "all" ? " do site" : " desta parte") + ". " : ""}Isso só marca os erros como vistos, não corrige a causa de nenhum. Se um deles voltar a acontecer, ele reabre sozinho. Fica na auditoria.`,
    });
    if (!ok) return;
    setResolvingAll(true);
    try {
      const out = (await callRpc("admin_resolve_all_errors", { _area: area === "all" ? null : area })) as { resolved?: number } | null;
      const c = Number(out?.resolved ?? 0);
      toast.success(`${c.toLocaleString("pt-BR")} ${c === 1 ? "erro marcado como resolvido" : "erros marcados como resolvidos"}.`);
      refresh();
    } catch (e) { toast.error(friendlyError(e, "Não foi possível resolver os erros. Nada mudou.")); }
    finally { setResolvingAll(false); }
  };

  const columns = useMemo(() => errorColumns({
    onToggle: (r) => set.mutate({ id: r.id, resolved: !r.resolved }),
    busyId: set.isPending ? set.variables?.id ?? null : null,
  }), [set]);

  const tabs = STATUS_PILLS.map((p) => ({ value: p.value, label: p.label, count: s ? s[p.value] : null }));

  const empty = filtersActive
    ? <EmptyState icon={Bug} title="Nenhum erro bate com esses filtros" text="Troque a parte do site ou a busca." action={{ label: "Limpar filtros", onClick: clear }} />
    : status === "open" && prog && prog.total > 0
      ? <EmptyState icon={CheckCheck} title="Nenhum erro aberto" text="Tudo o que o site registrou já foi resolvido. Se um erro voltar a acontecer, ele aparece aqui de novo." action={{ label: "Ver resolvidos", onClick: () => { setStatus("resolved"); setPage(1); } }} />
      : status === "resolved" && prog && prog.total > 0
        ? <EmptyState icon={CheckCheck} title="Nenhum erro resolvido" text="Os erros que alguém marcar como resolvidos aparecem aqui." />
        : <EmptyState icon={CheckCheck} title="Nenhum erro registrado ainda" text="Quando uma tela do site quebrar para alguém, o erro aparece aqui." />;

  return (
    <AdminPage
      title="Erros do site"
      description="Erros que o navegador registrou. O mesmo erro repetido vira uma linha só."
      badge={badge}
      actions={<>
        <RowMenu label="Mais ações dos erros" items={[
          { label: "Apagar erros resolvidos", danger: true, disabled: !prog || prog.resolved === 0, onSelect: () => setDeleting(true) },
        ]} />
        <AdminButton variant="primary" icon={CheckCheck} busy={resolvingAll} disabled={!canResolveAll} onClick={() => void resolveAll()}>
          {openTarget !== null && openTarget > 0 && area !== "all" ? `Resolver ${count(openTarget)} abertos` : "Resolver abertos"}
        </AdminButton>
      </>}
    >
      <StatRow cols={4} label="Números dos erros">
        <Stat label="Abertos" value={prog ? count(prog.open) : "—"} tone={prog && prog.open > 0 ? "warn" : "neutral"}
          hint={prog ? (prog.open > 0 ? plural(prog.occurrences_open, "ocorrência", "ocorrências") : "Nenhum aberto") : dash} />
        <Stat label="Na última hora" value={prog ? count(prog.seen_last_hour) : "—"} hint={prog ? `${count(prog.seen_today)} hoje` : dash} />
        <Stat label="Contas afetadas" value={prog ? count(prog.affected_users) : "—"} hint={prog ? "No mínimo" : dash} />
        <Stat label="Aberto há mais tempo" value={prog?.oldest_open ? openAgeLabel(prog.oldest_open) : "—"}
          hint={prog ? (prog.oldest_open ? `Desde ${dayLabel(prog.oldest_open)}` : "Nada aberto") : dash} />
      </StatRow>

      <Notice tone="info" details={<>
        Só chegam aqui erros que o navegador captura: tela que quebrou e erro no código da página. Falhas de pagamento e erros das funções do servidor não são gravados aqui. Quem não estava logado aparece como visitante.
        {prog && <> O registro ocupa {sizeLabel(prog.size_bytes)}{prog.oldest ? ` e o mais antigo é de ${dayLabel(prog.oldest)}` : ""}. Nada é apagado sozinho: apague os resolvidos em Mais ações.</>}
      </>}>
        Um erro resolvido que volta a acontecer reabre sozinho.
      </Notice>

      <ViewTabs<StatusFilter> label="Situação dos erros" value={status} onChange={(v) => { setStatus(v); setPage(1); }} tabs={tabs} panelId="errors-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && <ResultCount>{plural(total, "erro", "erros")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar erros" placeholder="Mensagem, página, nome ou e-mail" value={search} onChange={(v) => { setSearch(v.slice(0, 120)); setPage(1); }} />
        <FilterSelect<AreaFilter> label="Filtrar por parte do site" value={area} onChange={(v) => { setArea(v); setPage(1); }} options={AREA_OPTIONS} />
      </Toolbar>

      <div id="errors-lista" role="tabpanel" aria-label="Lista de erros">
        <DataTable<ErrItem>
          caption="Erros registrados"
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          rowLabel={errorRowLabel}
          rowTone={errorRowTone}
          cardMeta={errorCardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.isFetching ? { title: "Não foi possível carregar os erros.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null}
          empty={empty}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun="erros" />}
        />
      </div>

      <ErrorSheet id={openId} seed={seed} onClose={() => setOpenId(null)} />
      <DeleteDialog open={deleting} onClose={() => setDeleting(false)} resolved={prog?.resolved ?? 0} oldPossible={oldScopePossible(prog?.oldest ?? null)} />
      {confirm.dialog}
    </AdminPage>
  );
}
