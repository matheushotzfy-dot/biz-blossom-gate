import "@/features/staff/staffAdmin.css";
import { useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  AdminButton, AdminPage, DataTable, DetailSheet, EmptyState, FilterSelect, IdentityCell, InfoList, Notice, Pager, ResultCount, RowActions, SheetSection, StatusBadge, Toolbar, ViewTabs,
  count, useAdminShell, useLastValue, type Column, type Tone,
} from "@/features/admin-ui";
import { usePeople } from "./usePeople";
import { rpcErrorMessage } from "./types";
import { useSensitiveConfirm } from "./useSensitiveConfirm";
import {
  EXECUTED_ON_APPROVAL, REQUEST_ROLE, STAFF_KIND_LABEL, canApproveRequest, payloadOf, requestDirection, requestTitle, staffServerError, when,
} from "@/features/staff/staffModel";

// Continuam exportados daqui para quem já importava (painel da equipe).
export { EXECUTED_ON_APPROVAL, STAFF_KIND_LABEL };

type Status = "pending" | "approved" | "rejected";
type Request = Tables<"staff_action_requests">;
const PAGE_SIZE = 25;
const KINDS = [{ value: "all", label: "Todos os tipos" }, ...Object.entries(STAFF_KIND_LABEL).map(([value, label]) => ({ value, label }))];
const STATUS_BADGE: Record<string, { tone: Tone; label: string }> = { pending: { tone: "warn", label: "Esperando você" }, approved: { tone: "good", label: "Aprovado" }, rejected: { tone: "neutral", label: "Recusado" } };

