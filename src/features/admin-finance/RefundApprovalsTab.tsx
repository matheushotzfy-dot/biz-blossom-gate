import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, CreditCard, Receipt, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogError, DialogFoot, DialogHead, FormField, dialogBox, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, AdminPage, DataTable, DetailSheet, EmptyState, IdentityCell, InfoList, MoneyCell, Pager, RowActions, RowMenu, SheetSection,
  StatusBadge, ViewTabs, count, money, useAdminShell, useLastValue, type Column, type InfoItem, type RowMenuItem, type Tone,
} from "@/features/admin-ui";
import { fmtDateTime } from "./format";
import { rpcErrorMessage } from "./types";
import { useSensitiveConfirm } from "./useSensitiveConfirm";
import { ManualApprovalSettings } from "./ManualApprovalSettings";

export interface RefundRow {
  id: string; created_at: string; status: "pending_confirmation" | "confirmed" | "reverted";
  amount: number; debited_amount: number; reason: string; requested_role: string;
  decision_note: string | null; proof_ref: string | null; decided_at: string | null;
  transaction_id: string; tx_amount: number; payment_method: string | null;
  customer_name: string | null; customer_email: string | null; seller_name: string | null; seller_email: string | null;
  fee_returned?: number | null;
}
type Status = RefundRow["status"];
type Outcome = "confirmed" | "reverted";
export const REFUND_PAGE = 50;
export const REFUNDS_KEY = ["admin-refunds"] as const;

const STATUS: Record<Status, { label: string; tone: Tone }> = {
  pending_confirmation: { label: "Aguardando você", tone: "warn" },
  confirmed: { label: "Devolução efetivada", tone: "good" },
  reverted: { label: "Não efetivada", tone: "neutral" },
};
const ROLE_LABEL: Record<string, string> = { seller: "Seller", admin: "Suporte ou dono", manager: "Gerente", employee: "Funcionário" };
const METHOD_LABEL: Record<string, string> = { pix: "Pix", card: "Cartão", credit_card: "Cartão", boleto: "Boleto" };
const method = (m: string | null) => METHOD_LABEL[m ?? ""] ?? m ?? "Sem método";
const sellerOf = (r: RefundRow) => r.seller_name || r.seller_email || "Seller sem nome";
const buyerOf = (r: RefundRow) => r.customer_name || r.customer_email || "Comprador sem nome";

async function listRefunds(status: Status, page: number, size = REFUND_PAGE): Promise<{ rows: RefundRow[]; total: number }> {
  const { data, error } = await supabase.rpc("admin_list_refund_requests", { _status: status, _limit: size, _offset: (page - 1) * size });
  if (error) throw error;
  const res = (data as unknown as { rows?: RefundRow[]; total?: number } | null) ?? {};
  const rows = res.rows ?? [];
  return { rows, total: res.total ?? rows.length };
}

/** Contagem de uma situação (pede uma linha só e lê o total). */
function useRefundCount(status: Status) {
  return useQuery({ queryKey: [...REFUNDS_KEY, "count", status], queryFn: async () => (await listRefunds(status, 1, 1)).total });
}

/**
 * Reembolsos a confirmar: pedidos de reembolso de seller ou da equipe. O seller já foi descontado na hora do pedido;
 * o dono confirma que devolveu ao comprador (por fora) ou marca como não efetivado, o que devolve o saldo ao seller.
 */
