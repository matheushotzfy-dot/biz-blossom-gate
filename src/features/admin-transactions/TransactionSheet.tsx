import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Braces, Copy, ExternalLink, Mail, MessageCircle } from "lucide-react";
import { TransactionTimeline } from "@/components/transactions/TransactionTimeline";
import { trackingParams } from "@/components/transactions/detailMeta";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, DetailSheet, InfoList, Notice, RowMenu, SheetSection, money, percent, useLastValue, type InfoItem, type RowMenuItem } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { formatPhone } from "@/features/kyc/kycReviewModel";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { disputeTabFor, methodLabel, txSituation, type Tx } from "./transactionsModel";

const SOURCE_LABEL: Record<string, string> = { checkout: "Checkout", api: "API", payment_link: "Link de pagamento", link: "Link de pagamento", subscription: "Assinatura", manual: "Manual" };
const CAMPAIGN_LABEL: Record<string, string> = { utm_source: "Fonte", utm_medium: "Meio", utm_campaign: "Campanha", utm_content: "Conteúdo", utm_term: "Termo", src: "Código src", sck: "Código sck" };

export interface SheetSeller { name: string; email?: string | null }

interface Props {
  /** `null` fecha a ficha (a última venda fica na tela só enquanto ela desliza para fora). */
  tx: (Tx & { buyer_ip?: string | null }) | null;
  onClose: () => void;
  sellerOf: (userId: string) => SheetSeller;
  productOf: (productId: string | null) => string;
  /** Só para quem pode abrir as outras telas (MED Pix, Chargeback, Reembolsos). */
  onNavigate?: (tab: string) => void;
}

const num = (v: unknown) => Number(v ?? 0) || 0;

/**
 * Ficha da venda no admin: a ÚNICA (Transações e Visão geral abrem esta). Junta o que os dois detalhes antigos
 * mostravam: valores com a taxa aberta, custo da adquirente e margem, reembolsado e retido; cliente com IP e
 * endereço; venda, origem e campanha; histórico; e os dados completos pelo menu.
 * Nenhuma ação daqui mexe em dinheiro: reembolso e disputa se resolvem na tela própria, para onde a ficha leva.
 */
