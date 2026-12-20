import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useReason } from "@/components/seller-ui/confirm";
import {
  AdminButton, DataTable, EmptyState, IdentityCell, InfoList, MoneyCell, StatusBadge, count, money, percent, type Column, type Tone,
} from "@/features/admin-ui";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { methodLabel, txSituation, type Tx } from "@/features/admin-transactions/transactionsModel";
import { friendlyError } from "@/lib/friendlyError";
import { fmtDateTime } from "./format";
import { adminWriteError, alreadyDecided } from "./adminWrites";
import { rpcErrorMessage } from "./types";
import { useSensitiveConfirm } from "./useSensitiveConfirm";

const PAGE = 25;
const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("pt-BR") : "Sem data");
const errorOf = (q: { isError: boolean; error: unknown; refetch: () => unknown; isFetching: boolean }, title: string) =>
  q.isError ? { title, text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null;

/** Rodapé das listas paginadas por intervalo (sem total conhecido): "Página N" e anterior/próxima. */
function PageFoot({ page, rows, busy, onPage }: { page: number; rows: number; busy: boolean; onPage: (p: number) => void }) {
  return (
    <nav className="au-pager" aria-label="Paginação">
      <span className="au-pager-text">Página {page + 1}</span>
      <span className="au-pager-acts">
        <AdminButton size="sm" disabled={page === 0 || busy} onClick={() => onPage(page - 1)}>Anterior</AdminButton>
        <AdminButton size="sm" disabled={rows < PAGE || busy} onClick={() => onPage(page + 1)}>Próxima</AdminButton>
      </span>
    </nav>
  );
}

/* ───────────── Adquirentes ───────────── */

interface AcqHistory {
  current: { id?: string; name: string } | null;
  history: { at: string; from: string | null; to: string; reason: string | null; trigger: string | null; success?: boolean }[];
  usage: { acquirer: string; tx_total: number; tx_paid: number; gross: number; net: number; fee: number; first_at: string; last_at: string }[];
}
type Usage = AcqHistory["usage"][number];
const usageColumns: Column<Usage>[] = [
  { key: "acq", header: "Adquirente usada", cell: (u) => <IdentityCell primary={u.acquirer} secondary={`${day(u.first_at)} a ${day(u.last_at)}`} /> },
  { key: "paid", header: "Vendas pagas", align: "end", tabular: true, cell: (u) => <MoneyCell value={`${count(u.tx_paid)} de ${count(u.tx_total)}`} sub={u.tx_total ? percent((u.tx_paid * 100) / u.tx_total) : "Sem tentativas"} /> },
  { key: "gross", header: "Volume", align: "end", card: "aside", cell: (u) => <MoneyCell value={money(u.gross)} sub={`Líquido ${money(u.net)}`} /> },
  { key: "fee", header: "Taxas", align: "end", cell: (u) => <MoneyCell value={money(u.fee)} /> },
];

/** Adquirente atual, cada troca e as vendas separadas pela adquirente que de fato processou. */
export function SellerAcquirersSection({ userId }: { userId: string }) {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["seller-acq", user?.id, userId], staleTime: 30000, queryFn: async () => {
      const { data, error } = await supabase.rpc("get_seller_acquirer_history", { _user_id: userId });
      if (error) throw new Error(rpcErrorMessage(error));
      return (data ?? null) as unknown as AcqHistory | null;
    },
  });
  const d = q.data;
  return (
    <div className="ss-stack">
      <InfoList items={[
        { label: "Adquirente atual", value: q.isError ? "Não foi possível carregar" : q.isPending ? "Carregando" : d?.current?.name ?? "Padrão da plataforma" },
        ...(d?.history ?? []).slice(0, 8).map((h, i) => ({
          label: `Troca em ${fmtDateTime(h.at)}${i >= 1 && h.at === d?.history[i - 1]?.at ? ` (${i + 1})` : ""}`,
          value: `De ${h.from ?? "padrão"} para ${h.to}, ${h.trigger === "manual" ? "manual" : "automática"}${h.reason ? `. ${h.reason}` : ""}`,
        })),
      ]} />
      <DataTable<Usage> caption="Vendas por adquirente" columns={usageColumns} rows={d?.usage ?? []} rowKey={(u) => u.acquirer}
        loading={q.isPending} error={errorOf(q, "Não foi possível carregar as adquirentes.")}
        empty={<EmptyState title="Nenhuma venda processada ainda" />} />
    </div>
  );
}