export default function RefundApprovalsTab() {
  const shell = useAdminShell();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>("pending_confirmation");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [decide, setDecide] = useState<{ row: RefundRow; outcome: Outcome } | null>(null);

  const q = useQuery({ queryKey: [...REFUNDS_KEY, "list", status, page], queryFn: () => listRefunds(status, page), placeholderData: keepPreviousData });
  const pendingCount = useRefundCount("pending_confirmation");
  const confirmedCount = useRefundCount("confirmed");
  const revertedCount = useRefundCount("reverted");
  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;
  const open = rows.find((r) => r.id === openId) ?? null;

  useEffect(() => { setPage(1); }, [status]);

  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: REFUNDS_KEY });
    void queryClient.invalidateQueries({ queryKey: ["admin-queues"] });
  };

  const goTransactions = (r: RefundRow) => {
    void navigator.clipboard?.writeText(r.transaction_id).then(() => toast.success("Código da venda copiado", { description: "Cole na busca de Transações." }), () => undefined);
    shell.navigate?.("transactions");
  };

  const menuOf = (r: RefundRow): RowMenuItem[] => [
    ...(r.status === "pending_confirmation" ? [{ label: "Marcar como não efetivada", icon: Undo2, onSelect: () => setDecide({ row: r, outcome: "reverted" }) }] : []),
    { label: "Copiar código da venda", icon: Copy, separatorBefore: r.status === "pending_confirmation", onSelect: () => { void copyText(r.transaction_id, "Código da venda copiado"); } },
    ...(shell.navigate ? [{ label: "Abrir em Transações", icon: CreditCard, onSelect: () => goTransactions(r) }] : []),
  ];

  const columns: Column<RefundRow>[] = [
    { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={sellerOf(r)} secondary={r.seller_name ? r.seller_email ?? undefined : undefined} /> },
    { key: "buyer", header: "Comprador", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{buyerOf(r)}</span>} secondary={r.customer_name ? r.customer_email ?? undefined : undefined} /> },
    { key: "asked", header: "Pedido por", tabular: true, card: "hide", cell: (r) => <IdentityCell primary={<span style={{ fontWeight: 400 }}>{ROLE_LABEL[r.requested_role] ?? r.requested_role}</span>} secondary={fmtDateTime(r.created_at)} /> },
    { key: "status", header: "Situação", card: "hide", cell: (r) => <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge> },
    { key: "amount", header: "Reembolso", align: "end", card: "aside", cell: (r) => <MoneyCell value={money(r.amount)} sub={`de ${money(r.tx_amount)}, ${method(r.payment_method)}`} /> },
    {
      key: "act", header: "", align: "end", width: 1,
      cell: (r) => (
        <RowActions>
          {r.status === "pending_confirmation" && <AdminButton size="sm" onClick={() => setDecide({ row: r, outcome: "confirmed" })}>Confirmar devolução</AdminButton>}
          <RowMenu label={`Mais ações do reembolso de ${buyerOf(r)}`} items={menuOf(r)} />
        </RowActions>
      ),
    },
  ];

  const pending = pendingCount.data ?? null;
  const empty = status === "pending_confirmation"
    ? <EmptyState icon={Receipt} title="Nenhum reembolso esperando você" text="Quando um seller ou o suporte pedir um reembolso, ele aparece aqui." />
    : <EmptyState icon={Receipt} title={status === "confirmed" ? "Nenhuma devolução efetivada ainda" : "Nenhum reembolso não efetivado"} />;

  return (
    <AdminPage
      title="Reembolsos a confirmar"
      description="O seller já foi descontado. Confirme quando o dinheiro voltar ao comprador."
      badge={pending === null ? null : pending > 0 ? { tone: "warn", label: `${count(pending)} aguardando você`, pulse: true } : { tone: "good", label: "Nada aguardando você" }}
    >
      <ViewTabs<Status> label="Situação dos reembolsos" value={status} onChange={setStatus} panelId="rf-lista" tabs={[
        { value: "pending_confirmation", label: "Pendentes", count: pending },
        { value: "confirmed", label: "Efetivados", count: confirmedCount.data ?? null },
        { value: "reverted", label: "Não efetivados", count: revertedCount.data ?? null },
      ]} />

      <div id="rf-lista" role="tabpanel" aria-label="Lista de reembolsos">
        <DataTable<RefundRow>
          caption="Pedidos de reembolso"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          onRowClick={(r) => setOpenId(r.id)}
          rowLabel={(r) => `Abrir reembolso de ${money(r.amount)} para ${buyerOf(r)}`}
          cardMeta={(r) => <><StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge><span>{fmtDateTime(r.created_at).replace(/\/\d{4} às/, " às")}</span></>}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError ? { title: "Não foi possível carregar os reembolsos.", text: rpcErrorMessage(q.error), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={empty}
          footer={<Pager page={page} pageSize={REFUND_PAGE} total={total} onPage={setPage} busy={q.isFetching} noun="pedidos" />}
        />
      </div>

      <ManualApprovalSettings />

      <RefundSheet row={open} onClose={() => setOpenId(null)} menu={open ? menuOf(open) : []}
        onDecide={(row, outcome) => setDecide({ row, outcome })} />
      <DecisionDialog decision={decide} onClose={() => setDecide(null)}
        onDone={(id) => { if (openId === id) setOpenId(null); reload(); }} />
    </AdminPage>
  );
}