/** Fila do dono: pedidos que sócios e gerentes mandam. Aprovar troca/liga/desliga adquirente executa na hora. */
export default function StaffRequestsTab({ profiles }: { profiles: Tables<"profiles">[] }) {
  const [status, setStatus] = useState<Status>("pending");
  const [kind, setKind] = useState("all");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  const counts = useQuery({
    queryKey: ["staff-req-counts"],
    queryFn: async () => {
      const one = async (s: Status) => {
        const { count: n, error } = await supabase.from("staff_action_requests").select("id", { count: "exact", head: true }).eq("status", s);
        if (error) throw error;
        return n ?? 0;
      };
      const [pending, approved, rejected] = await Promise.all([one("pending"), one("approved"), one("rejected")]);
      return { pending, approved, rejected };
    },
  });
  const q = useQuery({
    queryKey: ["staff-req", status, kind, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let req = supabase.from("staff_action_requests").select("*", { count: "exact" }).eq("status", status);
      if (kind !== "all") req = req.eq("kind", kind);
      const { data, error, count: total } = await req.order("created_at", { ascending: false }).range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
      if (error) throw new Error(rpcErrorMessage(error));
      return { items: (data ?? []) as Request[], total: total ?? (data ?? []).length };
    },
  });
  // A lista de adquirentes só dá o nome; se falhar, mostramos o começo do código.
  const acqs = useQuery({ queryKey: ["acq-basic"], staleTime: 300_000, queryFn: async () => {
    const { data, error } = await supabase.rpc("list_acquirers_basic");
    if (error) throw error;
    return data ?? [];
  } });

  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const { nameOf, emailOf } = usePeople(profiles, useMemo(() => items.flatMap((r) => [r.requested_by, r.target_seller_id]), [items]));
  const acqName = (id: string | null) => (id ? acqs.data?.find((a) => a.id === id)?.name ?? `Adquirente ${id.slice(0, 8)}` : "");
  const sellerOf = (r: Request) => {
    if (r.target_seller_id) { const e = emailOf(r.target_seller_id); const n = nameOf(r.target_seller_id); return e && !n.includes(e) ? `${n} (${e})` : n; }
    return payloadOf(r.payload).seller_email ?? "";
  };
  const open = items.find((r) => r.id === openId) ?? null;
  const pendingCount = counts.data?.pending;

  const columns: Column<Request>[] = [
    { key: "what", header: "Pedido", cell: (r) => <IdentityCell primary={requestTitle(r.kind, r.payload)} secondary={[sellerOf(r), acqName(r.target_acquirer_id)].filter(Boolean).join(", ") || undefined} /> },
    { key: "who", header: "Quem pediu", cell: (r) => <IdentityCell primary={nameOf(r.requested_by)} secondary={REQUEST_ROLE[r.requested_role] ?? r.requested_role} /> },
    { key: "when", header: status === "pending" ? "Enviado em" : "Decidido em", tabular: true, soft: true, cell: (r) => when(status === "pending" ? r.created_at : r.decided_at ?? r.created_at) },
    { key: "effect", header: status === "pending" ? "Ao aprovar" : "Situação", card: "hide", cell: (r) => (status !== "pending"
      ? <StatusBadge tone={STATUS_BADGE[r.status]?.tone ?? "neutral"}>{STATUS_BADGE[r.status]?.label ?? r.status}</StatusBadge>
      : !canApproveRequest(r.kind, r.payload) ? <StatusBadge tone="bad">Sem direção</StatusBadge>
        : EXECUTED_ON_APPROVAL.has(r.kind) ? <StatusBadge tone="info">É feito na hora</StatusBadge> : <StatusBadge tone="neutral">Só registra</StatusBadge>) },
    { key: "act", header: "", align: "end", cell: (r) => (r.status === "pending" ? <RowActions><AdminButton size="sm" onClick={() => setOpenId(r.id)}>Analisar</AdminButton></RowActions> : null) },
  ];

  return (
    <AdminPage
      title="Pedidos da equipe"
      description="Sócios e gerentes não executam nada sensível: mandam pedidos e só você decide."
      badge={pendingCount === undefined ? null : pendingCount > 0 ? { tone: "warn", label: `${count(pendingCount)} esperando você`, pulse: true } : { tone: "good", label: "Nada esperando você" }}
    >
      <ViewTabs<Status> label="Situação dos pedidos" value={status} onChange={(v) => { setStatus(v); setPage(1); }} panelId="sr-lista" tabs={[
        { value: "pending", label: "Pendentes", count: counts.data?.pending },
        { value: "approved", label: "Aprovados", count: counts.data?.approved },
        { value: "rejected", label: "Recusados", count: counts.data?.rejected },
      ]} />
      <Toolbar end={q.data && <ResultCount>{count(q.data.total)} {q.data.total === 1 ? "pedido" : "pedidos"}</ResultCount>}>
        <FilterSelect label="Filtrar por tipo" value={kind} onChange={(v) => { setKind(v); setPage(1); }} options={KINDS} width={260} />
      </Toolbar>
      <div id="sr-lista" role="tabpanel" aria-label="Lista de pedidos">
        <DataTable<Request>
          caption="Pedidos da equipe"
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          rowLabel={(r) => `Abrir pedido de ${nameOf(r.requested_by)}: ${requestTitle(r.kind, r.payload)}`}
          rowTone={(r) => (r.status === "pending" && !canApproveRequest(r.kind, r.payload) ? "bad" : undefined)}
          cardMeta={(r) => <>{columns[3].cell(r, 0)}<span>{when(r.created_at)}</span></>}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError ? { title: "Não foi possível carregar os pedidos.", text: (q.error as Error).message, onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={<EmptyState icon={Inbox}
            title={status === "pending" ? "Nenhum pedido esperando você" : status === "approved" ? "Nenhum pedido aprovado" : "Nenhum pedido recusado"}
            text={kind !== "all" ? "Troque o filtro de tipo para ver os outros." : status === "pending" ? "Quando um sócio ou gerente pedir algo, aparece aqui." : undefined} />}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={q.data?.total ?? 0} onPage={setPage} busy={q.isFetching} noun="pedidos" />}
        />
      </div>
      <RequestSheet request={open} onClose={() => setOpenId(null)} requester={(r) => nameOf(r.requested_by)} seller={sellerOf} acquirer={acqName} />
    </AdminPage>
  );
}

