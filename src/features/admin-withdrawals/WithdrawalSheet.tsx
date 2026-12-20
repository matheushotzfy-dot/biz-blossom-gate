import { Copy, Hash, Repeat, Users } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, DetailSheet, InfoList, Notice, RowMenu, SheetSection, money, useLastValue, type InfoItem, type RowMenuItem } from "@/features/admin-ui";
import { PayoutDestination } from "./PayoutTarget";
import { autoWithdrawLabel, type AutoConfig } from "./AutoApprovalDialog";
import { waitingText } from "./WithdrawalRows";
import { TYPE_LABEL, fmtDateTime, statusOf, typeOf, waitingLabel, type Alert, type SellerState, type WdExtra } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals"> & WdExtra;

const ACCOUNT_LABEL: Record<string, string> = {
  approved: "Aprovado", active: "Ativo", pending: "Documentos pendentes", pending_review: "Em análise", rejected: "Reprovado",
  blocked: "Bloqueado", banned: "Banido", suspended: "Suspenso", frozen: "Congelado",
};

export interface WithdrawalSheetProps {
  withdrawal: Withdrawal | null;
  onClose: () => void;
  seller: { name: string; email: string };
  /** `undefined` = a leitura da conta ainda não chegou; `null` = falhou. */
  state: SellerState | null | undefined;
  alerts: Alert[];
  payBlock: string | null;
  auto?: AutoConfig;
  nameOf: (id: string | null) => string;
  busy: boolean;
  onReject: (w: Withdrawal) => void;
  onCryptoSend: (w: Withdrawal) => void;
  onFixHash: (w: Withdrawal) => void;
  /** A linha inteira do pedido não carregou: mostra o aviso com "Tentar de novo". */
  rowError?: () => void;
  onPickProof: (w: Withdrawal) => void;
  onViewProof: (path: string) => void;
  onAuto: (userId: string) => void;
  onOpenSellers?: (email: string) => void;
}

