import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpDown, ListChecks, XCircle } from "lucide-react";
import { toast } from "sonner";
import { endOfDay, startOfDay } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { useReason } from "@/components/seller-ui/confirm";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import { logAdminAction } from "@/lib/auditLog";
import { friendlyError } from "@/lib/friendlyError";
import {
  AdminButton, AdminPage, DataTable, EmptyState, FilterSelect, IdentityCell, MoneyCell, Notice, Pager, ResultCount, SearchInput,
  Stat, StatRow, Toolbar, ViewTabs, count, money, useAdminShell, type BadgeSpec, type Column,
} from "@/features/admin-ui";
import { usePeople } from "@/features/admin-finance/usePeople";
import { AdjustmentDialog } from "@/features/admin-withdrawals/AdjustmentDialog";
import { AutoApprovalDialog } from "@/features/admin-withdrawals/AutoApprovalDialog";
import { CryptoSendDialog } from "@/features/admin-crypto/CryptoSendDialog";
import { WithdrawalSheet } from "@/features/admin-withdrawals/WithdrawalSheet";
import { wdCardMeta, wdColumns, wdRowLabel, wdRowTone, type RowContext } from "@/features/admin-withdrawals/WithdrawalRows";
import {
  ADJUSTMENTS_CAP, PENDING_CAP, WD_KEY, fetchSellerStates, useAdjustments, useAutoWithdraw, useDecidedWithdrawals, usePendingWithdrawals, useSellerStates,
} from "@/features/admin-withdrawals/withdrawalsApi";
import {
  PAYOUTS_AVAILABLE, PROOF_TYPES, fmtDateTime, mergeById, payBlockReason, proofProblem, rejectSummary, sortQueue, summarizeWithdrawals, typeOf,
  waitingLabel, withdrawalAlerts, type Adjustment, type RejectOutcome,
} from "@/features/admin-withdrawals/withdrawalsModel";

type Withdrawal = Tables<"withdrawals">;
type StatusFilter = "pending" | "approved" | "rejected" | "all";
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