function RequestSheet({ request, onClose, requester, seller, acquirer }: {
  request: Request | null; onClose: () => void; requester: (r: Request) => string; seller: (r: Request) => string; acquirer: (id: string | null) => string;
}) {
  const r = useLastValue(request);
  const qc = useQueryClient();
  const shell = useAdminShell();
  const { confirm, dialog } = useSensitiveConfirm();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forId, setForId] = useState<string | null>(null);
  if (r && r.id !== forId) { setForId(r.id); setNote(""); setNoteError(null); setBusy(false); }
  if (!r) return null;

  const title = requestTitle(r.kind, r.payload);
  const dir = requestDirection(r.kind, r.payload);
  const executes = EXECUTED_ON_APPROVAL.has(r.kind);
  const approvable = canApproveRequest(r.kind, r.payload);
  const sellerText = seller(r);
  const acq = acquirer(r.target_acquirer_id);
  const effect = r.kind === "acquirer_change" ? `${sellerText || "O seller"} passa para ${acq || "a adquirente pedida"}.`
    : r.kind === "acquirer_toggle" ? (dir ? `${dir === "on" ? "Liga" : "Desliga"} ${acq || "a adquirente"} para todos os sellers.` : "") : "";

  const decide = (approve: boolean) => {
    if (busy) return;
    const clean = note.trim();
    if (!approve && clean.length < 5) { setNoteError("Explique o motivo da recusa em pelo menos 5 caracteres."); return; }
    if (approve && !approvable) return;
    setNoteError(null);
    const desc = approve
      ? executes ? `Aprovar "${title}". ${effect} A mudança é feita agora.` : `Aprovar "${title}". Só registramos a sua decisão: a mudança em si fica por sua conta.`
      : `Recusar "${title}". O pedido sai da fila com a sua explicação.`;
    confirm(desc, async () => {
      setBusy(true);
      const { error } = await supabase.rpc("admin_decide_staff_action", { _id: r.id, _approve: approve, _note: clean || undefined });
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["staff-req"] });
      void qc.invalidateQueries({ queryKey: ["staff-req-counts"] });
      void qc.invalidateQueries({ queryKey: ["admin-queues"] });
      if (error) { toast.error(staffServerError(error, rpcErrorMessage(error))); return; }
      toast.success(approve ? "Pedido aprovado." : "Pedido recusado.");
      onClose();
    });
  };

  const st = STATUS_BADGE[r.status] ?? { tone: "neutral" as Tone, label: r.status };
  const pending = r.status === "pending";
  return (
    <>
      <DetailSheet open={!!request} onClose={onClose} title={title} subtitle={`${REQUEST_ROLE[r.requested_role] ?? r.requested_role} ${requester(r)}, ${when(r.created_at)}`} badge={{ tone: st.tone, label: st.label }}
        footer={pending ? <>
          <AdminButton variant="danger" disabled={busy} onClick={() => decide(false)}>Recusar</AdminButton>
          <AdminButton variant="primary" busy={busy} disabled={!approvable} onClick={() => decide(true)}>Aprovar</AdminButton>
        </> : undefined}>
        <SheetSection title="Pedido">
          <InfoList items={[
            { label: "Tipo", value: STAFF_KIND_LABEL[r.kind] ?? r.kind },
            { label: "O que pede", value: dir === "on" ? "Ligar" : dir === "off" ? "Desligar" : "Não diz", hidden: r.kind !== "acquirer_toggle", tone: dir ? undefined : "bad" },
            { label: "Seller", value: sellerText, hidden: !sellerText },
            { label: "Adquirente", value: acq, hidden: !acq },
            { label: "Pedido por", value: `${requester(r)} (${(REQUEST_ROLE[r.requested_role] ?? r.requested_role).toLowerCase()})` },
            { label: "Enviado em", value: when(r.created_at) },
            { label: "Decidido em", value: when(r.decided_at), hidden: !r.decided_at },
          ]} />
        </SheetSection>
        <SheetSection title="Motivo"><p className="ae-quote">{r.reason}</p></SheetSection>
        {r.decision_note && <SheetSection title="Sua decisão"><p className="ae-quote">{r.decision_note}</p></SheetSection>}
        {pending && (
          <SheetSection title="Decidir">
            <div className="ae-stack">
              {!approvable ? <Notice tone="bad">O pedido não diz se é para ligar ou desligar. Recuse e peça para mandar de novo.</Notice>
                : executes ? <Notice tone="warn">Ao aprovar, a mudança é feita na hora. {effect}</Notice>
                  : <Notice tone="info" action={sellerText && shell.navigate ? { label: "Abrir Sellers", onClick: () => shell.navigate?.("sellers") } : undefined}>Ao aprovar, só registramos a sua decisão. A mudança em si não é aplicada sozinha.</Notice>}
              <div className="ae-field">
                <label htmlFor={`sr-note-${r.id}`}>Observação (obrigatória para recusar)</label>
                <textarea id={`sr-note-${r.id}`} className="au-input" rows={3} maxLength={1000} value={note} aria-invalid={!!noteError || undefined}
                  onChange={(e) => { setNote(e.target.value); if (noteError) setNoteError(null); }} />
                {noteError ? <p className="ae-error" role="alert">{noteError}</p> : <p className="ae-hint">Quem pediu lê a observação no painel.</p>}
              </div>
            </div>
          </SheetSection>
        )}
      </DetailSheet>
      {dialog}
    </>
  );
}
