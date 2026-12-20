import { IdentityCell, MoneyCell, StatusBadge, money, type Column } from "@/features/admin-ui";
import { NumCell, kitTone, plural } from "@/features/admin-products/catalog";
import { discountLabel, expiryLabel, isFullDiscount, stateInfo, usesLabel, type CouponItem } from "./couponsModel";

/** Situação: etiqueta e uma linha (cupom que zera o preço, motivo da pausa da equipe ou validade). */
export function CouponStateCell({ c }: { c: CouponItem }) {
  const st = stateInfo(c.state);
  const expiry = expiryLabel(c);
  const note = c.state === "held" && c.hold_reason ? { text: `Motivo: ${c.hold_reason}`, tone: undefined }
    : isFullDiscount(c) && c.state === "active" ? { text: "100%: o preço cai para R$ 0,01", tone: "warn" as const }
      : expiry ? { text: expiry, tone: undefined } : null;
  return (
    <span className="cat-state">
      <StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>
      {note && <small data-tone={note.tone} title={note.text}>{note.text}</small>}
    </span>
  );
}

export const couponColumns: Column<CouponItem>[] = [
  { key: "code", header: "Cupom", cell: (c) => <span className="cat-tight"><IdentityCell primary={c.code} secondary={`${discountLabel(c)} de desconto`} /></span> },
  { key: "seller", header: "Seller e produto", cell: (c) => <span className="cat-tight"><IdentityCell primary={<span style={{ fontWeight: 500 }}>{c.seller_name}</span>} secondary={c.product_id ? `${c.product_name ?? "Produto"}${c.product_deleted ? " (apagado)" : ""}` : "Todos os produtos"} /></span> },
  { key: "state", header: "Situação", card: "hide", cell: (c) => <CouponStateCell c={c} /> },
  { key: "uses", header: "Usos", align: "end", tabular: true, cell: (c) => <NumCell value={usesLabel(c)} sub={c.buyers > 0 ? plural(c.buyers, "comprador", "compradores") : undefined} /> },
  { key: "discount", header: "Desconto dado", align: "end", card: "aside", cell: (c) => <MoneyCell value={money(c.discount)} tone={c.discount === 0 ? "soft" : undefined} sub={c.sales > 0 ? plural(c.sales, "venda paga", "vendas pagas") : "Nenhuma venda paga"} /> },
];

export const couponRowLabel = (c: CouponItem) => `Abrir o cupom ${c.code}, de ${c.seller_name}`;