/** Saques: a fila dos pedidos dos sellers (pendentes de qualquer data e decididos no período) e os ajustes de saldo. */
export default function AdminWithdrawalsTab({ withdrawals, profiles, onReload }: Props) {
  const { user } = useAuth();
  const shell = useAdminShell();
  const queryClient = useQueryClient();
  const { ask: askReason, dialog: reasonDialog } = useReason();

  const range = useMemo(() => {
    if (shell.period?.range) return shell.period.range;
    const t = todayInSaoPaulo();
    return { from: startOfDay(t), to: endOfDay(t) };
  }, [shell.period?.range]);

  const [view, setView] = useState<View>("pending");
  const status: StatusFilter = view === "adjustments" ? "pending" : view;
  const setStatus = (v: StatusFilter) => setView(v);
  const [type, setType] = useState<TypeFilter>("all");
  const [alert, setAlert] = useState<AlertFilter>("all");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [cryptoSend, setCryptoSend] = useState<{ w: Withdrawal; blocked: string | null } | null>(null);
  const [checking, setChecking] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [autoSeller, setAutoSeller] = useState<string | null>(null);
  const [adjSearch, setAdjSearch] = useState("");
  const [adjType, setAdjType] = useState<AdjFilter>("all");
  const [adjPage, setAdjPage] = useState(1);
  const rejecting = useRef(false);
  const proofInput = useRef<HTMLInputElement>(null);
  const proofTarget = useRef<Withdrawal | null>(null);

  const pendingQ = usePendingWithdrawals();
  const decidedQ = useDecidedWithdrawals(range);
  const autoQ = useAutoWithdraw();
  const adjQ = useAdjustments();

  /* A casca recarregou (realtime, minuto, "Atualizar"): relê o que esta tela leu sozinha. */
  const firstSignal = useRef(true);
  useEffect(() => {
    if (firstSignal.current) { firstSignal.current = false; return; }
    void queryClient.invalidateQueries({ queryKey: WD_KEY });
  }, [withdrawals, queryClient]);

  const rows = useMemo(() => mergeById(pendingQ.data?.rows ?? [], decidedQ.data?.rows ?? []), [pendingQ.data, decidedQ.data]);
  const pendingRows = useMemo(() => rows.filter((w) => w.status === "pending"), [rows]);
  const open = useMemo(() => rows.find((w) => w.id === openId) ?? null, [rows, openId]);
  const adjustments = useMemo(() => adjQ.data ?? [], [adjQ.data]);

  const stateIds = useMemo(() => [...new Set([...pendingRows.map((w) => w.user_id), ...(open ? [open.user_id] : [])])], [pendingRows, open]);
  const statesQ = useSellerStates(stateIds);
  const states = statesQ.data;

  const wantedIds = useMemo(() => [
    ...rows.flatMap((w) => [w.user_id, w.processed_by]),
    ...adjustments.flatMap((a) => [a.user_id, a.admin_user_id]),
  ], [rows, adjustments]);
  const { nameOf, emailOf, createdAtOf, lookupFailed, retry: retryPeople } = usePeople(profiles, wantedIds);
  const autoOf = useCallback((id: string) => (autoQ.data ?? []).find((c) => c.user_id === id), [autoQ.data]);

  const now = useMemo(() => Date.now(), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const alertsOf = useCallback((w: Withdrawal) => withdrawalAlerts(Number(w.amount) || 0, states?.get(w.user_id), createdAtOf(w.user_id), now), [states, createdAtOf, now]);
  const payBlockOf = useCallback((w: Withdrawal) => payBlockReason(alertsOf(w), states?.get(w.user_id)), [alertsOf, states]);

  const totals = useMemo(() => summarizeWithdrawals(rows, (i) => rows[i].status === "pending" && alertsOf(rows[i]).length > 0), [rows, alertsOf]);
  const pendingTotal = pendingQ.data?.total ?? null;

  /* ── Fila filtrada ── */
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((w) => {
      if (status !== "all" && w.status !== status) return false;
      if (type !== "all" && typeOf(w) !== type) return false;
      if (origin !== "all" && (w.origin || "manual") !== origin) return false;
      if (alert !== "all") {
        const a = w.status === "pending" ? alertsOf(w) : [];
        if (alert === "flagged" && a.length === 0) return false;
        if (alert === "blocked" && !a.some((x) => x.tone === "bad")) return false;
        if (alert === "new_seller" && !a.some((x) => x.code === "new_seller")) return false;
        if (alert === "high_value" && !a.some((x) => x.code === "high_value")) return false;
      }
      if (!q) return true;
      return nameOf(w.user_id).toLowerCase().includes(q) || emailOf(w.user_id).toLowerCase().includes(q) || w.id.toLowerCase().includes(q);
    });
    return sortQueue(list, status === "pending");
  }, [rows, status, type, origin, alert, search, alertsOf, nameOf, emailOf]);
  const pageRows = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);
  const filtersActive = type !== "all" || alert !== "all" || origin !== "all" || !!search.trim();
  const clearFilters = () => { setType("all"); setAlert("all"); setOrigin("all"); setSearch(""); };

  useEffect(() => { setPage(1); }, [status, type, alert, origin, search]);
  useEffect(() => {
    const last = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (page > last) setPage(last);
  }, [filtered.length, page]);

  /* Seleção só vale para pendentes que ainda estão na fila. */
  const pendingIds = useMemo(() => new Set(pendingRows.map((w) => w.id)), [pendingRows]);
  const selectedRows = useMemo(() => pendingRows.filter((w) => selected.has(w.id)), [pendingRows, selected]);
  const pagePending = pageRows.filter((w) => w.status === "pending");
  const allPageSelected = pagePending.length > 0 && pagePending.every((w) => selected.has(w.id));
  useEffect(() => { setSelected((prev) => { const n = new Set([...prev].filter((id) => pendingIds.has(id))); return n.size === prev.size ? prev : n; }); }, [pendingIds]);
  const toggle = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setSelected((prev) => { const n = new Set(prev); pagePending.forEach((w) => (allPageSelected ? n.delete(w.id) : n.add(w.id))); return n; });
  const stopSelecting = () => { setSelecting(false); setSelected(new Set()); };

  const afterChange = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: WD_KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-queues"] });
    void onReload();
  }, [queryClient, onReload]);

  /* ── Recusar (um ou vários). Uma recusa por vez; a linha fica travada enquanto grava. ── */
  const rejectMany = async (list: Withdrawal[]) => {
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
      const ids = list.map((w) => w.id);
      setBusy((prev) => new Set([...prev, ...ids]));
      const out: RejectOutcome = { done: [], skipped: [], failed: [] };
      try {
        for (const id of ids) {
          const { data, error } = await supabase.from("withdrawals")
            .update({ status: "rejected", rejection_reason: reason.slice(0, 500), processed_by: user?.id ?? null })
            .eq("id", id).eq("status", "pending").select("id");
          if (error) out.failed.push({ id, message: friendlyError(error, "Não foi possível recusar.") });
          else if (!data || data.length === 0) out.skipped.push(id);
          else out.done.push(id);
        }
        await Promise.all(out.done.map((id) => logAdminAction("reject_withdrawal", "withdrawal", id, { reason, method: many ? "batch" : "single" })));
      } finally {
        setBusy((prev) => { const n = new Set(prev); ids.forEach((id) => n.delete(id)); return n; });
      }
      const sum = rejectSummary(out);
      if (sum.kind === "success") toast.success(sum.text); else if (sum.kind === "warning") toast.warning(sum.text); else toast.error(sum.text);
      // Os que falharam continuam marcados para tentar de novo; os outros saem da seleção.
      const failed = new Set(out.failed.map((f) => f.id));
      setSelected((prev) => new Set([...prev].filter((id) => failed.has(id))));
      if (out.failed.length === 0 && selecting) setSelecting(false);
      if (out.done.length > 0 || out.skipped.length > 0) {
        if (openId && (out.done.includes(openId) || out.skipped.includes(openId))) setOpenId(null);
        afterChange();
      }
    } finally {
      rejecting.current = false;
    }
  };

  /* ── Informar envio: confere bloqueio e congelamento NA HORA, antes de a pessoa mandar o USDT. ── */
  const openCryptoSend = async (w: Withdrawal) => {
    if (checking) return;
    setChecking(true);
    try {
      const fresh = await fetchSellerStates([w.user_id]);
      const st = fresh.get(w.user_id);
      const blocked = payBlockReason(withdrawalAlerts(Number(w.amount) || 0, st, createdAtOf(w.user_id), Date.now()), st);
      setCryptoSend({ w, blocked });
    } catch (e) {
      toast.error("Não deu para conferir o bloqueio de saque deste seller. Nada foi enviado; tente de novo.", { description: friendlyError(e, "") || undefined });
    } finally { setChecking(false); }
  };

  /* ── Comprovante ── */
  const pickProof = (w: Withdrawal) => { proofTarget.current = w; proofInput.current?.click(); };
  const uploadProof = async (w: Withdrawal, file: File) => {
    if (!user) { toast.error("Sessão expirada. Entre de novo."); return; }
    const problem = proofProblem(file);
    if (problem) { toast.error(problem); return; }
    if (busy.has(w.id)) return;
    setBusy((prev) => new Set([...prev, w.id]));
    try {
      const path = `${w.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
      const { error: upErr } = await supabase.storage.from("withdrawal-proofs").upload(path, file, { upsert: true });
      if (upErr) { toast.error(friendlyError(upErr, "Não foi possível enviar o arquivo. Tente de novo.")); return; }
      const { data, error } = await supabase.from("withdrawals").update({ payment_proof_url: path }).eq("id", w.id).select("id");
      if (error) { toast.error(friendlyError(error, "O arquivo subiu, mas não foi possível ligar ao saque. Tente de novo.")); return; }
      if (!data || data.length === 0) { toast.error("O arquivo subiu, mas o saque não foi atualizado. Atualize a tela e tente de novo."); return; }
      await logAdminAction("upload_withdrawal_proof", "withdrawal", w.id, { path, replaced: w.payment_proof_url ?? null });
      toast.success(w.payment_proof_url ? "Comprovante trocado." : "Comprovante anexado.");
      afterChange();
    } finally {
      setBusy((prev) => { const n = new Set(prev); n.delete(w.id); return n; });
    }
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
    nameOf: (id) => nameOf(id), emailOf, alertsOf, payBlockOf, onlyPending: status === "pending", selecting, selected, onToggle: toggle, busy,
    onCryptoSend: (w) => void openCryptoSend(w), onReject: (w) => void rejectMany([w]), onPickProof: pickProof, onViewProof: (p) => void viewProof(p), now,
  };
  const columns = useMemo(() => wdColumns(ctx), [ctx.onlyPending, ctx.selecting, ctx.selected, ctx.busy, alertsOf, payBlockOf, nameOf, emailOf, now]); // eslint-disable-line react-hooks/exhaustive-deps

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

  /* ── Cabeçalho e números ── */
  const badge: BadgeSpec | null = pendingTotal === null ? null
    : pendingTotal > 0 ? { tone: "warn", label: `${count(pendingTotal)} ${pendingTotal === 1 ? "saque na fila" : "saques na fila"}`, pulse: true }
      : { tone: "good", label: "Fila zerada" };
  const loadingHint = pendingQ.isError ? "Indisponível" : "Carregando";
  const oldestDays = totals.oldestPending ? (now - new Date(totals.oldestPending).getTime()) / 86_400_000 : 0;
  const capped = pendingTotal !== null && pendingTotal > (pendingQ.data?.rows.length ?? 0);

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
        <Stat label="Na fila" value={pendingQ.data ? money(totals.pendingAmount) : "—"}
          hint={pendingQ.data ? `${count(pendingTotal ?? 0)} ${pendingTotal === 1 ? "pedido" : "pedidos"}${capped ? `, somados os ${count(PENDING_CAP)} mais antigos` : ""}` : loadingHint} />
        <Stat label="Esperando há mais tempo" value={totals.oldestPending ? waitingLabel(totals.oldestPending, now).replace(/^há /, "") : "—"}
          hint={totals.oldestPending ? `Pedido em ${fmtDateTime(totals.oldestPending)}` : pendingQ.data ? "Ninguém esperando" : loadingHint} tone={oldestDays >= 1 ? "warn" : "neutral"} />
        <Stat label="Pedem atenção" value={pendingQ.data ? count(totals.flagged) : "—"} hint="Bloqueio, seller novo ou valor alto"
          tone={totals.flagged > 0 ? "warn" : "neutral"}
          onClick={totals.flagged > 0 ? () => { setView("pending"); setAlert("flagged"); } : undefined} actionLabel="Mostrar os saques com alerta" />
        <Stat label="Aprovados no período" value={decidedQ.data ? money(totals.paidAmount) : "—"}
          hint={decidedQ.data ? `Taxas de ${money(totals.fees)}, ${count(totals.rejectedCount)} ${totals.rejectedCount === 1 ? "recusado" : "recusados"}` : decidedQ.isError ? "Indisponível" : "Carregando"} />
      </StatRow>

      {!PAYOUTS_AVAILABLE && (
        <Notice tone="info" details="Enquanto não houver adquirente, um saque por Pix pendente só pode ser recusado (o valor volta ao saldo do seller); aos já aprovados dá para anexar comprovante. No cripto, você envia o USDT da sua carteira e cola o hash em Informar envio.">
          Saque por Pix só se aprova com uma adquirente configurada. Cripto você envia e fecha em Informar envio.
        </Notice>
      )}

      <ViewTabs<View> label="Visões de saques" value={view} onChange={(v) => { setView(v); stopSelecting(); if (v !== "pending") setAlert("all"); }} panelId="wd-painel" tabs={[
        { value: "pending", label: "Pendentes", count: pendingTotal },
        { value: "approved", label: "Aprovados", count: decidedQ.data ? totals.paidCount : null },
        { value: "rejected", label: "Recusados", count: decidedQ.data ? totals.rejectedCount : null },
        { value: "all", label: "Todos" },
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
                {status === "pending" && pendingRows.length > 1 && <AdminButton size="sm" icon={ListChecks} onClick={() => setSelecting(true)}>Selecionar</AdminButton>}
                {pendingQ.data && <ResultCount>{count(filtered.length)} {filtered.length === 1 ? "saque" : "saques"}</ResultCount>}
              </>}>
                <SearchInput label="Buscar saque" placeholder="Seller, e-mail ou código" value={search} onChange={setSearch} />
                <FilterSelect<TypeFilter> label="Filtrar por tipo" value={type} onChange={setType} options={TYPES} />
                {status === "pending" && <FilterSelect<AlertFilter> label="Filtrar por alerta" value={alert} onChange={setAlert} options={ALERTS} />}
                <FilterSelect<OriginFilter> label="Filtrar por origem" value={origin} onChange={setOrigin} options={ORIGINS} />
              </Toolbar>
            )}

            {statesQ.isError && (
              <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void statesQ.refetch(), busy: statesQ.isFetching }}>
                Não deu para conferir bloqueios e congelamentos dos sellers. Informar envio confere de novo antes de abrir.
              </Notice>
            )}
            {decidedQ.isError && status !== "pending" && (
              <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void decidedQ.refetch(), busy: decidedQ.isFetching }}>Os saques decididos no período não carregaram.</Notice>
            )}
            {(autoQ.isError || lookupFailed) && (
              <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => { if (autoQ.isError) void autoQ.refetch(); if (lookupFailed) retryPeople(); } }}>
                {autoQ.isError ? "O saque automático dos sellers não carregou." : "Alguns nomes de seller não carregaram."}
              </Notice>
            )}
            {capped && status === "pending" && <Notice tone="warn">A fila tem {count(pendingTotal ?? 0)} pedidos; a tela mostra os {count(PENDING_CAP)} mais antigos.</Notice>}

            <DataTable<Withdrawal>
              caption="Pedidos de saque"
              columns={columns}
              rows={pageRows}
              rowKey={(w) => w.id}
              onRowClick={(w) => setOpenId(w.id)}
              rowLabel={wdRowLabel((id) => nameOf(id))}
              rowTone={wdRowTone(ctx)}
              cardMeta={wdCardMeta(ctx)}
              loading={pendingQ.isPending || (status !== "pending" && decidedQ.isPending)}
              error={pendingQ.isError ? { title: "Não foi possível carregar os saques.", text: friendlyError(pendingQ.error, "Tente de novo em instantes."), onRetry: () => void pendingQ.refetch(), retrying: pendingQ.isFetching } : null}
              empty={<EmptyState icon={ArrowDownToLine} title="Nenhum saque aqui" text={emptyText}
                action={filtersActive ? { label: "Limpar filtros", onClick: clearFilters } : status === "pending" ? { label: "Ver todos", onClick: () => setStatus("all") } : undefined} />}
              footer={<Pager page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} noun="saques" />}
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
        withdrawal={open} onClose={() => setOpenId(null)}
        seller={open ? { name: nameOf(open.user_id), email: emailOf(open.user_id) } : { name: "", email: "" }}
        state={open ? (statesQ.isError ? null : states?.get(open.user_id)) : undefined}
        alerts={open ? alertsOf(open) : []} payBlock={open ? payBlockOf(open) : null} auto={open ? autoOf(open.user_id) : undefined}
        nameOf={(id) => nameOf(id)} busy={!!open && (busy.has(open.id) || checking)}
        onReject={(w) => void rejectMany([w])} onCryptoSend={(w) => void openCryptoSend(w)} onPickProof={pickProof} onViewProof={(p) => void viewProof(p)}
        onAuto={setAutoSeller} onOpenSellers={shell.navigate ? openSellers : undefined}
      />
      <AdjustmentDialog open={adjustOpen} onOpenChange={setAdjustOpen} onApplied={() => { void queryClient.invalidateQueries({ queryKey: [...WD_KEY, "adjustments"] }); void onReload(); }} />
      <CryptoSendDialog withdrawal={cryptoSend?.w ?? null} blockedReason={cryptoSend?.blocked} sellerName={cryptoSend ? nameOf(cryptoSend.w.user_id) : ""}
        onClose={() => setCryptoSend(null)} onDone={afterChange} />
      <AutoApprovalDialog sellerId={autoSeller} sellerName={autoSeller ? nameOf(autoSeller) : ""} config={autoSeller ? autoOf(autoSeller) : undefined}
        onClose={() => setAutoSeller(null)} onSaved={() => void autoQ.refetch()} />
      {reasonDialog}
    </AdminPage>
  );
}