/* ───────────── Saques ───────────── */

interface WdRow {
  id: string; amount: number; fee_amount: number; net_amount: number; status: string; created_at: string; processed_at: string | null;
  rejection_reason: string | null; withdrawal_type: string | null; pix_keys: { key_type: string | null; key_value_masked: string | null } | null;
}
const WD_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Pendente", tone: "warn" }, processing: { label: "Processando", tone: "info" }, approved: { label: "Aprovado", tone: "good" },
  completed: { label: "Pago", tone: "good" }, paid: { label: "Pago", tone: "good" }, rejected: { label: "Recusado", tone: "bad" },
  failed: { label: "Falhou", tone: "bad" }, cancelled: { label: "Cancelado", tone: "neutral" },
};
const PIX_TYPE: Record<string, string> = { cpf: "CPF", cnpj: "CNPJ", email: "E-mail", phone: "Telefone", celular: "Telefone", random: "Chave aleatória", evp: "Chave aleatória" };

/** Para onde vai o saque, sem a chave inteira: a chave é guardada cifrada e só a versão mascarada é lida aqui. */
export function withdrawalDestination(w: Pick<WdRow, "withdrawal_type" | "pix_keys">): { title: string; detail: string } {
  if (w.withdrawal_type === "crypto") return { title: "Cripto", detail: "USDT na rede TRON" };
  if (w.withdrawal_type === "pix_copy_paste") return { title: "Pix copia e cola", detail: "Código colado pelo seller" };
  const pk = w.pix_keys;
  if (!pk) return { title: "Pix", detail: "Chave não informada" };
  return { title: `Pix, ${PIX_TYPE[String(pk.key_type ?? "").toLowerCase()] ?? "chave"}`, detail: pk.key_value_masked || "Chave protegida" };
}

