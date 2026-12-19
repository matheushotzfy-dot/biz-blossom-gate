import { IdentityCell, MoneyCell, StatusBadge, money, type Column } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { methodLabel, txSituation, type Tx } from "./transactionsModel";

export interface TxContext {
  nameOf: (userId: string) => string;
  productOf: (productId: string | null) => string;
}

/** Venda que não foi paga não soma dinheiro: o valor aparece em cinza. */
const countsAsMoney = (t: Tx) => txSituation(t).tone !== "neutral" && txSituation(t).label !== "Recusada" && txSituation(t).label !== "Pendente";

/**
 * Colunas da lista de vendas do admin (Transações e "Últimas vendas" da Visão geral).
 * A primeira é o cliente: no celular ela vira o título da ficha de cada linha.
 */
export function txColumns(ctx: TxContext, opts: { compact?: boolean } = {}): Column<Tx>[] {
  const cols: Column<Tx>[] = [
    { key: "customer", header: "Cliente", cell: (t) => <IdentityCell primary={t.customer_name || t.customer_email || "Sem nome"} secondary={t.customer_name ? t.customer_email : undefined} /> },
    { key: "seller", header: "Seller e produto", cell: (t) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{ctx.nameOf(t.user_id)}</span>} secondary={ctx.productOf(t.product_id)} /> },
    { key: "date", header: "Data e método", tabular: true, card: "hide", cell: (t) => <IdentityCell primary={<span style={{ fontWeight: 400 }}>{fmtDateTime(t.created_at)}</span>} secondary={methodLabel(t.payment_method)} /> },
    { key: "status", header: "Situação", card: "hide", cell: (t) => { const s = txSituation(t); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (t) => <MoneyCell value={money(t.amount)} tone={countsAsMoney(t) ? undefined : "soft"} /> },
  ];
  return opts.compact ? cols.filter((c) => c.key !== "seller") : cols;
}

/** Linha de apoio da ficha no celular: situação, método e data numa linha só (as três colunas somem da ficha). */
export function txCardMeta(t: Tx) {
  const s = txSituation(t);
  return <><StatusBadge tone={s.tone}>{s.label}</StatusBadge><span>{methodLabel(t.payment_method)}</span><span>{fmtDateTime(t.created_at).replace(/\/\d{4} às/, " às")}</span></>;
}

export const txRowLabel = (t: Tx) => `Abrir venda de ${t.customer_name || t.customer_email || `código ${t.id.slice(0, 8)}`}`;
