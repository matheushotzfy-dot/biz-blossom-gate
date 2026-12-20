import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Inbox, Megaphone, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, Pager, ResultCount, RowMenu, SearchInput, Stat, StatRow, Toolbar, ViewTabs,
  count, percent, type BadgeSpec, type FilterOption,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { agoLabel, sizeLabel } from "@/features/admin-errors/errorsModel";
import { plural } from "@/features/admin-sistema/parts";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { AvisoSheet } from "./AvisoSheet";
import { CleanDialog } from "./CleanDialog";
import { ComposeDialog, type ComposeDraft } from "./ComposeDialog";
import { NotifSheet } from "./NotifSheet";
import { avisoCardMeta, avisoColumns, avisoRowLabel, notifCardMeta, notifColumns, notifRowLabel } from "./NotificationsList";
import { NOTIFS_KEY, callRpc, useRefreshNotifications } from "./notificationsApi";
import { BIG_TABLE_BYTES, PAGE_SIZE, VIEW_PILLS, parseNotificationsPage, readPct, typeInfo, type AvisoItem, type BatchDetail, type NotifItem, type ViewKey } from "./notificationsModel";

/** O realtime de `notifications` existe, mas a lista também se relê a cada 30 s (o "Atualizar" da casca relê na hora). */
export const NOTIFS_REFRESH_MS = 30_000;

