import { Copy, ExternalLink, ShieldAlert, ShieldCheck, ShieldOff, UserRound } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/components/seller-ui/copy";
import { IdentityCell, MoneyCell, RowMenu, StatusBadge, money, type Column, type RowMenuItem } from "@/features/admin-ui";
import { ACTION_LABEL, linkSituation, moderationActions, openLinkWithoutCounting, pricingLabel, publicLinkUrl, type LinkRow, type ModerationAction } from "./linksModel";

export interface LinkContext {
  busy: boolean;
  onAction: (l: LinkRow, a: ModerationAction) => void;
  onSeller: (userId: string) => void;
}

export const sellerName = (l: Pick<LinkRow, "seller_name" | "seller_email" | "user_id">) => l.seller_name || l.seller_email || `Conta ${l.user_id.slice(0, 8)}`;

/** Situação do link e, quando a equipe marcou, a revisão ao lado. */
export function SituationBadges({ l }: { l: LinkRow }) {
  const s = linkSituation(l);
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }}>
      <StatusBadge tone={s.tone}>{s.label}</StatusBadge>
      {l.admin_status === "review" && <StatusBadge tone="warn">Em revisão</StatusBadge>}
    </span>
  );
}

const ACTION_ICON = { block: ShieldOff, unblock: ShieldCheck, review: ShieldAlert, clear: ShieldCheck } as const;

/** Itens do menu "Mais ações" de um link (linha e ficha usam o mesmo). */
export function linkMenuItems(l: LinkRow, ctx: LinkContext, opts: { withModeration?: boolean } = {}): RowMenuItem[] {
  const items: RowMenuItem[] = [
    { label: "Abrir a página do link", icon: ExternalLink, onSelect: () => { if (!openLinkWithoutCounting(l.slug)) toast.error("O navegador bloqueou a nova aba. Libere janelas para este site."); } },
    { label: "Copiar endereço", icon: Copy, onSelect: () => { void copyText(publicLinkUrl(l.slug), "Endereço copiado"); } },
    { label: "Abrir ficha do seller", icon: UserRound, onSelect: () => ctx.onSeller(l.user_id) },
  ];
  if (opts.withModeration !== false) {
    moderationActions(l).forEach((a, i) => items.push({
      label: ACTION_LABEL[a], icon: ACTION_ICON[a], danger: a === "block", disabled: ctx.busy, separatorBefore: i === 0, onSelect: () => ctx.onAction(l, a),
    }));
  }
  return items;
}

/** Colunas da lista de links. A primeira (título) vira o título da ficha no celular. */
export function linkColumns(ctx: LinkContext): Column<LinkRow>[] {
  return [
    { key: "link", header: "Link", cell: (l) => <IdentityCell primary={l.title} secondary={`/pl/${l.slug}`} /> },
    { key: "seller", header: "Vendedor", cell: (l) => <IdentityCell primary={<span style={{ fontWeight: 500 }}>{sellerName(l)}</span>} secondary={l.seller_name ? l.seller_email : undefined} /> },
    { key: "status", header: "Situação", card: "hide", cell: (l) => <SituationBadges l={l} /> },
    { key: "price", header: "Valor", align: "end", tabular: true, cell: (l) => (l.pricing_type === "fixed" || !l.pricing_type ? money(l.amount) : <span style={{ color: "var(--au-soft)" }}>{l.pricing_type === "fixed_options" ? "Opções" : "Livre"}</span>) },
    { key: "net", header: "Líquido vendido", align: "end", card: "aside", cell: (l) => <MoneyCell value={money(l.net_revenue)} tone={l.net_revenue > 0 ? undefined : "soft"} sub={l.pending_count > 0 ? `${l.pending_count} ${l.pending_count === 1 ? "pendente" : "pendentes"}` : undefined} /> },
    { key: "menu", header: "", align: "end", width: 56, cell: (l) => <RowMenu label={`Mais ações do link ${l.title}`} items={linkMenuItems(l, ctx)} /> },
  ];
}

/** Linha de apoio da ficha no celular: situação e preço. */
export function linkCardMeta(l: LinkRow) {
  return <><SituationBadges l={l} /><span>{pricingLabel(l)}</span></>;
}

export const linkRowLabel = (l: LinkRow) => `Abrir link ${l.title}`;
