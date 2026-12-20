import { AdminButton, MoneyCell, RowActions, StatusBadge, money, percent, type Column } from "@/features/admin-ui";
import { ItemCell, NumCell, kitTone, plural } from "./catalog";
import { CLASS_INFO, isDeleted, productApproval, stateNote, statusInfo, type ProductItem } from "./productsModel";

export const needsLook = (p: ProductItem) => !isDeleted(p) && p.status === "pending_review";

/** Situação: etiqueta, a classe quando não é White e uma linha de apoio (quem tirou do ar, se nunca foi aprovado). */
export function ProductState({ p }: { p: ProductItem }) {
  const st = statusInfo(p);
  const note = stateNote(p);
  return (
    <span className="cat-state">
      <span className="cat-state-tags">
        <StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>
        {p.classification !== "white" && <StatusBadge tone={kitTone(CLASS_INFO[p.classification].tone)}>{CLASS_INFO[p.classification].label}</StatusBadge>}
      </span>
      {note && <small data-tone={note.tone} title={note.text}>{note.text}</small>}
    </span>
  );
}

/** Apoio da coluna Vendas: as tentativas e, quando o servidor manda `ever_paid`, a aprovação (já pagas ÷ tentativas). */
export function salesSub(p: Pick<ProductItem, "attempts" | "ever_paid">): string {
  if (p.attempts === 0) return "sem tentativas";
  const rate = productApproval(p);
  return rate === null ? plural(p.attempts, "tentativa", "tentativas") : `${percent(rate)} de ${plural(p.attempts, "tentativa", "tentativas")}`;
}

/** Colunas da lista de produtos. A primeira (produto e seller) vira o título da ficha no celular. */
export function productColumns(onAnalyze: (p: ProductItem) => void): Column<ProductItem>[] {
  return [
    { key: "product", header: "Produto", cell: (p) => <ItemCell url={p.image_url} name={p.name} sub={`${p.seller_name}, ${money(p.price)}`} /> },
    { key: "state", header: "Situação", card: "hide", cell: (p) => <ProductState p={p} /> },
    { key: "sales", header: "Vendas", align: "end", cell: (p) => <NumCell value={p.sales.toLocaleString("pt-BR")} sub={salesSub(p)} /> },
    { key: "gross", header: "Faturado", align: "end", card: "aside", cell: (p) => <MoneyCell value={money(p.gross)} sub={p.refunded > 0 ? `${money(p.refunded)} devolvidos` : undefined} tone={p.gross === 0 ? "soft" : undefined} /> },
    {
      key: "issues", header: "Contestações", align: "end", cell: (p) => p.chargebacks === 0 && p.refunds === 0
        ? <NumCell value="Nenhuma" tone="soft" />
        : <NumCell value={p.chargebacks > 0 ? plural(p.chargebacks, "chargeback", "chargebacks") : plural(p.refunds, "reembolso", "reembolsos")} tone={p.chargebacks > 0 ? "bad" : undefined}
          sub={p.chargebacks > 0 && p.refunds > 0 ? plural(p.refunds, "reembolso", "reembolsos") : undefined} />,
    },
    { key: "act", header: "", align: "end", cell: (p) => (needsLook(p) ? <RowActions><AdminButton size="sm" onClick={() => onAnalyze(p)}>Analisar</AdminButton></RowActions> : null) },
  ];
}

/** Linha de apoio da ficha no celular: situação e classe numa linha só. */
export function productCardMeta(p: ProductItem) {
  return <ProductState p={p} />;
}

export const productRowLabel = (p: ProductItem) => `Abrir ${p.name}, de ${p.seller_name}`;