/** Ficha do saque: tudo para decidir (conta do seller, destino do pedido, valores, histórico) e as ações no pé. */
export function WithdrawalSheet(p: WithdrawalSheetProps) {
  const w = useLastValue(p.withdrawal);
  if (!w) return null;
  const s = statusOf(w);
  const pending = w.status === "pending";
  const crypto = typeOf(w) === "crypto";
  const st = p.state;

  const sellerItems: InfoItem[] = [
    { label: "Nome", value: p.seller.name },
    { label: "E-mail", value: p.seller.email || "Não carregado", copy: p.seller.email || null },
    { label: "Cadastro", value: st ? ACCOUNT_LABEL[st.accountStatus ?? ""] ?? st.accountStatus : st === null ? "Não carregou" : "Carregando",
      tone: st?.accountStatus && !["approved", "active"].includes(st.accountStatus) ? "warn" : undefined, hidden: !!st && !st.accountStatus },
    { label: "Bloqueio de saque", value: st?.block ? `${st.block.reason}${st.block.since ? `, desde ${fmtDateTime(st.block.since)}` : ""}` : "Nenhum", tone: st?.block ? "bad" : undefined, hidden: !st },
    { label: "Saldo congelado", value: "Sim", tone: "bad", hidden: !st?.balanceFrozen },
    { label: "Conta criada", value: st?.createdAt ? `${fmtDateTime(st.createdAt)}, ${waitingLabel(st.createdAt)}` : null, hidden: !st?.createdAt },
    { label: "Saque automático", value: autoWithdrawLabel(p.auto) ? `${autoWithdrawLabel(p.auto)}, ligado pelo seller` : null, hidden: !autoWithdrawLabel(p.auto) },
  ];
  const values: InfoItem[] = [
    { label: "Pedido", value: money(w.amount) },
    { label: "Taxa de saque", value: `− ${money(w.fee_amount)}` },
    { label: "Seller recebe", value: money(w.net_amount), strong: true },
  ];
  const history: InfoItem[] = [
    { label: "Pedido em", value: `${fmtDateTime(w.created_at)}${pending ? `, ${waitingText(w.created_at).toLowerCase()}` : ""}` },
    { label: "Origem", value: w.origin === "auto" ? "Saque automático do seller" : "Pedido do seller" },
    { label: "Tipo", value: TYPE_LABEL[typeOf(w)] },
    { label: crypto && w.status === "approved" ? "Enviado por" : "Decidido por", value: p.nameOf(w.processed_by), hidden: pending || !w.processed_by },
    { label: crypto && w.status === "approved" ? "Enviado em" : "Decidido em", value: fmtDateTime(w.processed_at), hidden: pending || !w.processed_at },
    { label: "Motivo da recusa", value: w.rejection_reason, hidden: !w.rejection_reason },
    { label: "Última falha", value: w.failure_code, tone: "bad", hidden: !w.failure_code },
    { label: "Comprovante", value: w.payment_proof_url ? "Anexado" : "Nenhum", hidden: w.status !== "approved" },
    { label: "Código do saque", value: w.id, copy: w.id },
  ];

  const menu: RowMenuItem[] = [
    { label: "Copiar código do saque", icon: Copy, onSelect: () => { void copyText(w.id, "Código do saque copiado"); } },
    ...(p.seller.email && p.onOpenSellers ? [{ label: "Abrir o seller em Sellers", icon: Users, onSelect: () => p.onOpenSellers?.(p.seller.email) }] : []),
    ...(autoWithdrawLabel(p.auto) ? [{ label: "Ver saque automático do seller", icon: Repeat, onSelect: () => p.onAuto(w.user_id) }] : []),
    ...(crypto && w.status === "approved" && w.crypto_tx_hash ? [{ label: "Corrigir hash", icon: Hash, separatorBefore: true, disabled: p.busy, onSelect: () => p.onFixHash(w) }] : []),
  ];

  const footer = pending ? (
    <>
      <AdminButton variant="danger" disabled={p.busy} onClick={() => p.onReject(w)}>Recusar saque</AdminButton>
      {crypto && <AdminButton variant="primary" disabled={!!p.payBlock || p.busy} onClick={() => p.onCryptoSend(w)}>Informar envio</AdminButton>}
    </>
  ) : w.status === "approved" ? (
    <>
      {w.payment_proof_url && <AdminButton onClick={() => p.onViewProof(w.payment_proof_url as string)}>Ver comprovante</AdminButton>}
      <AdminButton busy={p.busy} onClick={() => p.onPickProof(w)}>{w.payment_proof_url ? "Trocar comprovante" : "Anexar comprovante"}</AdminButton>
    </>
  ) : undefined;

  const bad = pending ? p.alerts.filter((a) => a.tone === "bad") : [];
  const warn = pending ? p.alerts.filter((a) => a.tone === "warn") : [];

  return (
    <DetailSheet open={!!p.withdrawal} onClose={p.onClose} title={`Saque de ${p.seller.name}`} subtitle={`${TYPE_LABEL[typeOf(w)]}, ${pending ? waitingText(w.created_at).toLowerCase() : `pedido em ${fmtDateTime(w.created_at)}`}`}
      badge={s} menu={<RowMenu label="Mais ações do saque" items={menu} />} footer={footer}>
      <div className="au-sheet-hero">
        <div><p>Valor do pedido</p><b>{money(w.amount)}</b></div>
        <p>Seller recebe {money(w.net_amount)}</p>
      </div>
      {(pending && (p.payBlock || bad.length > 0 || warn.length > 0 || st === null)) && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8, marginTop: 16 }}>
          {p.payBlock && crypto && <Notice tone="bad">{p.payBlock}</Notice>}
          {!crypto && bad.length > 0 && <Notice tone="bad">{bad.map((a) => a.label).join(", ")}. Confira em Sellers antes de decidir.</Notice>}
          {warn.length > 0 && <Notice tone="warn">{warn.map((a) => a.label).join(", ")}.</Notice>}
          {st === null && <Notice tone="warn">Não deu para conferir o bloqueio e a situação da conta deste seller. Use "Atualizar" antes de enviar.</Notice>}
        </div>
      )}
      {pending && crypto && <div style={{ marginTop: 8 }}><Notice tone="info">Recusar devolve o valor ao seller. Só recuse se você ainda não enviou o USDT.</Notice></div>}
      {p.rowError && <div style={{ marginTop: 8 }}><Notice tone="warn" action={{ label: "Tentar de novo", onClick: p.rowError }}>Parte do pedido não carregou (código copia e cola, comprovante). O resto da ficha está certo.</Notice></div>}
      <SheetSection title="Seller"><InfoList items={sellerItems} /></SheetSection>
      <SheetSection title="Destino"><PayoutDestination withdrawal={w} /></SheetSection>
      <SheetSection title="Valores"><InfoList items={values} /></SheetSection>
      <SheetSection title="Histórico"><InfoList items={history} /></SheetSection>
    </DetailSheet>
  );
}
