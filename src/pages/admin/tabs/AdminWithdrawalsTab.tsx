import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpDown, ListChecks, XCircle } from "lucide-react";
import { toast } from "sonner";
import { endOfDay, startOfDay } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

type Withdrawal = Tables<"withdrawals">;
import { useAuth } from "@/hooks/useAuth";
import { useReason } from "@/components/seller-ui/confirm";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import { adminWriteError, alreadyDecided, needsPassword } from "@/features/admin-finance/adminWrites";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { friendlyError } from "@/lib/friendlyError";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, MoneyCell, Notice, Pager, ResultCount, SearchInput,
  Stat, StatRow, Toolbar, ViewTabs, count, money, useAdminShell, type BadgeSpec, type Column,
} from "@/features/admin-ui";
import { usePeople } from "@/features/admin-finance/usePeople";
import { AdjustmentDialog } from "@/features/admin-withdrawals/AdjustmentDialog";
import { AutoApprovalDialog } from "@/features/admin-withdrawals/AutoApprovalDialog";
import { CryptoSendDialog } from "@/features/admin-crypto/CryptoSendDialog";
import { HashFixDialog } from "@/features/admin-withdrawals/HashFixDialog";
import { WithdrawalSheet } from "@/features/admin-withdrawals/WithdrawalSheet";
import { wdCardMeta, wdColumns, wdRowLabel, wdRowTone, type RowContext } from "@/features/admin-withdrawals/WithdrawalRows";
import {
  ADJUSTMENTS_CAP, SCAN_CAP, WD_KEY, useAdjustments, useAutoWithdraw, useWithdrawalRow, useWithdrawalsList, useWithdrawalsOverview, type WdPageParams, type WdStatusParam,
} from "@/features/admin-withdrawals/withdrawalsApi";
import {
  PAYOUTS_AVAILABLE, PROOF_TYPES, fmtDateTime, groupOf, payBlockReason, proofProblem, rejectSummary, serverMessage, stateOfItem,
  waitingLabel, withdrawalAlerts, type Adjustment, type RejectOutcome, type WdItem,
} from "@/features/admin-withdrawals/withdrawalsModel";

type StatusFilter = WdStatusParam;
type View = StatusFilter | "adjustments";
type TypeFilter = "all" | "pix" | "pix_copy_paste" | "crypto";
type AlertFilter = "all" | "flagged" | "blocked" | "new_seller" | "high_value";
type OriginFilter = "all" | "manual" | "auto";
type AdjFilter = "all" | "credit" | "debit";

const PAGE_SIZE = 25;

interface Props {
  /** Carga da casca: a tela tem leitura própria e usa a troca desta lista (realtime e recarga do minuto) como sinal para reler. */
  withdrawals: Tables<"withdrawals">[];
  profiles: Tables<"profiles">[];
  onReload: () => void | Promise<void>;
}

const TYPES: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "Todos os tipos" }, { value: "pix", label: "Pix por chave" }, { value: "pix_copy_paste", label: "Pix copia e cola" }, { value: "crypto", label: "Cripto" },
];
const ALERTS: { value: AlertFilter; label: string }[] = [
  { value: "all", label: "Todos os alertas" }, { value: "flagged", label: "Com alerta" }, { value: "blocked", label: "Bloqueio ou congelamento" },
  { value: "new_seller", label: "Sellers novos" }, { value: "high_value", label: "Acima de R$ 50 mil" },
];
const ORIGINS: { value: OriginFilter; label: string }[] = [
  { value: "all", label: "Qualquer origem" }, { value: "manual", label: "Pedido do seller" }, { value: "auto", label: "Saque automático" },
];

/**
 * Saques: a fila dos pedidos dos sellers e os ajustes de saldo. A fila vem paginada do servidor
 * (`get_admin_withdrawals_page`): pendentes de qualquer data, decididos pela data da decisão dentro do período, com o
 * resumo por situação e a fila inteira para os números do topo. Alerta e origem o servidor não filtra: com um deles
 * ligado a tela lê a lista toda daquela situação (até 2.000) e pagina aqui.
 */
