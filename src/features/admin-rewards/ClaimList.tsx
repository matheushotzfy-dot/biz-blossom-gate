import { IdentityCell, StatusBadge, type Column } from "@/features/admin-ui";
import { STATUS_INFO, brl0, claimRef, place, sellerLabel, shortDate, statusLine, type ClaimRow } from "./rewardsModel";

/** Colunas da lista de pedidos. A primeira é a peça: no celular ela vira o título da ficha de cada linha. */
export function claimColumns(now = Date.now()): Column<ClaimRow>[] {
  return [
    { key: "tier", header: "Peça", cell: (c) => <IdentityCell primary={c.tier_label} secondary={`Meta ${brl0(c.tier_value)}, ${claimRef(c.id)}`} /> },
    { key: "seller", header: "Seller e destino", cell: (c) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{sellerLabel(c.seller)}</span>} secondary={`Para ${c.recipient_name}${place(c) ? `, ${place(c)}` : ""}`} /> },
    {
      key: "status", header: "Situação", card: "hide", cell: (c) => {
        const line = statusLine(c, now);
        return (
          <span className="apr-state">
            <StatusBadge tone={STATUS_INFO[c.status].tone}>{STATUS_INFO[c.status].label}</StatusBadge>
            {line && <span className="apr-when" data-tone={c.status === "pending" ? "warn" : undefined}>{line}</span>}
          </span>
        );
      },
    },
    { key: "date", header: "Pedido em", align: "end", tabular: true, soft: true, card: "aside", cell: (c) => shortDate(c.created_at) },
  ];
}

/** Linha de apoio da ficha no celular: situação e o que importa da etapa. */
export function claimCardMeta(c: ClaimRow, now = Date.now()) {
  const line = statusLine(c, now);
  return <><StatusBadge tone={STATUS_INFO[c.status].tone}>{STATUS_INFO[c.status].label}</StatusBadge>{line && <span>{line}</span>}</>;
}

export const claimRowLabel = (c: ClaimRow) => `Abrir pedido ${c.tier_label} de ${sellerLabel(c.seller)}, ${STATUS_INFO[c.status].label.toLowerCase()}`;