export function TransactionSheet({ tx, onClose, sellerOf, productOf, onNavigate }: Props) {
  const t = useLastValue(tx);
  const [raw, setRaw] = useState(false);
  useEffect(() => { if (tx) setRaw(false); }, [tx?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tracking = useMemo(() => trackingParams(t?.checkout_session_id), [t?.checkout_session_id]);
  if (!t) return null;

  const situation = txSituation(t);
  const seller = sellerOf(t.user_id);
  const amount = num(t.amount);
  const fee = num(t.fee_amount);
  const acquirer = num(t.acquirer_fee_amount);
  const refunded = num(t.refunded_amount);
  const retained = num(t.retained_amount);
  const paid = situation.tone === "good" || situation.tone === "info" || refunded > 0 || fee > 0;
  const originUrl = /^https?:\/\//i.test(t.checkout_session_id ?? "") ? safeNavigationUrl(t.checkout_session_id) : null;
  const phone = (t.customer_phone ?? "").replace(/\D/g, "");
  const whatsapp = phone.length >= 10 ? `https://wa.me/${phone.startsWith("55") ? phone : `55${phone}`}` : null;
  const place = onNavigate ? disputeTabFor(t) : null;

  const values: InfoItem[] = [
    { label: "Desconto do cupom", value: `− ${money(t.discount_amount)}`, hidden: num(t.discount_amount) <= 0 },
    { label: "Taxa da plataforma", value: `− ${money(fee)}${amount > 0 && fee > 0 ? ` (${percent((fee / amount) * 100, 2)})` : ""}`, hidden: !paid },
    { label: "Parte percentual da taxa", value: money(t.fee_percent_amount), hidden: num(t.fee_percent_amount) <= 0 },
    { label: "Parte fixa da taxa", value: money(t.fee_fixed_amount), hidden: num(t.fee_fixed_amount) <= 0 },
    { label: "Custo da adquirente", value: money(acquirer), hidden: !paid },
    { label: "Margem da taxa", value: money(fee - acquirer), hidden: !paid, tone: fee - acquirer < 0 ? "bad" : undefined },
    { label: "Seller recebe", value: money(t.net_amount), strong: true },
    { label: "Reembolsado", value: `− ${money(refunded)}`, tone: "warn", hidden: refunded <= 0 },
    { label: "Taxa devolvida", value: money(t.fee_refunded_amount), hidden: num(t.fee_refunded_amount) <= 0 },
    { label: t.retention_released ? "Retido, já liberado" : "Retido", value: `${money(retained)}${t.retained_until ? `, ${t.retention_released ? "liberado em" : "libera em"} ${fmtDateTime(t.retained_until)}` : ""}`, tone: t.retention_released ? undefined : "warn", hidden: retained <= 0 },
  ];
  const customer: InfoItem[] = [
    { label: "Nome", value: t.customer_name || "Não informado" },
    { label: "E-mail", value: t.customer_email || "Não informado", copy: t.customer_email },
    { label: "CPF ou CNPJ", value: t.customer_document || "Não informado", copy: t.customer_document },
    { label: "Telefone", value: formatPhone(t.customer_phone || null) || t.customer_phone || "Não informado" },
    { label: "Endereço", value: t.customer_address, hidden: !t.customer_address },
    { label: "IP", value: t.buyer_ip, copy: t.buyer_ip, hidden: !t.buyer_ip },
  ];
  const sale: InfoItem[] = [
    { label: "Código", value: t.id, copy: t.id },
    { label: "Código externo", value: t.external_id, copy: t.external_id, hidden: !t.external_id },
    { label: "Seller", value: seller.name },
    { label: "E-mail do seller", value: seller.email, copy: seller.email, hidden: !seller.email },
    { label: "Conta do seller", value: t.user_id, copy: t.user_id },
    { label: "Produto", value: productOf(t.product_id) },
    { label: "Método", value: methodLabel(t.payment_method) },
    { label: "Origem", value: SOURCE_LABEL[t.source || "checkout"] ?? t.source },
    { label: "Chave de API", value: t.api_key_id, copy: t.api_key_id, hidden: !t.api_key_id },
    { label: "Cupom", value: t.coupon_id ? `${t.coupon_id.slice(0, 8)}, desconto de ${money(t.discount_amount)}` : null, hidden: !t.coupon_id },
    { label: "Pix expira", value: fmtDateTime(t.pix_expires_at), hidden: !t.pix_expires_at },
  ];
  const campaign: InfoItem[] = [
    ...tracking.map(([key, value]) => ({ label: CAMPAIGN_LABEL[key] ?? key, value })),
    { label: originUrl ? "Página de origem" : "Sessão do checkout", value: t.checkout_session_id, copy: t.checkout_session_id, hidden: !t.checkout_session_id },
  ];

  const menu: RowMenuItem[] = [
    { label: "Copiar e-mail do cliente", icon: Mail, disabled: !t.customer_email, onSelect: () => { void copyText(t.customer_email ?? "", "E-mail copiado"); } },
    ...(whatsapp ? [{ label: "Abrir WhatsApp do comprador", icon: MessageCircle, onSelect: () => { window.open(whatsapp, "_blank", "noopener,noreferrer"); } }] : []),
    ...(originUrl ? [{ label: "Abrir página de origem", icon: ExternalLink, onSelect: () => { window.open(originUrl, "_blank", "noopener,noreferrer"); } }] : []),
    { label: raw ? "Esconder dados completos" : "Ver dados completos", icon: Braces, separatorBefore: true, onSelect: () => setRaw((v) => !v) },
  ];

  const goResolve = () => {
    if (!place || !onNavigate) return;
    void navigator.clipboard?.writeText(t.id).then(() => toast.success("Código da venda copiado", { description: "Cole na busca da tela para achar esta venda." }), () => undefined);
    onNavigate(place.tab);
  };

  return (
    <DetailSheet open={!!tx} onClose={onClose} title={`Venda #${t.id.slice(0, 8)}`} subtitle={`${fmtDateTime(t.created_at)}, ${methodLabel(t.payment_method)}`}
      badge={situation} menu={<RowMenu items={menu} label="Mais ações da venda" />}
      footer={<>
        <AdminButton icon={Copy} onClick={() => { void copyText(t.id, "Código copiado"); }}>Copiar código da venda</AdminButton>
        {place && <AdminButton onClick={goResolve}>{place.label}</AdminButton>}
      </>}>
      <div className="au-sheet-hero">
        <div><p>Valor da venda</p><b>{money(amount)}</b></div>
        <p>{t.customer_name || t.customer_email || "Cliente não informado"}</p>
      </div>
      {situation.label === "Em disputa" && <div style={{ marginTop: 16 }}><Notice tone="warn">Esta venda tem uma disputa aberta, ainda sem decisão.</Notice></div>}
      <SheetSection title="Valores"><InfoList items={values} /></SheetSection>
      <SheetSection title="Cliente"><InfoList items={customer} /></SheetSection>
      <SheetSection title="Venda"><InfoList items={sale} /></SheetSection>
      {campaign.some((i) => !i.hidden) && <SheetSection title="Origem e campanha"><InfoList items={campaign} /></SheetSection>}
      <SheetSection title="Histórico"><TransactionTimeline transactionId={t.id} variant="admin" /></SheetSection>
      {raw && <SheetSection title="Dados completos" description="A linha da venda como está no banco."><pre className="au-pre">{JSON.stringify(t, null, 2)}</pre></SheetSection>}
    </DetailSheet>
  );
}
