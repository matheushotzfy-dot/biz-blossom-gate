import { Copy, FileText, Hash, Paperclip, XCircle } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import { Checkbox } from "@/components/ui/checkbox";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, IdentityCell, MoneyCell, RowActions, RowMenu, StatusBadge, money, type Column, type RowMenuItem } from "@/features/admin-ui";
import { destinationSummary } from "./PayoutTarget";
import { fmtDateTime, statusOf, waitingLabel, type Alert, type WdExtra } from "./withdrawalsModel";

type Withdrawal = Tables<"withdrawals"> & WdExtra;

export interface RowContext {
  nameOf: (userId: string) => string;
  emailOf: (userId: string) => string;
  alertsOf: (w: Withdrawal) => Alert[];
  /** Motivo para não deixar fechar o cripto agora (bloqueio, congelamento), ou nulo. */
  payBlockOf: (w: Withdrawal) => string | null;
  /** A lista só tem pendentes: a etiqueta mostra o alerta em vez de repetir "Pendente". */
  onlyPending: boolean;
  /** Modo "Selecionar": a coluna da ação vira a caixa de seleção (só pendentes). */
  selecting: boolean;
  selected: Set<string>;
  onToggle: (id: string) => void;
  /** Saques sendo gravados agora: a linha não aceita outra ação até a resposta. */
  busy: Set<string>;
  onCryptoSend: (w: Withdrawal) => void;
  /** Saque cripto já enviado: trocar o hash colado errado. */
  onFixHash?: (w: Withdrawal) => void;
  onReject: (w: Withdrawal) => void;
  onPickProof: (w: Withdrawal) => void;
  onViewProof: (path: string) => void;
  now: number;
}

const short = (iso: string) => fmtDateTime(iso).replace(/\/\d{4} às/, " às");
/** "Esperando há 2 dias" ou "Chegou agora". */
export const waitingText = (iso: string, now = Date.now()) => { const w = waitingLabel(iso, now); return w === "agora" ? "Chegou agora" : `Esperando ${w}`; };

export function rowMenuItems(w: Withdrawal, ctx: RowContext): RowMenuItem[] {
  const busy = ctx.busy.has(w.id);
  const items: RowMenuItem[] = [];
  if (w.status === "approved") {
    items.push({ label: w.payment_proof_url ? "Trocar comprovante" : "Anexar comprovante", icon: Paperclip, disabled: busy, onSelect: () => ctx.onPickProof(w) });
    if (w.payment_proof_url) items.push({ label: "Ver comprovante", icon: FileText, onSelect: () => ctx.onViewProof(w.payment_proof_url as string) });
    if (w.withdrawal_type === "crypto" && w.crypto_tx_hash && ctx.onFixHash) items.push({ label: "Corrigir hash", icon: Hash, disabled: busy, onSelect: () => ctx.onFixHash?.(w) });
  }
  items.push({ label: "Copiar código do saque", icon: Copy, onSelect: () => { void copyText(w.id, "Código do saque copiado"); } });
  if (w.status === "pending") items.push({ label: "Recusar saque", icon: XCircle, danger: true, separatorBefore: true, disabled: busy, onSelect: () => ctx.onReject(w) });
  return items;
}

/** Colunas da fila de saques. A primeira (seller) vira o título da ficha no celular. */
export function wdColumns(ctx: RowContext): Column<Withdrawal>[] {
  return [
    { key: "seller", header: "Seller", cell: (w) => <IdentityCell primary={ctx.nameOf(w.user_id)} secondary={ctx.emailOf(w.user_id) || undefined} /> },
    { key: "dest", header: "Destino", cell: (w) => { const d = destinationSummary(w); return <IdentityCell primary={<span style={{ fontWeight: 500 }}>{d.primary}</span>} secondary={d.secondary} />; } },
    {
      key: "when", header: "Pedido", tabular: true, card: "hide",
      cell: (w) => <IdentityCell primary={<span style={{ fontWeight: 400 }}>{short(w.created_at)}</span>}
        secondary={w.status === "pending" ? waitingText(w.created_at, ctx.now) :w.processed_at ? `Decidido em ${short(w.processed_at)}` : undefined} />,
    },
    { key: "status", header: "Situação", card: "hide", cell: (w) => <Badges w={w} ctx={ctx} /> },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (w) => <MoneyCell value={money(w.amount)} sub={`Líquido ${money(w.net_amount)}`} tone={w.status === "rejected" ? "soft" : undefined} /> },
    {
      key: "act", header: "", align: "end", width: 1,
      cell: (w) => {
        if (ctx.selecting) {
          return w.status === "pending"
            ? <Checkbox checked={ctx.selected.has(w.id)} disabled={ctx.busy.has(w.id)} onCheckedChange={() => ctx.onToggle(w.id)} aria-label={`Selecionar saque de ${ctx.nameOf(w.user_id)}`} />
            : null;
        }
        const crypto = w.status === "pending" && w.withdrawal_type === "crypto";
        const blocked = crypto ? ctx.payBlockOf(w) : null;
        return (
          <RowActions>
            {crypto && (
              <AdminButton size="sm" disabled={!!blocked || ctx.busy.has(w.id)} title={blocked ?? undefined} onClick={() => ctx.onCryptoSend(w)}>Informar envio</AdminButton>
            )}
            <RowMenu label={`Mais ações do saque de ${ctx.nameOf(w.user_id)}`} items={rowMenuItems(w, ctx)} />
          </RowActions>
        );
      },
    },
  ];
}

function Badges({ w, ctx }: { w: Withdrawal; ctx: RowContext }) {
  const s = statusOf(w);
  const alerts = w.status === "pending" ? ctx.alertsOf(w) : [];
  const first = alerts[0];
  // Na visão de pendentes todos são "Pendente": a etiqueta vira o alerta mais grave (ou some).
  const showStatus = !ctx.onlyPending || !first;
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }}>
      {showStatus && <StatusBadge tone={s.tone}>{s.label}</StatusBadge>}
      {first && <StatusBadge tone={first.tone}>{alerts.length > 1 ? `${first.label} e mais ${alerts.length - 1}` : first.label}</StatusBadge>}
    </span>
  );
}

/** Linha de apoio da ficha no celular: situação, alerta e espera numa linha só. */
export function wdCardMeta(ctx: RowContext) {
  return (w: Withdrawal) => (
    <>
      <Badges w={w} ctx={ctx} />
      <span>{w.status === "pending" ? waitingLabel(w.created_at, ctx.now) : short(w.processed_at || w.created_at)}</span>
    </>
  );
}

export const wdRowLabel = (nameOf: (id: string) => string) => (w: Withdrawal) => `Abrir saque de ${nameOf(w.user_id)}, ${money(w.amount)}`;

/** Fio colorido à esquerda da linha: vermelho com bloqueio ou congelamento, âmbar com outro alerta. */
export const wdRowTone = (ctx: Pick<RowContext, "alertsOf">) => (w: Withdrawal): "warn" | "bad" | undefined => {
  if (w.status !== "pending") return undefined;
  const a = ctx.alertsOf(w);
  return a.some((x) => x.tone === "bad") ? "bad" : a.length ? "warn" : undefined;
};
