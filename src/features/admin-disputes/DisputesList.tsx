import { Copy, CreditCard, UserRound } from "lucide-react";
import { AdminButton, IdentityCell, MoneyCell, RowActions, RowMenu, StatusBadge, money, type Column, type RowMenuItem, type Tone } from "@/features/admin-ui";
import { copyText } from "@/components/seller-ui/copy";
import { dateLabel, deadlineInfo, deadlineTone, isActive, shortId, statusInfo, typeLabel, type DisputeItem, type Tone as OldTone } from "./disputesModel";
import "./disputes.css";

/** Tom antigo do modelo (usado por outras telas) para o tom do kit. */
export const kitTone = (t: OldTone): Tone => (t === "success" ? "good" : t === "warning" ? "warn" : t === "destructive" ? "bad" : t === "info" ? "info" : "neutral");

/** "17/12 às 01:36": sem o ano, que só ocupa espaço na tabela. */
export const shortDate = (iso: string | null) => dateLabel(iso).replace(/\/\d{4} às/, " às");

export const buyerOf = (d: Pick<DisputeItem, "buyer_name" | "buyer_email">) => d.buyer_name || d.buyer_email || "Comprador sem nome";

/** Etiqueta da situação e, embaixo, o prazo (ativa) ou o dia da decisão (encerrada). */
export function DisputeState({ d, now }: { d: DisputeItem; now: number }) {
  const st = statusInfo(d);
  const dl = deadlineInfo(d, now);
  const tone = deadlineTone(d, now);
  return (
    <span className="dsp-state">
      <StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>
      {dl && dl.label !== "Defesa enviada" && <span className="dsp-when" data-tone={tone}>{dl.label}</span>}
      {!isActive(d) && d.resolved_at && <span className="dsp-when">em {shortDate(d.resolved_at)}</span>}
    </span>
  );
}

export interface RowTools {
  now: number;
  onOpen: (d: DisputeItem) => void;
  onOpenSale?: (d: DisputeItem) => void;
  onOpenSeller?: (d: DisputeItem) => void;
}

/** "Mais ações" de uma disputa: abrir a venda e o seller nas fichas de sempre, copiar códigos. */
export function disputeMenu(d: DisputeItem, t: Pick<RowTools, "onOpenSale" | "onOpenSeller">): RowMenuItem[] {
  return [
    ...(t.onOpenSale ? [{ label: "Abrir a venda", icon: CreditCard, onSelect: () => t.onOpenSale?.(d) }] : []),
    ...(t.onOpenSeller && d.seller_user_id ? [{ label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => t.onOpenSeller?.(d) }] : []),
    { label: "Copiar código da venda", icon: Copy, separatorBefore: !!(t.onOpenSale || t.onOpenSeller), onSelect: () => { void copyText(d.transaction_id, "Código da venda copiado"); } },
    { label: "Copiar código da disputa", icon: Copy, onSelect: () => { void copyText(d.id, "Código da disputa copiado"); } },
  ];
}

export function disputeColumns(t: RowTools): Column<DisputeItem>[] {
  return [
    { key: "seller", header: "Seller e venda", cell: (d) => <IdentityCell primary={d.seller_name} secondary={`${d.product_name || "Produto"}, venda ${shortId(d.transaction_id)}`} /> },
    { key: "type", header: "Tipo e abertura", card: "hide", cell: (d) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{typeLabel(d.type)}</span>} secondary={shortDate(d.created_at)} /> },
    { key: "buyer", header: "Comprador", cell: (d) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{buyerOf(d)}</span>} secondary={d.buyer_name ? d.buyer_email ?? undefined : undefined} /> },
    { key: "state", header: "Situação", card: "hide", cell: (d) => <DisputeState d={d} now={t.now} /> },
    {
      key: "amount", header: "Valor", align: "end", card: "aside",
      cell: (d) => <MoneyCell value={money(d.amount)} tone={isActive(d) ? undefined : "soft"}
        sub={isActive(d) && d.held_amount > 0 ? `${money(d.held_amount)} congelados` : d.status === "resolved_buyer" && d.fee_amount > 0 ? `mais ${money(d.fee_amount)} de taxa` : undefined} />,
    },
    {
      key: "act", header: "", align: "end", width: 1,
      cell: (d) => (
        <RowActions>
          {isActive(d) && <AdminButton size="sm" onClick={() => t.onOpen(d)} aria-label={`Analisar ${typeLabel(d.type)} de ${d.seller_name}`}>Analisar</AdminButton>}
          <RowMenu label={`Mais ações da disputa de ${d.seller_name}`} items={disputeMenu(d, t)} />
        </RowActions>
      ),
    },
  ];
}

/** Linha de apoio da ficha do celular: situação, tipo e prazo. */
export function disputeCardMeta(d: DisputeItem, now: number) {
  const st = statusInfo(d);
  const dl = deadlineInfo(d, now);
  return (
    <>
      <StatusBadge tone={kitTone(st.tone)}>{st.label}</StatusBadge>
      <span>{typeLabel(d.type)}</span>
      {dl && dl.label !== "Defesa enviada" ? <span className="dsp-when" data-tone={deadlineTone(d, now)}>{dl.label}</span> : <span>{shortDate(d.created_at)}</span>}
    </>
  );
}

export const disputeRowLabel = (d: DisputeItem) => `Abrir ${typeLabel(d.type)} de ${d.seller_name}, ${money(d.amount)}`;
