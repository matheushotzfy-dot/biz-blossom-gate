import { IdentityCell, MoneyCell, StatusBadge, count, money, type Column } from "@/features/admin-ui";
import { NumCell, StateCell } from "@/features/admin-crescimento/parts";
import { kitTone, plural } from "@/features/admin-crescimento/shared";
import { affiliateState, conversionLabel, pctLabel, productProgramState, refundAttention, type AffiliateItem, type ProductItem } from "./affiliatesModel";

/* ───────── visão por afiliado ───────── */

export const affiliateColumns: Column<AffiliateItem>[] = [
  { key: "who", header: "Afiliado", cell: (a) => <IdentityCell primary={a.name} secondary={a.email ?? "Sem e-mail"} /> },
  {
    key: "state", header: "Situação", card: "hide", cell: (a) => {
      const st = affiliateState(a);
      const warn = refundAttention(a);
      return <StateCell tone={kitTone(st.tone)} label={st.label} note={warn ?? (a.hold_reason ? `Motivo: ${a.hold_reason}` : undefined)} noteTone={warn ? "warn" : undefined} />;
    },
  },
  { key: "links", header: "Links no ar", align: "end", cell: (a) => <NumCell value={`${count(a.links_active)} de ${count(a.links)}`} sub={`${plural(a.products, "produto", "produtos")}, ${plural(a.sellers, "seller", "sellers")}`} /> },
  { key: "clicks", header: "Cliques", align: "end", cell: (a) => <NumCell value={count(a.clicks)} sub={conversionLabel(a.sales, a.clicks)} /> },
  { key: "sales", header: "Vendas pagas", align: "end", cell: (a) => <NumCell value={count(a.sales)} sub={a.refunded > 0 ? plural(a.refunded, "estornada", "estornadas") : undefined} subTone={refundAttention(a) ? "warn" : undefined} /> },
  { key: "commission", header: "Comissão", align: "end", card: "aside", cell: (a) => <MoneyCell value={money(a.commission)} sub={a.reversed > 0 ? `${money(a.reversed)} estornados` : a.revenue > 0 ? `de ${money(a.revenue)}` : undefined} tone={a.commission > 0 ? undefined : "soft"} /> },
];

export function affiliateCardMeta(a: AffiliateItem) {
  const st = affiliateState(a);
  const warn = refundAttention(a);
  return <><StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>{warn && <span style={{ color: "var(--au-warn)", fontWeight: 600 }}>{warn}</span>}</>;
}

export const affiliateRowLabel = (a: AffiliateItem) => `Abrir afiliado ${a.name}`;

/* ───────── visão por produto ───────── */

export const productColumns: Column<ProductItem>[] = [
  { key: "product", header: "Produto", cell: (p) => <IdentityCell primary={p.name} secondary={p.seller_name} /> },
  {
    key: "program", header: "Programa", card: "hide", cell: (p) => {
      const st = productProgramState(p);
      return <StateCell tone={kitTone(st.tone)} label={st.label} note={`Comissão ${pctLabel(p.commission_pct)}${p.price != null ? ` de ${money(p.price)}` : ""}`} />;
    },
  },
  { key: "affiliates", header: "Afiliados", align: "end", cell: (p) => <NumCell value={count(p.affiliates)} sub={`${count(p.links_active)} de ${plural(p.links, "link no ar", "links no ar")}`} /> },
  { key: "clicks", header: "Cliques", align: "end", cell: (p) => <NumCell value={count(p.clicks)} /> },
  { key: "sales", header: "Vendas pagas", align: "end", cell: (p) => <NumCell value={count(p.sales)} sub={p.refunded > 0 ? plural(p.refunded, "estornada", "estornadas") : `${money(p.revenue)} vendidos`} /> },
  { key: "commission", header: "Comissão paga", align: "end", card: "aside", cell: (p) => <MoneyCell value={money(p.commission)} tone={p.commission > 0 ? undefined : "soft"} /> },
];

export function productCardMeta(p: ProductItem) {
  const st = productProgramState(p);
  return <><StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge><span>Comissão {pctLabel(p.commission_pct)}</span></>;
}

export const productRowLabel = (p: ProductItem) => `Abrir produto ${p.name}`;