function RefundSheet({ row, onClose, menu, onDecide }: { row: RefundRow | null; onClose: () => void; menu: RowMenuItem[]; onDecide: (r: RefundRow, o: Outcome) => void }) {
  const r = useLastValue(row);
  if (!r) return null;
  const pending = r.status === "pending_confirmation";
  const request: InfoItem[] = [
    { label: "Motivo", value: r.reason },
    { label: "Pedido por", value: ROLE_LABEL[r.requested_role] ?? r.requested_role },
    { label: "Pedido em", value: fmtDateTime(r.created_at) },
  ];
  const values: InfoItem[] = [
    { label: "Reembolso", value: money(r.amount), strong: true },
    { label: "Total da venda", value: money(r.tx_amount) },
    { label: "Método", value: method(r.payment_method) },
    { label: "Descontado do seller", value: money(r.debited_amount) },
    { label: "Taxa devolvida ao seller", value: money(r.fee_returned), hidden: !Number(r.fee_returned) },
  ];
  const buyer: InfoItem[] = [
    { label: "Nome", value: r.customer_name || "Não informado" },
    { label: "E-mail", value: r.customer_email || "Não informado", copy: r.customer_email },
  ];
  const seller: InfoItem[] = [
    { label: "Nome", value: r.seller_name || "Não informado" },
    { label: "E-mail", value: r.seller_email || "Não informado", copy: r.seller_email },
  ];
  const decision: InfoItem[] = [
    { label: "Decidido em", value: fmtDateTime(r.decided_at), hidden: !r.decided_at },
    { label: r.status === "reverted" ? "Motivo" : "Observação", value: r.decision_note, hidden: !r.decision_note },
    { label: "Comprovante ou código do estorno", value: r.proof_ref, copy: r.proof_ref, hidden: !r.proof_ref },
  ];
  return (
    <DetailSheet open={!!row} onClose={onClose} title={`Reembolso de ${money(r.amount)}`} subtitle={`${sellerOf(r)} para ${buyerOf(r)}`} badge={STATUS[r.status]}
      menu={<RowMenu label="Mais ações do reembolso" items={menu} />}
      footer={pending ? <>
        <AdminButton variant="danger" icon={Undo2} onClick={() => onDecide(r, "reverted")}>Não efetivada</AdminButton>
        <AdminButton variant="primary" icon={CheckCircle2} onClick={() => onDecide(r, "confirmed")}>Devolução efetivada</AdminButton>
      </> : undefined}>
      <div className="au-sheet-hero">
        <div><p>Devolver ao comprador</p><b>{money(r.amount)}</b></div>
        <p>de {money(r.tx_amount)}, {method(r.payment_method)}</p>
      </div>
      <SheetSection title="Pedido"><InfoList items={request} /></SheetSection>
      <SheetSection title="Valores"><InfoList items={values} /></SheetSection>
      <SheetSection title="Comprador"><InfoList items={buyer} /></SheetSection>
      <SheetSection title="Seller"><InfoList items={seller} /></SheetSection>
      {!pending && <SheetSection title="Decisão"><InfoList items={decision} /></SheetSection>}
      <SheetSection title="Venda"><InfoList items={[{ label: "Código da venda", value: r.transaction_id, copy: r.transaction_id }]} /></SheetSection>
    </DetailSheet>
  );
}