/** Avisos para os sellers e tudo o que o sistema avisou a eles. Só administrador (a casca só monta para admin). */
export default function NotificationsCenter(_props: { isAdmin?: boolean }) {
  const refresh = useRefreshNotifications();
  const [view, setView] = useState<ViewKey>("avisos");
  const [type, setType] = useState<string>("all");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openNotif, setOpenNotif] = useState<NotifItem | null>(null);

  const q = useQuery({
    queryKey: [...NOTIFS_KEY, view, view === "todas" ? type : "all", debounced, page],
    queryFn: async () => parseNotificationsPage(await callRpc("get_admin_notifications_page", {
      _view: view, _type: view === "todas" && type !== "all" ? type : null, _search: debounced || null, _page: page, _page_size: PAGE_SIZE,
    })),
    placeholderData: keepPreviousData,
    refetchInterval: NOTIFS_REFRESH_MS,
  });

  // chegou venda nova, o seller leu um aviso, alguém recolheu: atualiza, mas espera a rajada passar
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ch = supabase.channel(uniqueChannelName("admin-notifications-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications" }, () => { clearTimeout(timer); timer = setTimeout(refresh, 1500); })
      .subscribe();
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prog = q.data?.program ?? null;
  const total = q.data?.total ?? 0;
  const typeCounts = q.data?.types ?? {};
  // o dado em tela pode ser da outra visão (placeholder ao trocar de aba): aí é carregando, nunca "nenhum"
  const otherView = !!q.data && q.data.view !== view;
  const avisos = q.data && !otherView ? q.data.avisos : [];
  const todas = q.data && !otherView ? q.data.todas : [];
  const rows = view === "avisos" ? avisos : todas;
  const seed: AvisoItem | null = useMemo(() => avisos.find((a) => a.batch_id === openId) ?? null, [avisos, openId]);

  useEffect(() => { if (q.data && !otherView && rows.length === 0 && page > 1) setPage(1); }, [q.data, otherView, rows.length, page]);

  const filtersActive = !!debounced || (view === "todas" && type !== "all");
  const clear = () => { setSearch(""); setType("all"); setPage(1); };
  const dash = q.isError ? "Indisponível" : "Carregando";
  const readPctAll = prog && prog.avisos_rows > 0 ? readPct(prog.avisos_read, prog.avisos_rows) : null;

  const badge: BadgeSpec | null = !prog ? (q.isError ? { tone: "bad", label: "Não foi possível carregar" } : null)
    : prog.size_bytes >= BIG_TABLE_BYTES ? { tone: "warn", label: `Registro grande: ${sizeLabel(prog.size_bytes)}` } : null;

  // só os tipos que existem nesta busca (mais o escolhido, para ele poder ser desligado)
  const typeOptions: FilterOption<string>[] = useMemo(() => {
    const list = Object.entries(typeCounts).filter(([, c]) => c > 0)
      .sort((a, b) => b[1] - a[1] || typeInfo(a[0]).label.localeCompare(typeInfo(b[0]).label, "pt-BR"))
      .map(([t, c]) => ({ value: t, label: `${typeInfo(t).label} (${count(c)})` }));
    if (type !== "all" && !list.some((o) => o.value === type)) list.push({ value: type, label: typeInfo(type).label });
    return [{ value: "all", label: "Todos os tipos" }, ...list];
  }, [typeCounts, type]);

  const compose = (d: ComposeDraft | null = null) => { setDraft(d); setComposing(true); };
  const resend = (d: BatchDetail) => {
    const one = d.recipients === 1 && d.items[0] ? { user_id: d.items[0].user_id, name: d.items[0].name, email: d.items[0].email } : null;
    setOpenId(null);
    compose({ audience: one ? "one" : "all", seller: one, type: d.type, title: d.title, message: d.message, link: d.link_path });
  };

  const tabs = VIEW_PILLS.map((p) => ({ value: p.value, label: p.label, count: prog ? (p.value === "avisos" ? prog.avisos : prog.total) : null }));
  const loading = q.isPending || otherView;
  const error = q.isError && !q.isFetching ? { title: "Não foi possível carregar as notificações.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch() } : null;
  const footer = <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} />;
  const filteredEmpty = <EmptyState icon={Inbox} title="Nada bate com esses filtros" text="Troque o tipo ou a busca." action={{ label: "Limpar filtros", onClick: clear }} />;

  return (
    <AdminPage
      title="Avisos aos sellers"
      description="Avisos da equipe e notificações automáticas, como venda aprovada e saque pago."
      badge={badge}
      actions={<>
        <RowMenu label="Mais ações das notificações" items={[
          { label: "Apagar notificações lidas", danger: true, disabled: !prog || prog.read === 0, onSelect: () => setCleaning(true) },
        ]} />
        <AdminButton variant="primary" icon={Send} onClick={() => compose()}>Novo aviso</AdminButton>
      </>}
    >
      <StatRow cols={4} label="Números das notificações">
        <Stat label="Avisos enviados" value={prog ? count(prog.avisos) : "—"} hint={prog ? (prog.last_sent ? `Último ${agoLabel(prog.last_sent)}` : "Nenhum ainda") : dash} />
        <Stat label="Leitura dos avisos" value={prog && readPctAll !== null ? percent(readPctAll, 0) : "—"} tone={readPctAll !== null && readPctAll < 50 ? "warn" : "neutral"}
          hint={prog ? (prog.avisos_rows > 0 ? `${count(prog.avisos_read)} de ${count(prog.avisos_rows)}` : "Sem avisos") : dash} />
        <Stat label="Notificações guardadas" value={prog ? count(prog.total) : "—"} tone={prog && prog.size_bytes >= BIG_TABLE_BYTES ? "warn" : "neutral"}
          hint={prog ? `${sizeLabel(prog.size_bytes)} no banco` : dash} />
        <Stat label="Nas últimas 24 h" value={prog ? count(prog.last_24h) : "—"} hint={prog ? plural(prog.unread, "não lida", "não lidas") : dash} />
      </StatRow>

      <ViewTabs<ViewKey> label="Visões" value={view} onChange={(v) => { setView(v); setType("all"); setPage(1); }} tabs={tabs} panelId="notifs-lista" />

      <Toolbar end={<>
        {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clear}>Limpar filtros</AdminButton>}
        {q.data && !otherView && <ResultCount>{view === "avisos" ? plural(total, "aviso", "avisos") : plural(total, "notificação", "notificações")}</ResultCount>}
      </>}>
        <SearchInput label="Buscar notificações" placeholder={view === "avisos" ? "Título ou texto do aviso" : "Texto, nome ou e-mail do seller"} value={search}
          onChange={(v) => { setSearch(v); setPage(1); }} />
        {view === "todas" && <FilterSelect<string> label="Filtrar por tipo" value={type} onChange={(v) => { setType(v); setPage(1); }} options={typeOptions} />}
      </Toolbar>

      <div id="notifs-lista" role="tabpanel" aria-label={view === "avisos" ? "Avisos enviados" : "Todas as notificações"}>
        {view === "avisos" ? (
          <DataTable<AvisoItem>
            caption="Avisos enviados"
            columns={avisoColumns}
            rows={avisos}
            rowKey={(a) => a.batch_id}
            onRowClick={(a) => setOpenId(a.batch_id)}
            rowLabel={avisoRowLabel}
            cardMeta={avisoCardMeta}
            loading={loading}
            stale={q.isPlaceholderData && !otherView}
            error={error}
            empty={filtersActive ? filteredEmpty
              : <EmptyState icon={Megaphone} title="Nenhum aviso enviado ainda" text="Quando você mandar um aviso aos sellers, ele aparece aqui com quem já leu." action={{ label: "Escrever o primeiro aviso", onClick: () => compose() }} />}
            footer={footer}
          />
        ) : (
          <DataTable<NotifItem>
            caption="Todas as notificações"
            columns={notifColumns}
            rows={todas}
            rowKey={(n) => n.id}
            onRowClick={setOpenNotif}
            rowLabel={notifRowLabel}
            cardMeta={notifCardMeta}
            loading={loading}
            stale={q.isPlaceholderData && !otherView}
            error={error}
            empty={filtersActive ? filteredEmpty
              : <EmptyState icon={Inbox} title="Nenhuma notificação guardada" text="As notificações automáticas e os avisos aparecem aqui assim que alguém receber a primeira." />}
            footer={footer}
          />
        )}
      </div>

      <AvisoSheet batchId={openId} seed={seed} onClose={() => setOpenId(null)} onResend={resend} />
      <NotifSheet item={openNotif} onClose={() => setOpenNotif(null)} onOpenAviso={(id) => { setOpenNotif(null); setOpenId(id); }} />
      <ComposeDialog open={composing} initial={draft} onClose={() => setComposing(false)} />
      <CleanDialog open={cleaning} onClose={() => setCleaning(false)} readOld={prog?.read_old ?? 0} readAll={prog?.read ?? 0} />
    </AdminPage>
  );
}
