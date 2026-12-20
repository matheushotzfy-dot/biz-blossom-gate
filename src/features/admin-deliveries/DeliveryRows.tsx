import { Copy, Receipt, UserRound } from "lucide-react";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, IdentityCell, RowActions, RowMenu, StatusBadge, type Column, type RowMenuItem } from "@/features/admin-ui";
import { waitingLabel } from "@/features/admin-finance/format";
import "@/features/admin-payment-links/adminLinks.css";
import { canRetry, deliveryState, type Delivery } from "./deliveriesModel";

export interface DeliveryContext {
  retrying: string | null;
  busy: boolean;
  onRetry: (d: Delivery) => void;
  onSale: (transactionId: string) => void;
  onSeller: (userId: string) => void;
}

export const productName = (d: Pick<Delivery, "product_name">) => d.product_name || "Produto removido";
export const deliverySeller = (d: Pick<Delivery, "seller_name" | "seller_email" | "seller_user_id">) => d.seller_name || d.seller_email || `Conta ${d.seller_user_id.slice(0, 8)}`;

/** "Aberta há 3 h", "Entregue há 2 dias" (a data exata fica na ficha). */
export function whenLabel(d: Pick<Delivery, "status" | "created_at" | "delivered_at">): string {
  if (d.status === "delivered") return d.delivered_at ? `Entregue ${waitingLabel(d.delivered_at)}` : "Entregue";
  if (d.status === "revoked") return `Criada ${waitingLabel(d.created_at)}`;
  return `Aberta ${waitingLabel(d.created_at)}`;
}

export function deliveryMenuItems(d: Delivery, ctx: DeliveryContext): RowMenuItem[] {
  return [
    { label: "Abrir a venda", icon: Receipt, onSelect: () => ctx.onSale(d.transaction_id) },
    { label: "Abrir ficha do seller", icon: UserRound, onSelect: () => ctx.onSeller(d.seller_user_id) },
    { label: "Copiar código da compra", icon: Copy, onSelect: () => { void copyText(d.transaction_id, "Código copiado"); } },
  ];
}

export function deliveryColumns(ctx: DeliveryContext): Column<Delivery>[] {
  return [
    { key: "who", header: "Produto e comprador", cell: (d) => <IdentityCell primary={productName(d)} secondary={d.customer_email} /> },
    { key: "seller", header: "Vendedor", cell: (d) => <span style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{deliverySeller(d)}</span> },
    { key: "status", header: "Situação", card: "hide", cell: (d) => { const s = deliveryState(d); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    { key: "why", header: "O que aconteceu", cell: (d) => <span className="al-why">{deliveryState(d).short}</span> },
    { key: "when", header: "Quando", soft: true, card: "hide", cell: (d) => <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{whenLabel(d)}</span> },
    {
      key: "act", header: "", align: "end", cell: (d) => (
        <RowActions>
          {deliveryState(d).rowRetry && canRetry(d) && (
            <AdminButton size="sm" busy={ctx.retrying === d.id} disabled={ctx.busy} onClick={() => ctx.onRetry(d)} aria-label={`Reprocessar entrega para ${d.customer_email}`}>Reprocessar</AdminButton>
          )}
          <RowMenu label={`Mais ações da entrega para ${d.customer_email}`} items={deliveryMenuItems(d, ctx)} />
        </RowActions>
      ),
    },
  ];
}

/** Linha de apoio no celular: situação e quando. */
export function deliveryCardMeta(d: Delivery) {
  const s = deliveryState(d);
  return <><StatusBadge tone={s.tone}>{s.label}</StatusBadge><span>{whenLabel(d)}</span></>;
}

export const deliveryRowLabel = (d: Delivery) => `Abrir entrega de ${productName(d)} para ${d.customer_email}`;