/** Saques do seller com o destino e a recusa com motivo (o gatilho do banco devolve o saldo). */
export function SellerWithdrawalsSection({ userId, onChanged }: { userId: string; onChanged?: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, dialog } = useSensitiveConfirm();
  const { ask, dialog: reasonDialog } = useReason();
  const q = useQuery({
    queryKey: ["seller-wd", user?.id, userId, page], staleTime: 30000, queryFn: async () => {
      const { data, error } = await supabase.from("withdrawals")
        .select("id,amount,fee_amount,net_amount,status,created_at,processed_at,rejection_reason,withdrawal_type,pix_keys(key_type,key_value_masked)")
        .eq("user_id", userId).order("created_at", { ascending: false }).order("id").range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw new Error(rpcErrorMessage(error));
      return (data ?? []) as unknown as WdRow[];
    },
  });

  const reject = async (w: WdRow) => {
    if (!user || busy) return;
    const reason = await ask({
      title: `Recusar o saque de ${money(w.amount)}?`, description: "O valor volta para o saldo do seller.",
      label: "Motivo da recusa (o seller lê este texto)", minLength: 5, maxLength: 500, confirmLabel: "Continuar", tone: "danger",
    });
    if (!reason) return;
    confirm(`Recusar o saque de ${money(w.amount)} e devolver o valor ao saldo do seller.`, async () => {
      setBusy(w.id);
      // o servidor confere a situação, devolve o saldo e audita (`withdrawal_reject`)
      const { error } = await supabase.rpc("admin_reject_withdrawal" as never, { _id: w.id, _reason: reason.slice(0, 500) } as never);
      setBusy(null);
      if (error) {
        toast.error(alreadyDecided(error) ? "Este saque já foi decidido." : adminWriteError(error, "Não foi possível recusar o saque. Tente de novo."));
        if (alreadyDecided(error)) void qc.invalidateQueries({ queryKey: ["seller-wd", user.id, userId] });
        return;
      }
      toast.success("Saque recusado. O valor voltou para o saldo do seller.");
      void qc.invalidateQueries({ queryKey: ["seller-wd", user.id, userId] });
      onChanged?.();
    });
  };

  const columns: Column<WdRow>[] = [
    { key: "dest", header: "Destino", cell: (w) => { const d = withdrawalDestination(w); return <IdentityCell primary={d.title} secondary={d.detail} />; } },
    {
      key: "status", header: "Situação", cell: (w) => {
        const s = WD_STATUS[w.status] ?? { label: w.status, tone: "neutral" as Tone };
        return <span className="ss-cellstack"><StatusBadge tone={s.tone}>{s.label}</StatusBadge>{w.rejection_reason && <small>Motivo: {w.rejection_reason}</small>}</span>;
      },
    },
    { key: "when", header: "Pedido em", soft: true, tabular: true, cell: (w) => fmtDateTime(w.created_at) },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (w) => <MoneyCell value={money(w.amount)} sub={`Recebe ${money(w.net_amount)}`} /> },
    { key: "act", header: "", align: "end", cell: (w) => (w.status === "pending" ? <AdminButton size="sm" variant="danger" busy={busy === w.id} onClick={() => void reject(w)}>Recusar</AdminButton> : null) },
  ];
  const rows = q.data ?? [];
  return (
    <>
      <DataTable<WdRow> caption="Saques do seller" columns={columns} rows={rows} rowKey={(w) => w.id}
        loading={q.isPending} error={errorOf(q, "Não foi possível carregar os saques.")}
        empty={<EmptyState title={page ? "Nada nesta página" : "Nenhum saque pedido"} />}
        footer={page > 0 || rows.length >= PAGE ? <PageFoot page={page} rows={rows.length} busy={q.isFetching} onPage={setPage} /> : undefined} />
      {reasonDialog}
      {dialog}
    </>
  );
}

/* ───────────── Premiações ───────────── */

interface Reward { id: string; tier_label: string; tier_value: number; status: string; tracking_code: string | null; tracking_carrier: string | null; shipping_city: string | null; shipping_state: string | null; created_at: string; delivered_at: string | null }
const REWARD_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Aguardando", tone: "warn" }, preparing: { label: "Em preparo", tone: "info" }, approved: { label: "Em preparo", tone: "info" },
  shipped: { label: "Postado", tone: "info" }, delivered: { label: "Entregue", tone: "good" }, cancelled: { label: "Cancelado", tone: "neutral" },
};
const rewardColumns: Column<Reward>[] = [
  { key: "tier", header: "Peça", cell: (r) => <IdentityCell primary={r.tier_label} secondary={`Meta de ${money(r.tier_value)}`} /> },
  { key: "status", header: "Situação", cell: (r) => { const s = REWARD_STATUS[r.status] ?? { label: r.status, tone: "neutral" as Tone }; return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
  { key: "ship", header: "Entrega", soft: true, cell: (r) => [r.shipping_city ? `${r.shipping_city}${r.shipping_state ? `/${r.shipping_state}` : ""}` : null, r.tracking_code ? `rastreio ${r.tracking_carrier ? `${r.tracking_carrier} ` : ""}${r.tracking_code}` : null, r.delivered_at ? `entregue em ${day(r.delivered_at)}` : null].filter(Boolean).join(", ") || "Sem envio" },
  { key: "when", header: "Pedido em", align: "end", soft: true, tabular: true, cell: (r) => day(r.created_at) },
];

/** Pedidos de premiação do seller, só para consulta: andamento e mudanças ficam na tela Premiações. */
export function SellerRewardsSection({ userId }: { userId: string }) {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["seller-rewards", user?.id, userId], staleTime: 30000, queryFn: async () => {
      const { data, error } = await supabase.from("reward_claims").select("id,tier_label,tier_value,status,tracking_code,tracking_carrier,shipping_city,shipping_state,created_at,delivered_at").eq("user_id", userId).order("created_at", { ascending: false });
      if (error) throw new Error(rpcErrorMessage(error));
      return (data ?? []) as Reward[];
    },
  });
  return (
    <DataTable<Reward> caption="Premiações pedidas" columns={rewardColumns} rows={q.data ?? []} rowKey={(r) => r.id}
      loading={q.isPending} error={errorOf(q, "Não foi possível carregar as premiações.")}
      empty={<EmptyState title="Nenhuma premiação pedida" />} />
  );
}

