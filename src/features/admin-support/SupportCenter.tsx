import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Inbox, LifeBuoy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  DataTable, EmptyState, IdentityCell, Notice, Pager, ResultCount, SearchInput, Stat, StatRow, StatusBadge, Toolbar, ViewTabs, count, type Column,
} from "@/features/admin-ui";
import { useDebouncedValue } from "@/features/admin-antifraud/antifraudModel";
import { agoLabel } from "@/features/admin-errors/errorsModel";
import { formatAgo } from "@/components/support/supportModel";
import { useTicketTyping } from "@/hooks/useTicketTyping";
import { playIncomingBeep } from "@/lib/ticketAttachments";
import { uniqueChannelName } from "@/lib/realtime";
import { friendlyError } from "@/lib/friendlyError";
import { AdminFrame } from "./AdminFrame";
import { TicketSheet } from "./TicketThread";
import { LIST_KEY, callRpc, useRefreshSupport } from "./supportAdminApi";
import {
  FILTER_PILLS, PAGE_SIZE, STAGE_INFO, durationLabel, emptyCopy, isIncomingCustomerMessage, parseSupportPage, previewLine, priorityInfo, sellerName,
  type FilterKey, type TicketRow,
} from "./supportAdminModel";
import "./adminSupport.css";

// o seller vê "Equipe está digitando"; o nome de quem digita não precisa ir junto
const TYPING_ME = { role: "staff" as const, name: "Equipe" };

/** Chamados dos sellers. Vê quem é admin ou tem a permissão de suporte; responder pede também a permissão de responder. */
export default function SupportCenter({ isAdmin = true, hasSupportAccess = false }: { isAdmin?: boolean; hasSupportAccess?: boolean }) {
  if (!isAdmin && !hasSupportAccess) {
    return (
      <AdminFrame title="Suporte">
        <EmptyState icon={LifeBuoy} title="Você não tem acesso ao suporte" text="Peça ao administrador a permissão “Ver chamados de suporte”." />
      </AdminFrame>
    );
  }
  return <Center />;
}

const hot = (r: Pick<TicketRow, "priority">) => r.priority === "urgent" || r.priority === "high";
const newLabel = (n: number) => (n === 1 ? "1 mensagem nova" : `${count(n)} mensagens novas`);

const columns: Column<TicketRow>[] = [
  { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={sellerName(r.user)} secondary={r.user.name ? r.user.email : undefined} /> },
  {
    key: "subject", header: "Assunto", card: "hide", cell: (r) => (
      <span className="asp-subj" data-unread={r.unread_by_staff > 0 ? "true" : undefined}>
        <b>{r.subject}</b>
        <span>{previewLine(r) || "Sem mensagem"}</span>
      </span>
    ),
  },
  {
    key: "stage", header: "Situação", card: "hide", cell: (r) => (
      <span className="asp-state">
        <StatusBadge tone={STAGE_INFO[r.stage].tone}>{STAGE_INFO[r.stage].label}</StatusBadge>
        {hot(r) && <StatusBadge tone={priorityInfo(r.priority).tone}>{priorityInfo(r.priority).label}</StatusBadge>}
      </span>
    ),
  },
  {
    key: "last", header: "Última mensagem", align: "end", tabular: true, card: "aside", cell: (r) => (
      <span className="asp-last">
        <span>{formatAgo(r.last_message_at)}</span>
        {r.unread_by_staff > 0 && <span className="asp-new" title={newLabel(r.unread_by_staff)}>{count(r.unread_by_staff)}<span className="au-sr"> {r.unread_by_staff === 1 ? "mensagem nova" : "mensagens novas"}</span></span>}
      </span>
    ),
  },
];

// no celular o assunto vem logo abaixo do seller, em largura inteira (a linha "Assunto ... valor" espremia o texto)
const cardMeta = (r: TicketRow) => (
  <>
    <span className="asp-subj asp-card-subj" data-unread={r.unread_by_staff > 0 ? "true" : undefined}><b>{r.subject}</b><span>{previewLine(r) || "Sem mensagem"}</span></span>
    <StatusBadge tone={STAGE_INFO[r.stage].tone}>{STAGE_INFO[r.stage].label}</StatusBadge>
    {hot(r) && <StatusBadge tone={priorityInfo(r.priority).tone}>{priorityInfo(r.priority).label}</StatusBadge>}
  </>
);

const rowLabel = (r: TicketRow) => `Abrir chamado “${r.subject}” de ${sellerName(r.user)}${r.unread_by_staff > 0 ? `, ${newLabel(r.unread_by_staff)}` : ""}`;
const rowTone = (r: TicketRow) => (r.stage === "done" ? undefined : r.priority === "urgent" ? "bad" as const : r.priority === "high" ? "warn" as const : undefined);