/** Confirmar ou desfazer o reembolso: motivo quando desfaz, senha de novo, erro dentro do popup e um envio por vez. */
function DecisionDialog({ decision, onClose, onDone }: { decision: { row: RefundRow; outcome: Outcome } | null; onClose: () => void; onDone: (id: string) => void }) {
  const [note, setNote] = useState("");
  const [proof, setProof] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const { confirm, dialog } = useSensitiveConfirm();
  const d = useLastValue(decision);
  useEffect(() => { if (decision) { setNote(""); setProof(""); setTouched(false); setError(""); } }, [decision]);
  if (!d) return dialog;

  const { row, outcome } = d;
  const reverted = outcome === "reverted";
  const short = reverted && note.trim().length < 5;

  const submit = () => {
    setTouched(true);
    if (short || running.current) return;
    setError("");
    const desc = reverted
      ? `Marcar como não efetivada: ${money(row.debited_amount)} volta ao saldo do seller ${sellerOf(row)}.`
      : `Confirmar que ${money(row.amount)} foi devolvido ao comprador ${buyerOf(row)}.`;
    confirm(desc, async () => {
      if (running.current) return;
      running.current = true; setBusy(true);
      try {
        const { error: e } = await supabase.rpc("admin_decide_refund", { _request_id: row.id, _outcome: outcome, _note: note.trim() || undefined, _proof: proof.trim() || undefined });
        if (e) {
          const message = rpcErrorMessage(e);
          if (message.includes("já decidido")) { toast.info("Este pedido já tinha sido decidido. A lista foi atualizada."); onClose(); onDone(row.id); return; }
          setError(message);
          return;
        }
        toast.success(reverted ? `Saldo devolvido a ${sellerOf(row)}.` : "Devolução confirmada.");
        onClose(); onDone(row.id);
      } finally { running.current = false; setBusy(false); }
    });
  };

  return (
    <>
      <Dialog open={!!decision} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
        <DialogContent className={dialogBox("md")} onOpenAutoFocus={focusWithoutKeyboard}>
          <DialogHead icon={reverted ? <Undo2 className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />} tone={reverted ? "warning" : "brand"}
            title={reverted ? "Marcar como não efetivada" : "Confirmar devolução ao comprador"}
            subtitle={reverted
              ? `${money(row.debited_amount)} volta ao saldo de ${sellerOf(row)} e a venda deixa de constar como reembolsada.`
              : `${money(row.amount)} para ${buyerOf(row)}. Depois disso o pedido sai da fila.`} />
          <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <DialogBody>
              {!reverted && (
                <FormField id="rf-proof" label="Comprovante ou código do estorno" optional hint="Texto, até 500 caracteres.">
                  <input id="rf-proof" className="vp-field" maxLength={500} autoComplete="off" value={proof} aria-describedby="rf-proof-msg" onChange={(e) => setProof(e.target.value)} />
                </FormField>
              )}
              <FormField id="rf-note" label={reverted ? "Motivo" : "Observação"} optional={!reverted}
                error={touched && short ? "Escreva pelo menos 5 caracteres." : null}
                hint={reverted ? "Fica na auditoria e na descrição do lançamento que devolve o saldo no extrato do seller." : "Fica na auditoria."}>
                <textarea id="rf-note" className="vp-field resize-none" rows={3} maxLength={1000} value={note} aria-invalid={touched && short ? true : undefined} aria-describedby="rf-note-msg"
                  onChange={(e) => { setNote(e.target.value); if (error) setError(""); }} />
              </FormField>
            </DialogBody>
            {error && <DialogError>{error}</DialogError>}
            <DialogFoot>
              <button type="button" className="vp-ghost !h-12 justify-center" disabled={busy} onClick={onClose}>Voltar</button>
              <button type="submit" className={`vp-cta ${reverted ? "vp-cta-danger" : ""} !h-12 justify-center sm:min-w-[190px]`} disabled={busy}>
                {busy ? "Salvando…" : reverted ? "Devolver o saldo ao seller" : "Confirmar devolução"}
              </button>
            </DialogFoot>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