export default function AdminWithdrawalsTab({ withdrawals, profiles, onReload }: Props) {
  const { user } = useAuth();
  const shell = useAdminShell();
  const queryClient = useQueryClient();
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm();

  const range = useMemo(() => {
    if (shell.period?.range) return shell.period.range;
    const t = todayInSaoPaulo();
    return { from: startOfDay(t), to: endOfDay(t) };
  }, [shell.period?.range]);
  const from = range.from.toISOString();
  const to = range.to.toISOString();

  const [view, setView] = useState<View>("pending");
  const status: StatusFilter = view === "adjustments" ? "pending" : view;
  const setStatus = (v: StatusFilter) => setView(v);
  const [type, setType] = useState<TypeFilter>("all");
  const [alert, setAlert] = useState<AlertFilter>("all");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Map<string, WdItem>>(new Map());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [openSnap, setOpenSnap] = useState<WdItem | null>(null);
  const [cryptoSend, setCryptoSend] = useState<WdItem | null>(null);
  const [hashFix, setHashFix] = useState<WdItem | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [autoSeller, setAutoSeller] = useState<string | null>(null);
  const [adjSearch, setAdjSearch] = useState("");
  const [adjType, setAdjType] = useState<AdjFilter>("all");
  const [adjPage, setAdjPage] = useState(1);
  const rejecting = useRef(false);
  const proofInput = useRef<HTMLInputElement>(null);
  const proofTarget = useRef<Withdrawal | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => { const v = search.trim().slice(0, 120); setTerm((old) => (old === v ? old : v)); }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const scan = view !== "adjustments" && (alert !== "all" || origin !== "all");
  const params: WdPageParams = { status, type, search: term, from, to, page: scan ? 1 : page, pageSize: PAGE_SIZE };
  const listQ = useWithdrawalsList(params, scan);
  const overviewQ = useWithdrawalsOverview(from, to);
  const rowQ = useWithdrawalRow(openId);
  const autoQ = useAutoWithdraw();
  const adjQ = useAdjustments();

  /* A casca recarregou (realtime, minuto, "Atualizar"): relê o que esta tela leu sozinha. */
  const firstSignal = useRef(true);
  useEffect(() => {
    if (firstSignal.current) { firstSignal.current = false; return; }
    void queryClient.invalidateQueries({ queryKey: WD_KEY });
  }, [withdrawals, queryClient]);

  const items = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  const adjustments = useMemo(() => adjQ.data ?? [], [adjQ.data]);
  const wantedIds = useMemo(() => [
    ...items.flatMap((w) => [w.seller_name ? null : w.user_id, w.processed_by]),
    ...adjustments.flatMap((a) => [a.user_id, a.admin_user_id]),
  ], [items, adjustments]);
  const { nameOf: personName, emailOf: personEmail, lookupFailed, retry: retryPeople } = usePeople(profiles, wantedIds);
  const sellerOf = useMemo(() => new Map(items.map((w) => [w.user_id, { name: w.seller_name, email: w.seller_email }])), [items]);
  const nameOf = useCallback((id: string) => sellerOf.get(id)?.name || personName(id), [sellerOf, personName]);
  const emailOf = useCallback((id: string) => sellerOf.get(id)?.email || personEmail(id), [sellerOf, personEmail]);
  const autoOf = useCallback((id: string) => (autoQ.data ?? []).find((c) => c.user_id === id), [autoQ.data]);

  const now = useMemo(() => Date.now(), [listQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const alertsOf = useCallback((w: WdItem) => withdrawalAlerts(Number(w.amount) || 0, stateOfItem(w), w.seller_created_at, now), [now]);
  const payBlockOf = useCallback((w: WdItem) => payBlockReason(alertsOf(w), stateOfItem(w)), [alertsOf]);

  /* ── Lista da página: do servidor, ou filtrada aqui quando há filtro de alerta ou origem ── */
  const localRows = useMemo(() => {
    if (!scan) return items;
    return items.filter((w) => {
      if (origin !== "all" && (w.origin || "manual") !== origin) return false;
      if (alert === "all") return true;
      const a = groupOf(w.status) === "pending" ? alertsOf(w) : [];
      if (alert === "flagged") return a.length > 0;
      if (alert === "blocked") return a.some((x) => x.tone === "bad");
      if (alert === "new_seller") return a.some((x) => x.code === "new_seller");
      return a.some((x) => x.code === "high_value");
    });
  }, [scan, items, origin, alert, alertsOf]);
  const total = scan ? localRows.length : listQ.data?.total ?? 0;
  const pageRows = useMemo(() => (scan ? localRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : localRows), [scan, localRows, page]);
  const filtersActive = type !== "all" || alert !== "all" || origin !== "all" || !!search.trim();
  const clearFilters = () => { setType("all"); setAlert("all"); setOrigin("all"); setSearch(""); setTerm(""); };

  useEffect(() => { setPage(1); }, [status, type, alert, origin, term]);
  useEffect(() => {
    if (!listQ.data) return;
    const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > last) setPage(last);
  }, [total, page, listQ.data]);

  /* Ficha: o item da lista (ou o último visto) + a linha inteira do pedido, lida ao abrir. */
  const openItem = useMemo(() => (openId ? items.find((w) => w.id === openId) ?? openSnap : null), [openId, items, openSnap]);
  const open: WdItem | null = useMemo(() => (openItem ? { ...openItem, ...(rowQ.data ?? {}) } as WdItem : null), [openItem, rowQ.data]);
  const openSheet = (w: WdItem) => { setOpenSnap(w); setOpenId(w.id); };

  /* Seleção: só pendentes; guarda o pedido inteiro para valer entre páginas. */
  const selectedRows = useMemo(() => [...selected.values()], [selected]);
  const pagePending = pageRows.filter((w) => groupOf(w.status) === "pending");
  const allPageSelected = pagePending.length > 0 && pagePending.every((w) => selected.has(w.id));
  const toggle = (id: string) => setSelected((prev) => {
    const n = new Map(prev);
    if (n.has(id)) n.delete(id); else { const w = pageRows.find((x) => x.id === id); if (w) n.set(id, w); }
    return n;
  });
  const togglePage = () => setSelected((prev) => { const n = new Map(prev); pagePending.forEach((w) => (allPageSelected ? n.delete(w.id) : n.set(w.id, w))); return n; });
  const stopSelecting = () => { setSelecting(false); setSelected(new Map()); };

  const afterChange = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: WD_KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-queues"] });
    void onReload();
  }, [queryClient, onReload]);

  /* ── Recusar (um ou vários) por `admin_reject_withdrawal`: o servidor confere a situação, devolve o saldo e audita.
     Uma recusa por vez; a linha fica travada enquanto grava. Se o servidor pedir a senha, o resto da lista espera a
     senha e segue com o mesmo motivo. ── */
  const runReject = async (ids: string[], reason: string): Promise<void> => {
    setBusy((prev) => new Set([...prev, ...ids]));
    const out: RejectOutcome = { done: [], skipped: [], failed: [] };
    let waiting: string[] = [];
    try {
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        const { error } = await supabase.rpc("admin_reject_withdrawal" as never, { _id: id, _reason: reason.slice(0, 500) } as never);
        if (!error) out.done.push(id);
        else if (needsPassword(error)) { waiting = ids.slice(i); break; }
        else if (alreadyDecided(error)) out.skipped.push(id);
        else out.failed.push({ id, message: adminWriteError(error, "Não foi possível recusar.") });
      }
    } finally {
      setBusy((prev) => { const n = new Set(prev); ids.forEach((id) => n.delete(id)); return n; });
    }
    const decided = out.done.length + out.skipped.length + out.failed.length;
    if (decided > 0) {
      const sum = rejectSummary(out);
      if (sum.kind === "success") toast.success(sum.text); else if (sum.kind === "warning") toast.warning(sum.text); else toast.error(sum.text);
    }
    // Os que falharam (ou esperam a senha) continuam marcados; os outros saem da seleção.
    const keep = new Set([...out.failed.map((f) => f.id), ...waiting]);
    setSelected((prev) => new Map([...prev].filter(([id]) => keep.has(id))));
    if (keep.size === 0 && selecting) setSelecting(false);
    if (out.done.length > 0 || out.skipped.length > 0) {
      if (openId && (out.done.includes(openId) || out.skipped.includes(openId))) setOpenId(null);
      afterChange();
    }
    if (waiting.length > 0) {
      sensitive.confirm(waiting.length > 1 ? `Recusar ${waiting.length} saques e devolver os valores ao saldo dos sellers.` : "Recusar o saque e devolver o valor ao saldo do seller.",
        () => runReject(waiting, reason));
    }
  };

  const rejectMany = async (list: WdItem[]) => {
    if (list.length === 0 || rejecting.current) return;
    rejecting.current = true;
    try {
      const many = list.length > 1;
      const total = list.reduce((n, w) => n + (Number(w.amount) || 0), 0);
      const names = [...new Set(list.map((w) => nameOf(w.user_id)))];
      const hasCrypto = list.some((w) => w.withdrawal_type === "crypto");
      const reason = await askReason({
        title: many ? `Recusar ${list.length} saques, ${money(total)}` : `Recusar o saque de ${money(total)}`,
        description: [
          many ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` e mais ${names.length - 3}` : ""}.` : `${names[0]}.`,
          many ? "O valor de cada saque volta para o saldo do seller, e cada um vê este motivo na tela de saques." : "O valor volta para o saldo do seller, e ele vê este motivo na tela de saques.",
          hasCrypto ? "No cripto, só recuse se você ainda não enviou o USDT." : "",
        ].filter(Boolean).join(" "),
        label: "Motivo da recusa", minLength: 5, confirmLabel: many ? "Recusar saques" : "Recusar saque", tone: "danger",
      });
      if (!reason) return;
      await runReject(list.map((w) => w.id), reason);
    } finally {
      rejecting.current = false;
    }
  };

  /* ── Comprovante: o arquivo sobe no bucket e `admin_set_withdrawal_proof` liga ao saque (e audita a troca). ── */
  const pickProof = (w: Withdrawal) => { proofTarget.current = w; proofInput.current?.click(); };
  const linkProof = async (w: Withdrawal, path: string) => {
    setBusy((prev) => new Set([...prev, w.id]));
    try {
      const { error } = await supabase.rpc("admin_set_withdrawal_proof" as never, { _id: w.id, _path: path } as never);
      if (error && needsPassword(error)) {
        sensitive.confirm(`Anexar o comprovante ao saque de ${money(w.amount)}.`, () => linkProof(w, path));
        return;
      }
      if (error) { toast.error("O arquivo subiu, mas não foi possível ligar ao saque.", { description: adminWriteError(error, "Tente de novo em instantes.") }); return; }
      toast.success(w.payment_proof_url ? "Comprovante trocado." : "Comprovante anexado.");
      afterChange();
    } finally {
      setBusy((prev) => { const n = new Set(prev); n.delete(w.id); return n; });
    }
  };
  const uploadProof = async (w: Withdrawal, file: File) => {
    if (!user) { toast.error("Sessão expirada. Entre de novo."); return; }
    const problem = proofProblem(file);
    if (problem) { toast.error(problem); return; }
    if (busy.has(w.id)) return;
    setBusy((prev) => new Set([...prev, w.id]));
    let path: string | null = null;
    try {
      const candidate = `${w.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
      const { error: upErr } = await supabase.storage.from("withdrawal-proofs").upload(candidate, file, { upsert: true });
      if (upErr) { toast.error(friendlyError(upErr, "Não foi possível enviar o arquivo. Tente de novo.")); return; }
      path = candidate;
    } finally {
      setBusy((prev) => { const n = new Set(prev); n.delete(w.id); return n; });
    }
    if (path) await linkProof(w, path);
  };
  const viewProof = async (path: string) => {
    // a janela é aberta antes da espera, senão o navegador trata como pop-up bloqueado
    const win = window.open("about:blank", "_blank");
    const { data, error } = await supabase.storage.from("withdrawal-proofs").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) { win?.close(); toast.error("Não foi possível abrir o comprovante. Tente de novo."); return; }
    if (win) { win.opener = null; win.location.href = data.signedUrl; } else toast.error("O navegador bloqueou a janela. Libere pop-ups e tente de novo.");
  };

  const openSellers = (email: string) => {
    void navigator.clipboard?.writeText(email).then(() => toast.success("E-mail do seller copiado", { description: "Cole na busca de Sellers." }), () => undefined);
    shell.navigate?.("sellers");
  };

  const ctx: RowContext = {
    nameOf, emailOf, alertsOf, payBlockOf, onlyPending: status === "pending", selecting, selected: new Set(selected.keys()), onToggle: toggle, busy,
    onCryptoSend: setCryptoSend, onFixHash: setHashFix, onReject: (w) => void rejectMany([w]), onPickProof: pickProof, onViewProof: (p) => void viewProof(p), now,
  };
  const columns = useMemo(() => wdColumns(ctx), [ctx.onlyPending, ctx.selecting, selected, ctx.busy, alertsOf, payBlockOf, nameOf, emailOf, now]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Ajustes ── */
  const adjFiltered = useMemo(() => {
    const q = adjSearch.trim().toLowerCase();
    return adjustments.filter((a) => (adjType === "all" || a.type === adjType)
      && (!q || nameOf(a.user_id).toLowerCase().includes(q) || emailOf(a.user_id).toLowerCase().includes(q) || a.reason.toLowerCase().includes(q)));
  }, [adjustments, adjType, adjSearch, nameOf, emailOf]);
  useEffect(() => { setAdjPage(1); }, [adjType, adjSearch]);
  const adjSums = useMemo(() => adjFiltered.reduce((s, a) => { s[a.type === "credit" ? "credit" : "debit"] += Number(a.amount) || 0; return s; }, { credit: 0, debit: 0 }), [adjFiltered]);
  const adjColumns: Column<Adjustment>[] = [
    { key: "seller", header: "Seller", cell: (a) => <IdentityCell primary={nameOf(a.user_id)} secondary={emailOf(a.user_id) || undefined} /> },
    { key: "reason", header: "Motivo", cell: (a) => <span style={{ display: "block", maxWidth: 420, whiteSpace: "normal" }}>{a.reason}</span> },
    { key: "by", header: "Feito por", tabular: true, card: "hide", cell: (a) => <IdentityCell primary={<span style={{ fontWeight: 400 }}>{nameOf(a.admin_user_id)}</span>} secondary={fmtDateTime(a.created_at)} /> },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (a) => <MoneyCell value={`${a.type === "credit" ? "+" : "−"}${money(a.amount)}`} sub={a.type === "credit" ? "Crédito" : "Débito"} /> },
  ];

  /* ── Cabeçalho e números (da fila inteira e do período, sem os filtros da lista) ── */
  const ov = overviewQ.data;
  const queue = ov?.queue;
  const badge: BadgeSpec | null = !queue ? null
    : queue.count > 0 ? { tone: "warn", label: `${count(queue.count)} ${queue.count === 1 ? "saque na fila" : "saques na fila"}`, pulse: true }
      : { tone: "good", label: "Fila zerada" };
  const ovHint = overviewQ.isError ? "Indisponível" : "Carregando";
  const oldestDays = queue?.oldestAt ? (now - new Date(queue.oldestAt).getTime()) / 86_400_000 : 0;
  const sum = listQ.data?.summary;
  const tabCount = (n: number | undefined) => (listQ.isPlaceholderData ? null : n ?? null);

  const emptyText = status === "pending" && !filtersActive ? "Nenhum saque esperando decisão. Os decididos no período estão em Todos."
    : filtersActive ? "Nenhum saque bate com esses filtros." : "Nenhum saque decidido neste período.";

  return (
    <AdminPage
      title="Saques"
      description="Pedidos de saque dos sellers e ajuste manual de saldo."
      badge={badge}
      actions={<AdminButton icon={ArrowUpDown} onClick={() => setAdjustOpen(true)}>Ajuste de saldo</AdminButton>}
    >
      <StatRow cols={4} label="Números dos saques">
        <Stat label="Na fila" value={queue ? money(queue.amount) : "—"}
          hint={queue ? `${count(queue.count)} ${queue.count === 1 ? "pedido" : "pedidos"}, de qualquer data` : ovHint} />
        <Stat label="Esperando há mais tempo" value={queue?.oldestAt ? waitingLabel(queue.oldestAt, now).replace(/^há /, "") : "—"}
          hint={queue?.oldestAt ? `Pedido em ${fmtDateTime(queue.oldestAt)}` : queue ? "Ninguém esperando" : ovHint} tone={oldestDays >= 1 ? "warn" : "neutral"} />
        <Stat label="Bloqueados na fila" value={queue ? count(queue.blocked) : "—"} hint={queue ? "Bloqueio de saque ou saldo congelado" : ovHint}
          tone={queue && queue.blocked > 0 ? "bad" : "neutral"}
          onClick={queue && queue.blocked > 0 ? () => { setView("pending"); stopSelecting(); setAlert("blocked"); } : undefined} actionLabel="Mostrar os saques com bloqueio ou congelamento" />
        <Stat label="Aprovados no período" value={ov ? money(ov.summary.approved.amount) : "—"}
          hint={ov ? `Taxas de ${money(ov.summary.approved.fees)}, ${count(ov.summary.rejected.count)} ${ov.summary.rejected.count === 1 ? "recusado" : "recusados"}` : ovHint} />
      </StatRow>

      {!PAYOUTS_AVAILABLE && (
        <Notice tone="info" details="Enquanto não houver adquirente, um saque por Pix pendente só pode ser recusado (o valor volta ao saldo do seller); aos já aprovados dá para anexar comprovante. No cripto, você envia o USDT da sua carteira e cola o hash em Informar envio.">
          Saque por Pix só se aprova com uma adquirente configurada. Cripto você envia e fecha em Informar envio.
        </Notice>
      )}

      <ViewTabs<View> label="Visões de saques" value={view} onChange={(v) => { setView(v); stopSelecting(); if (v !== "pending") setAlert("all"); }} panelId="wd-painel" tabs={[
        { value: "pending", label: "Pendentes", count: tabCount(sum?.pending.count) },
        { value: "approved", label: "Aprovados", count: tabCount(sum?.approved.count) },
        { value: "rejected", label: "Recusados", count: tabCount(sum?.rejected.count) },
        { value: "all", label: "Todos", count: tabCount(sum ? sum.pending.count + sum.approved.count + sum.rejected.count + sum.other.count : undefined) },
        { value: "adjustments", label: "Ajustes de saldo" },
      ]} />

      <div id="wd-painel" role="tabpanel" aria-label={view === "adjustments" ? "Ajustes de saldo" : "Lista de saques"} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
        {view !== "adjustments" ? (
          <>
            {selecting ? (
              <Toolbar label="Seleção" end={<>
                <AdminButton variant="quiet" size="sm" onClick={stopSelecting} disabled={busy.size > 0}>Cancelar</AdminButton>
                <AdminButton variant="danger" icon={XCircle} disabled={selectedRows.length === 0} busy={busy.size > 0} onClick={() => void rejectMany(selectedRows)}>
                  {selectedRows.length ? `Recusar ${selectedRows.length}` : "Recusar selecionados"}
                </AdminButton>
              </>}>
                <span className="au-toolbar-count" aria-live="polite" style={{ fontWeight: 600, color: "var(--au-ink)" }}>
                  {selectedRows.length === 0 ? "Marque os pendentes que quer recusar" : `${selectedRows.length} ${selectedRows.length === 1 ? "selecionado" : "selecionados"}, ${money(selectedRows.reduce((n, w) => n + Number(w.amount), 0))}`}
                </span>
                {pagePending.length > 0 && <AdminButton size="sm" onClick={togglePage}>{allPageSelected ? "Desmarcar a página" : "Marcar a página"}</AdminButton>}
              </Toolbar>
            ) : (
              <Toolbar end={<>
                {filtersActive && <AdminButton variant="quiet" size="sm" onClick={clearFilters}>Limpar filtros</AdminButton>}
                {status === "pending" && pagePending.length > 1 && <AdminButton size="sm" icon={ListChecks} onClick={() => setSelecting(true)}>Selecionar</AdminButton>}
                {listQ.data && <ResultCount>{count(total)} {total === 1 ? "saque" : "saques"}</ResultCount>}
              </>}>
                <SearchInput label="Buscar saque" placeholder="Seller, e-mail ou código" value={search} onChange={setSearch} />
                <FilterSelect<TypeFilter> label="Filtrar por tipo" value={type} onChange={setType} options={TYPES} />
                {status === "pending" && <FilterSelect<AlertFilter> label="Filtrar por alerta" value={alert} onChange={setAlert} options={ALERTS} />}
                <FilterSelect<OriginFilter> label="Filtrar por origem" value={origin} onChange={setOrigin} options={ORIGINS} />
              </Toolbar>
            )}

            {(autoQ.isError || lookupFailed) && (
              <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => { if (autoQ.isError) void autoQ.refetch(); if (lookupFailed) retryPeople(); } }}>
                {autoQ.isError ? "O saque automático dos sellers não carregou." : "Alguns nomes não carregaram."}
              </Notice>
            )}
            {listQ.data?.capped && <Notice tone="warn">Com esse filtro a tela confere os {count(SCAN_CAP)} pedidos mais antigos de {count(listQ.data.total)}. Use a busca para achar os outros.</Notice>}

            <DataTable<WdItem>
              caption="Pedidos de saque"
              columns={columns}
              rows={pageRows}
              rowKey={(w) => w.id}
              onRowClick={openSheet}
              rowLabel={wdRowLabel((id) => nameOf(id))}
              rowTone={wdRowTone(ctx)}
              cardMeta={wdCardMeta(ctx)}
              loading={listQ.isPending}
              stale={listQ.isPlaceholderData}
              error={listQ.isError ? { title: "Não foi possível carregar os saques.", text: serverMessage(listQ.error, "Tente de novo em instantes."), onRetry: () => void listQ.refetch(), retrying: listQ.isFetching } : null}
              empty={<EmptyState icon={ArrowDownToLine} title="Nenhum saque aqui" text={emptyText}
                action={filtersActive ? { label: "Limpar filtros", onClick: clearFilters } : status === "pending" ? { label: "Ver todos", onClick: () => setStatus("all") } : undefined} />}
              footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={listQ.isFetching} noun="saques" />}
            />
          </>
        ) : (
          <>
            <Toolbar end={adjQ.data ? <ResultCount>{count(adjFiltered.length)} {adjFiltered.length === 1 ? "ajuste" : "ajustes"}{adjFiltered.length ? `: créditos de ${money(adjSums.credit)}, débitos de ${money(adjSums.debit)}` : ""}</ResultCount> : undefined}>
              <SearchInput label="Buscar ajuste" placeholder="Seller, e-mail ou motivo" value={adjSearch} onChange={setAdjSearch} />
              <FilterSelect<AdjFilter> label="Filtrar por tipo de ajuste" value={adjType} onChange={setAdjType}
                options={[{ value: "all", label: "Créditos e débitos" }, { value: "credit", label: "Só créditos" }, { value: "debit", label: "Só débitos" }]} />
            </Toolbar>
            <DataTable<Adjustment>
              caption="Ajustes de saldo"
              columns={adjColumns}
              rows={adjFiltered.slice((adjPage - 1) * PAGE_SIZE, adjPage * PAGE_SIZE)}
              rowKey={(a) => a.id}
              loading={adjQ.isPending}
              error={adjQ.isError ? { title: "Não foi possível carregar os ajustes.", text: friendlyError(adjQ.error, "Tente de novo em instantes."), onRetry: () => void adjQ.refetch(), retrying: adjQ.isFetching } : null}
              empty={<EmptyState icon={ArrowUpDown} title={adjustments.length ? "Nenhum ajuste com esses filtros" : "Nenhum ajuste ainda"}
                text={adjustments.length ? undefined : "Use Ajuste de saldo para creditar ou debitar o saldo de um seller."}
                action={adjustments.length ? undefined : { label: "Fazer um ajuste", onClick: () => setAdjustOpen(true) }} />}
              footer={<Pager page={adjPage} pageSize={PAGE_SIZE} total={adjFiltered.length} onPage={setAdjPage} noun={adjustments.length >= ADJUSTMENTS_CAP ? `dos ${count(ADJUSTMENTS_CAP)} ajustes mais recentes` : "ajustes"} />}
            />
          </>
        )}
      </div>

      <input ref={proofInput} type="file" className="au-sr" tabIndex={-1} aria-hidden accept={PROOF_TYPES.join(",")}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; const w = proofTarget.current; if (f && w) void uploadProof(w, f); }} />

      <WithdrawalSheet
        withdrawal={openId ? open : null} onClose={() => setOpenId(null)}
        seller={open ? { name: nameOf(open.user_id), email: emailOf(open.user_id) } : { name: "", email: "" }}
        state={open ? stateOfItem(open) : undefined}
        alerts={open ? alertsOf(open) : []} payBlock={open ? payBlockOf(open) : null} auto={open ? autoOf(open.user_id) : undefined}
        nameOf={(id) => (id ? nameOf(id) : "")} busy={!!open && busy.has(open.id)} rowError={rowQ.isError ? () => void rowQ.refetch() : undefined}
        onReject={(w) => void rejectMany([w])} onCryptoSend={setCryptoSend} onFixHash={setHashFix} onPickProof={pickProof} onViewProof={(p) => void viewProof(p)}
        onAuto={setAutoSeller} onOpenSellers={shell.navigate ? openSellers : undefined}
      />
      <AdjustmentDialog open={adjustOpen} onOpenChange={setAdjustOpen} onApplied={() => { void queryClient.invalidateQueries({ queryKey: [...WD_KEY, "adjustments"] }); void onReload(); }} />
      <CryptoSendDialog withdrawal={cryptoSend} sellerName={cryptoSend ? nameOf(cryptoSend.user_id) : ""} onClose={() => setCryptoSend(null)} onDone={afterChange} />
      <HashFixDialog withdrawal={hashFix} sellerName={hashFix ? nameOf(hashFix.user_id) : ""} onClose={() => setHashFix(null)} onDone={afterChange} />
      <AutoApprovalDialog sellerId={autoSeller} sellerName={autoSeller ? nameOf(autoSeller) : ""} config={autoSeller ? autoOf(autoSeller) : undefined}
        onClose={() => setAutoSeller(null)} onSaved={() => void autoQ.refetch()} />
      {reasonDialog}
      {sensitive.dialog}
    </AdminPage>
  );
}