function Center() {
  const refresh = useRefreshSupport();
  const [filter, setFilter] = useState<FilterKey>("waiting");
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim());
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // um rascunho (e seus arquivos) por chamado: trocar de conversa não leva o texto de uma para a outra
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [draftFiles, setDraftFiles] = useState<Record<string, File[]>>({});
  const openRef = useRef<string | null>(null);
  openRef.current = selectedId;

  const q = useQuery({
    queryKey: [...LIST_KEY, filter, debounced, page],
    queryFn: async () => parseSupportPage(await callRpc("get_admin_support_page", { _filter: filter, _search: debounced || null, _page: page, _page_size: PAGE_SIZE })),
    placeholderData: keepPreviousData,
  });

  const { others, notifyTyping } = useTicketTyping(selectedId, TYPING_ME);

  // mensagem nova, resposta de outro atendente, chamado aberto: atualiza, mas espera a rajada passar
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(timer); timer = setTimeout(() => refresh(), 800); };
    const ch = supabase.channel(uniqueChannelName("admin-support-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "support_tickets" }, bump)
      .on("postgres_changes", { event: "*", schema: "public", table: "ticket_messages" }, (payload) => {
        if (isIncomingCustomerMessage(payload as Parameters<typeof isIncomingCustomerMessage>[0], openRef.current)) playIncomingBeep();
        bump();
      })
      .subscribe();
    return () => { clearTimeout(timer); void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const data = q.data;
  const prog = data?.program ?? null;
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const counts = data?.counts;

  useEffect(() => { if (data && rows.length === 0 && page > 1) setPage(1); }, [data, rows.length, page]);

  const searching = !!debounced;
  const choose = (f: FilterKey) => { setFilter(f); setPage(1); };
  const dash = q.isError && !prog ? "Indisponível" : "Carregando";
  const tabs = useMemo(() => FILTER_PILLS.map((p) => ({ value: p.value, label: p.label, count: counts ? counts[p.value] : null })), [counts]);
  const empty = emptyCopy(filter, searching, (prog?.total ?? 0) > 0);

  const setDraft = (v: string) => { if (selectedId) setDrafts((d) => ({ ...d, [selectedId]: v })); };
  const setFiles = (f: File[]) => { if (selectedId) setDraftFiles((d) => ({ ...d, [selectedId]: f })); };

  return (
    <AdminFrame title="Suporte" description="Chamados dos sellers. A resposta chega para eles na hora, com aviso.">
      <StatRow cols={4} label="Números do suporte">
        <Stat label="Aguardando a equipe" value={prog ? count(prog.waiting) : "—"} tone={prog && prog.waiting > 0 ? "warn" : "neutral"}
          hint={prog ? (prog.waiting_since ? `Mais antigo ${agoLabel(prog.waiting_since)}` : "Nenhum esperando") : dash}
          onClick={() => choose("waiting")} actionLabel="Mostrar os chamados que aguardam a equipe" />
        <Stat label="Mensagens sem ler" value={prog ? count(prog.unread) : "—"}
          hint={prog ? (prog.unread_tickets > 0 ? `Em ${count(prog.unread_tickets)} ${prog.unread_tickets === 1 ? "chamado" : "chamados"}` : "Tudo lido") : dash}
          onClick={() => choose("unread")} actionLabel="Mostrar os chamados com mensagem sem ler" />
        <Stat label="Urgentes abertos" value={prog ? count(prog.urgent) : "—"} tone={prog && prog.urgent > 0 ? "bad" : "neutral"}
          hint={prog ? (prog.urgent > 0 ? "Pedem prioridade" : "Nenhum urgente") : dash}
          onClick={() => choose("urgent")} actionLabel="Mostrar os chamados urgentes" />
        <Stat label="Primeira resposta" value={prog?.median_first_reply_seconds != null ? durationLabel(prog.median_first_reply_seconds) : "—"}
          hint={prog ? (prog.reply_sample > 0 ? "Mediana, últimos 30 dias" : "Sem respostas em 30 dias") : dash} />
      </StatRow>

      {q.isError && data && (
        <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível atualizar os chamados. A lista é da última leitura.</Notice>
      )}

      <ViewTabs<FilterKey> label="Situação dos chamados" value={filter} onChange={choose} tabs={tabs} panelId="asp-lista" />

      <Toolbar end={data ? <ResultCount>{count(total)} {total === 1 ? "chamado" : "chamados"}</ResultCount> : undefined}>
        <SearchInput label="Buscar chamados" placeholder="Seller, assunto ou código" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      </Toolbar>

      <div id="asp-lista" role="tabpanel" aria-label="Lista de chamados">
        <DataTable<TicketRow>
          caption="Chamados"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={(r) => setSelectedId(r.id)}
          rowLabel={rowLabel}
          rowTone={rowTone}
          cardMeta={cardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !data ? { title: "Não foi possível carregar os chamados.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={<EmptyState icon={Inbox} title={empty.title} text={empty.subtitle} action={searching ? { label: "Limpar busca", onClick: () => setSearch("") } : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun={total === 1 ? "chamado" : "chamados"} />}
        />
      </div>

      <TicketSheet id={selectedId} onClose={() => setSelectedId(null)} onOpen={setSelectedId}
        draft={selectedId ? drafts[selectedId] ?? "" : ""} files={selectedId ? draftFiles[selectedId] ?? [] : []} onDraft={setDraft} onFiles={setFiles}
        typing={others} onTyping={notifyTyping} />
    </AdminFrame>
  );
}