/* ───────────── Transações ───────────── */

/** Vendas reais do seller (sem as simuladas), 25 por página. A linha abre a mesma ficha da venda da tela Transações. */
export function SellerTransactionsSection({ userId, sellerName, sellerEmail, productOf }: {
  userId: string; sellerName?: string; sellerEmail?: string | null; productOf?: (id: string | null) => string;
}) {
  const { user } = useAuth();
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Tx | null>(null);
  const acqs = useQuery({ queryKey: ["acq-basic"], staleTime: 300_000, queryFn: async () => (await supabase.rpc("list_acquirers_basic")).data ?? [] });
  const q = useQuery({
    queryKey: ["seller-tx", user?.id, userId, page], staleTime: 30000, queryFn: async () => {
      const { data, error } = await supabase.from("transactions").select("*").eq("user_id", userId).eq("is_simulated", false)
        .order("created_at", { ascending: false }).order("id").range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw new Error(rpcErrorMessage(error));
      return (data ?? []) as Tx[];
    },
  });
  const acqName = (id: string | null) => (acqs.data as { id: string; name: string }[] | undefined)?.find((a) => a.id === id)?.name;
  const columns: Column<Tx>[] = [
    { key: "who", header: "Comprador", cell: (t) => <IdentityCell primary={t.customer_name || "Sem nome"} secondary={t.customer_email ?? fmtDateTime(t.created_at)} /> },
    { key: "when", header: "Data", soft: true, tabular: true, cell: (t) => fmtDateTime(t.created_at) },
    { key: "method", header: "Forma", soft: true, cell: (t) => [methodLabel(t.payment_method), acqName(t.acquirer_id)].filter(Boolean).join(", ") },
    { key: "status", header: "Situação", cell: (t) => { const s = txSituation(t); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (t) => <MoneyCell value={money(t.amount)} sub={`Líquido ${money(t.net_amount)}`} /> },
  ];
  const rows = q.data ?? [];
  return (
    <>
      <DataTable<Tx> caption="Vendas do seller" columns={columns} rows={rows} rowKey={(t) => t.id}
        onRowClick={setOpen} rowLabel={(t) => `Abrir venda de ${t.customer_name || t.customer_email || "comprador sem nome"}`}
        loading={q.isPending} error={errorOf(q, "Não foi possível carregar as vendas.")}
        empty={<EmptyState title={page ? "Nada nesta página" : "Nenhuma venda real ainda"} text={page ? undefined : "Vendas simuladas não aparecem aqui."} />}
        footer={page > 0 || rows.length >= PAGE ? <PageFoot page={page} rows={rows.length} busy={q.isFetching} onPage={setPage} /> : undefined} />
      <TransactionSheet tx={open} onClose={() => setOpen(null)} sellerOf={() => ({ name: sellerName ?? "Seller", email: sellerEmail })}
        productOf={productOf ?? ((id) => (id ? `Produto ${id.slice(0, 8)}` : "Sem produto"))} />
    </>
  );
}
