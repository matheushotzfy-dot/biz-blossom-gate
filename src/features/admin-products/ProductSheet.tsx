import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, ExternalLink, Package, RotateCcw, ShieldAlert, Trash2, Ban, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, ViewTabs, count, money, percent, useAdminShell, useLastValue,
  type InfoItem, type RowMenuItem,
} from "@/features/admin-ui";
import { copyText } from "@/components/seller-ui/copy";
import { useConfirm } from "@/components/seller-ui/confirm";
import { getCheckoutLink } from "@/components/products/productPresentation";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { accountStatus } from "@/features/admin-finance/sellersModel";
import { fmtDateTime } from "@/features/admin-finance/format";
import { typeLabel } from "@/features/admin-disputes/disputesModel";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { friendlyError } from "@/lib/friendlyError";
import { openExternal, safeNavigationUrl } from "@/lib/safeUrl";
import { HistoryLog, kitTone, plural, useSaleRow, CoverThumb } from "./catalog";
import {
  CLASS_INFO, CLASS_NOTE, actionEffect, actionIsDanger, actionLabel, actionNeedsReason, actionPlan, actionSuccess, approvalOf, approvalText, deliveryLabel,
  historyLabel, isDeleted, offerHiddenReason, parseProductDetail, paymentLabel, productApproval, saleStatus, statusInfo, takenDownByTeam, REASON_PRESETS,
  type Approval, type Classification, type MethodSet, type PostOffer, type ProductAction, type ProductDetail, type ProductItem,
} from "./productsModel";

export type ProductView = "summary" | "sales" | "checkout" | "history";

/** Números de um período, para quem abre a ficha a partir do ranking. */
export interface PeriodFigures { title: string; items: InfoItem[] }

export interface ProductSheetProps {
  /** Produto aberto; `null` fecha a ficha. */
  id: string | null;
  /** A linha clicada (aparece na hora enquanto a ficha carrega). */
  seed?: Pick<ProductItem, "name" | "seller_name" | "status" | "deleted_at" | "created_at"> | null;
  onClose: () => void;
  /** Assunto em que a ficha abre. */
  initialView?: ProductView;
  period?: PeriodFigures | null;
  /** Depois de uma ação que deu certo (a fila de análise usa para abrir o próximo). */
  onDecided?: (action: ProductAction, id: string) => void;
}

const ICON = { approve: CheckCircle2, review: ShieldAlert, deactivate: Ban, delete: Trash2, restore: RotateCcw } as const;
const DISPUTE_STATE: Record<string, { label: string; tone: "warn" | "info" | "good" | "bad" | "neutral" }> = {
  open: { label: "Em aberto", tone: "warn" }, in_review: { label: "Em análise", tone: "info" },
  resolved_seller: { label: "A favor do seller", tone: "good" }, resolved_buyer: { label: "Contra o seller", tone: "bad" },
};

async function runAction(id: string, action: ProductAction, reason: string): Promise<unknown> {
  const { data, error } = action === "delete"
    ? await supabase.rpc("admin_delete_product" as never, { _id: id, _reason: reason } as never)
    : action === "restore"
      ? await supabase.rpc("admin_restore_product" as never, { _id: id, _reason: reason } as never)
      : await supabase.rpc("admin_set_product_status" as never, { _id: id, _status: action === "approve" ? "active" : action === "review" ? "pending_review" : "inactive", _reason: action === "approve" ? null : reason } as never);
  if (error) throw error;
  return data;
}

/**
 * Ficha do produto (o "raio-X"): a MESMA em Produtos e no Ranking de produtos. Quatro assuntos (Resumo, Vendas,
 * Checkout, Histórico), uma ação principal no rodapé conforme a situação e o resto no menu. Toda mudança de
 * situação pede motivo (quando muda a vida do seller) e a senha de novo; o servidor confere tudo outra vez.
 */
export function ProductSheet({ id, seed, onClose, initialView = "summary", period, onDecided }: ProductSheetProps) {
  const qc = useQueryClient();
  const shell = useAdminShell();
  const openId = useLastValue(id);
  const [view, setView] = useState<ProductView>(initialView);
  const [action, setAction] = useState<ProductAction | null>(null);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const [saleId, setSaleId] = useState<string | null>(null);
  const sale = useSaleRow(saleId);
  const { ask, dialog: confirmDialog } = useConfirm();
  // a ação some do estado ao fechar; o texto do popup fica enquanto ele anima para fora
  const shown = useLastValue(action);

  useEffect(() => { if (id) { setView(initialView); setAction(null); } }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (saleId && sale.isError) { toast.error("Não foi possível abrir a venda.", { description: friendlyError(sale.error, "Tente de novo em instantes.") }); setSaleId(null); }
    if (saleId && sale.isSuccess && !sale.data) { toast.error("Essa venda não foi encontrada."); setSaleId(null); }
  }, [saleId, sale.isError, sale.isSuccess, sale.data, sale.error]);

  const q = useQuery({
    queryKey: ["admin-product-detail", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_product_detail" as never, { _id: openId } as never);
      if (error) throw error;
      return parseProductDetail(data);
    },
  });
  const d = q.data && q.data.product.id === openId ? q.data : null;
  const p = d?.product;
  const approval: Approval = p ? approvalOf(p, d?.history ?? []) : { kind: "unknown" };
  const plan = p ? actionPlan(p, approval) : { primary: null, footer: [], menu: [] };

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-products"] });
    void qc.invalidateQueries({ queryKey: ["admin-product-detail", openId] });
    void qc.invalidateQueries({ queryKey: ["admin-top-products"] });
    void qc.invalidateQueries({ queryKey: ["admin-queues"] });
  };

  const classify = useMutation({
    mutationFn: async (next: Classification) => {
      const { error } = await supabase.rpc("admin_set_product_classification" as never, { _id: openId, _class: next, _note: null } as never);
      if (error) throw error;
      return next;
    },
    onSuccess: (next) => { toast.success(`Classificado como ${CLASS_INFO[next].label}.`); invalidate(); },
    onError: (e) => toast.error(friendlyError(e, "Não foi possível mudar a classificação. Nada mudou.")),
  });
  const pickClass = async (next: Classification) => {
    if (!p || next === p.classification || classify.isPending) return;
    if (next === "black") {
      const ok = await ask({ title: "Marcar como Black?", description: `${CLASS_INFO.black.hint} A marca é interna: o seller não vê e o checkout não muda. Fica no histórico do produto.`, confirmLabel: "Marcar como Black", tone: "warning" });
      if (!ok) return;
    }
    classify.mutate(next);
  };

  if (!openId) return null;
  const head = p ?? seed ?? null;
  const st = head ? statusInfo(head) : null;
  const sellerName = d?.seller.name ?? seed?.seller_name ?? "Seller";
  const checkoutLink = p?.checkout_url && !isDeleted(p) && p.status === "active" ? getCheckoutLink(p.checkout_url) : "";

  const actionItem = (a: ProductAction, separatorBefore = false): RowMenuItem => ({ label: p ? actionLabel(a, p, approval) : "", icon: ICON[a], danger: actionIsDanger(a), separatorBefore, onSelect: () => setAction(a) });
  const menu: RowMenuItem[] = !p ? [] : [
    ...(d?.seller.user_id ? [{ label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => setSellerOf(d.seller.user_id) }] : []),
    ...(checkoutLink ? [{ label: "Abrir o checkout", icon: ExternalLink, onSelect: () => { openExternal(checkoutLink); } }] : []),
    { label: "Copiar código do produto", icon: Copy, onSelect: () => { void copyText(p.id, "Código copiado"); } },
    ...plan.menu.map((a, i) => actionItem(a, i === 0)),
  ];

  const footer = p && (plan.footer.length > 0 || plan.primary) ? <>
    {plan.footer.map((a) => <AdminButton key={a} variant={actionIsDanger(a) ? "danger" : "secondary"} onClick={() => setAction(a)}>{actionLabel(a, p, approval)}</AdminButton>)}
    {plan.primary && <AdminButton variant="primary" onClick={() => setAction(plan.primary)}>{actionLabel(plan.primary, p, approval)}</AdminButton>}
  </> : undefined;

  const label = shown && p ? actionLabel(shown, p, approval) : "";
  const presets = shown && shown !== "approve" ? REASON_PRESETS[shown] : [];

  return (
    <>
      <DetailSheet open={!!id} onClose={onClose} wide title={head?.name ?? "Produto"}
        subtitle={`${sellerName}${head?.created_at ? `, criado em ${fmtDateTime(head.created_at)}` : ""}`}
        badge={st ? { tone: kitTone(st.tone), label: st.label } : null}
        menu={menu.length ? <RowMenu items={menu} label="Mais ações do produto" /> : null} footer={footer}>
        {q.isError && !d ? (
          <div className="cat-gap"><ErrorState title="Não foi possível abrir este produto." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cat-gap"><SkeletonRows rows={6} label="Carregando a ficha do produto" /></div>
        ) : (
          <>
            <TopNotices d={d} approval={approval} />
            <div className="cat-tabs">
              <ViewTabs<ProductView> label="Assuntos da ficha" value={view} onChange={setView} panelId="prod-panel" tabs={[
                { value: "summary", label: "Resumo" }, { value: "sales", label: "Vendas", count: d.disputes.open || undefined },
                { value: "checkout", label: "Checkout" }, { value: "history", label: "Histórico" },
              ]} />
            </div>
            <div id="prod-panel" role="tabpanel" className="cat-panel" aria-label={{ summary: "Resumo", sales: "Vendas", checkout: "Checkout", history: "Histórico" }[view]}>
              {view === "summary" && <SummaryPanel d={d} approval={approval} busyClass={classify.isPending} onClass={(c) => void pickClass(c)} onSeller={() => setSellerOf(d.seller.user_id)} />}
              {view === "sales" && <SalesPanel d={d} period={period ?? null} onSale={setSaleId} />}
              {view === "checkout" && <CheckoutPanel d={d} />}
              {view === "history" && <HistoryPanel d={d} />}
            </div>
          </>
        )}
      </DetailSheet>

      <ReasonDialog open={!!action && !!p} onClose={() => setAction(null)}
        icon={shown ? (() => { const I = ICON[shown]; return <I className="h-5 w-5" />; })() : null}
        title={`${label}?`} subtitle={p ? `${p.name}, ${sellerName}` : undefined}
        confirmLabel={label} danger={!!shown && actionIsDanger(shown)}
        reason={shown && actionNeedsReason(shown) ? "required" : "none"} presets={presets}
        confirmText={shown && p ? `${label}: ${p.name}, de ${sellerName}. ${actionEffect(shown, p, approval)}` : ""}
        onSubmit={async (reason) => {
          if (!shown || !p) return;
          const result = await runAction(p.id, shown, reason);
          toast.success(actionSuccess(shown, p, approval, result));
          invalidate();
          onDecided?.(shown, p.id);
        }}>
        {shown && p && <p className="cat-effect">{actionEffect(shown, p, approval)}{actionNeedsReason(shown) && shown !== "restore" ? " O seller vê o motivo que você escrever." : ""}</p>}
      </ReasonDialog>
      {confirmDialog}

      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
      <TransactionSheet tx={saleId && sale.data ? sale.data : null} onClose={() => setSaleId(null)}
        sellerOf={() => ({ name: sellerName, email: d?.seller.email })} productOf={() => p?.name ?? "Produto"} onNavigate={shell.navigate} />
    </>
  );
}

function TopNotices({ d, approval }: { d: ProductDetail; approval: Approval }) {
  const p = d.product;
  const notices: JSX.Element[] = [];
  if (isDeleted(p)) notices.push(<Notice key="del" tone="bad">Apagado em {fmtDateTime(p.deleted_at)}{p.rejection_reason ? `. Motivo: ${p.rejection_reason}` : ", pelo seller."}</Notice>);
  else if (p.status === "pending_review") notices.push(<Notice key="rev" tone="warn">Esperando a sua análise. Enquanto isso o checkout não vende este produto.</Notice>);
  else if (takenDownByTeam(p)) notices.push(<Notice key="off" tone="bad">Desativado pela equipe: {p.rejection_reason}. O seller só volta pedindo revisão.</Notice>);
  if (!isDeleted(p) && p.status === "inactive" && approval.kind === "never") notices.push(<Notice key="never" tone="info">Nunca foi ao ar: o seller não consegue reativar sozinho, só pela revisão.</Notice>);
  if (p.status === "pending_review" && p.rejection_reason && !isDeleted(p)) notices.push(<Notice key="why" tone="info">Último motivo registrado: {p.rejection_reason}</Notice>);
  if (notices.length === 0) return null;
  return <div className="cat-stack cat-gap">{notices}</div>;
}

function ClassChoice({ value, busy, onPick }: { value: Classification; busy: boolean; onPick: (c: Classification) => void }) {
  return (
    <div role="radiogroup" aria-label="Classificação do produto" className="cat-class">
      {(Object.keys(CLASS_INFO) as Classification[]).map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} disabled={busy} className="cat-class-opt" onClick={() => onPick(c)}>
          <b>{CLASS_INFO[c].label}</b><span>{CLASS_INFO[c].hint}</span>
        </button>
      ))}
    </div>
  );
}

function SummaryPanel({ d, approval, busyClass, onClass, onSeller }: { d: ProductDetail; approval: Approval; busyClass: boolean; onClass: (c: Classification) => void; onSeller: () => void }) {
  const { product: p, seller: s } = d;
  const acc = s.account_status ? accountStatus(s.account_status) : null;
  const info: InfoItem[] = [
    { label: "Preço", value: money(p.price), strong: true },
    { label: "Entrega", value: deliveryLabel(p.delivery_type) },
    { label: "Aprovação", value: approvalText(approval), hidden: !approvalText(approval) },
    { label: "Criado em", value: fmtDateTime(p.created_at) },
    { label: "Atualizado em", value: fmtDateTime(p.updated_at), hidden: !p.updated_at },
  ];
  const seller: InfoItem[] = [
    { label: "Nome", value: s.name },
    { label: "E-mail", value: s.email, copy: s.email, hidden: !s.email },
    { label: "Telefone", value: s.phone, hidden: !s.phone },
    { label: "Documento", value: s.document_masked, hidden: !s.document_masked },
    { label: "Situação da conta", value: acc?.label, tone: acc?.tone === "bad" ? "bad" : acc?.tone === "warn" ? "warn" : undefined, hidden: !acc },
    { label: "Produtos na conta", value: count(s.products_total) },
  ];
  return (
    <>
      <SheetSection title="Produto"><InfoList items={info} /></SheetSection>
      <SheetSection title="Descrição que o comprador lê">
        <div className="cat-cover">
          <CoverThumb url={p.image_url} name={p.name} size={88} />
          {p.description.trim() ? <p className="cat-text cat-desc">{p.description}</p> : <p className="cat-none">O seller não escreveu descrição.</p>}
        </div>
      </SheetSection>
      <SheetSection title="Classificação" description={CLASS_NOTE}>
        <ClassChoice value={p.classification} busy={busyClass} onPick={onClass} />
      </SheetSection>
      <SheetSection title="Seller">
        <InfoList items={seller} />
        {s.user_id && <div className="cat-shortcuts"><AdminButton size="sm" icon={UserRound} onClick={onSeller}>Abrir a ficha do seller</AdminButton></div>}
      </SheetSection>
    </>
  );
}

function SalesPanel({ d, period, onSale }: { d: ProductDetail; period: PeriodFigures | null; onSale: (id: string) => void }) {
  const x = d.stats;
  const rate = productApproval(x);
  const totals: InfoItem[] = [
    { label: "Vendas pagas", value: x.attempts === 0 ? "Nenhuma tentativa ainda" : `${count(x.sales)} de ${plural(x.attempts, "tentativa", "tentativas")}`, strong: true },
    // aprovação = já pagas (inclusive as reembolsadas inteiras e as com chargeback) ÷ tentativas
    { label: "Aprovação", value: rate === null ? "" : `${percent(rate)}, ${count(x.ever_paid ?? 0)} já ${x.ever_paid === 1 ? "paga" : "pagas"}`, hidden: rate === null },
    { label: "Faturado", value: money(x.gross) },
    { label: "Líquido do seller", value: money(x.net) },
    { label: "Taxas pagas", value: money(x.fees) },
    { label: "Reembolsado", value: `${money(x.refunded)} em ${plural(x.refunds, "venda", "vendas")}`, tone: "warn", hidden: x.refunds === 0 },
    { label: "Chargebacks", value: `${count(x.chargebacks)}, ${money(x.chargeback_amount)}`, tone: "bad", hidden: x.chargebacks === 0 },
    { label: "Aguardando pagamento", value: count(x.pending), hidden: x.pending === 0 },
    { label: "Recusadas ou expiradas", value: count(x.failed), hidden: x.failed === 0 },
  ];
  return (
    <>
      {period && <SheetSection title={period.title}><InfoList items={period.items} /></SheetSection>}
      <SheetSection title="Desde a criação" description="Vendas reais, sem simulações. Vendas pagas contam também as em disputa e as com reembolso parcial. Aprovação conta as tentativas que chegaram a ser pagas, mesmo que depois reembolsadas ou contestadas."><InfoList items={totals} /></SheetSection>
      {d.methods.length > 0 && (
        <SheetSection title="Como pagam">
          <InfoList items={d.methods.map((m) => ({ label: paymentLabel(m.method), value: `${plural(m.count, "venda", "vendas")}, ${money(m.gross)}` }))} />
        </SheetSection>
      )}
      <SheetSection title="Últimas tentativas de compra" description={d.recent_sales.length > 0 ? "Inclui Pix gerado e não pago. Clique para abrir a venda." : undefined}>
        {d.recent_sales.length === 0 ? <p className="cat-none">Este produto ainda não teve nenhuma tentativa de compra.</p> : (
          <ul className="cat-list">
            {d.recent_sales.map((t) => {
              const ss = saleStatus(t.status);
              return (
                <li key={t.id}>
                  <button type="button" className="cat-list-btn" aria-label={`Abrir a venda de ${t.buyer || "comprador sem nome"}`} onClick={() => onSale(t.id)}>
                    <span className="cat-list-main"><b>{t.buyer || "Comprador sem nome"}</b><span>{paymentLabel(t.payment_method)}, {fmtDateTime(t.created_at)}</span></span>
                    <span className="cat-list-side"><span className="au-badge" data-tone={kitTone(ss.tone)}>{ss.label}</span><span>{money(t.amount)}</span></span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SheetSection>
      {d.disputes.total > 0 && (
        <SheetSection title="Disputas" description={`${plural(d.disputes.total, "disputa", "disputas")}, ${money(d.disputes.amount)} contestados${d.disputes.open > 0 ? `, ${count(d.disputes.open)} em aberto` : ""}.`}>
          <ul className="cat-list">
            {d.disputes.items.map((x2) => {
              const ds = DISPUTE_STATE[x2.status] ?? { label: "Encerrada", tone: "neutral" as const };
              return (
                <li key={x2.id}>
                  <span className="cat-list-main"><b>{typeLabel(x2.type)}</b><span>{fmtDateTime(x2.created_at)}</span></span>
                  <span className="cat-list-side"><span className="au-badge" data-tone={ds.tone}>{ds.label}</span><span>{money(x2.amount)}</span></span>
                </li>
              );
            })}
          </ul>
        </SheetSection>
      )}
    </>
  );
}

const onOff = (v: boolean) => (v ? "Ligado" : "Desligado");

/**
 * Upsell/downsell como o servidor descreve (rodada 5): nulo = não configurado; `shown` diz se o comprador vê.
 * Sem a chave (servidor antigo) cai na leitura de antes, só pelo interruptor.
 */
function offerValue(kind: "upsell" | "downsell", enabled: boolean, offer: PostOffer | null | undefined, upsell: PostOffer | null | undefined, live: boolean) {
  if (offer === undefined) return enabled ? "Ligado" : "Desligado";
  if (offer === null) return "Não configurado";
  const safe = offer.url ? safeNavigationUrl(offer.url) : null;
  const terms = [
    offer.name,
    offer.price != null ? money(offer.price) : null,
    offer.discount != null ? `${percent(offer.discount, 0)} de desconto` : null,
    // `delay` do downsell não aparece: nenhuma tela grava nem usa esse tempo, e a unidade não está definida
  ].filter(Boolean).join(", ");
  const state = !offer.enabled ? "Desligado" : offer.shown ? "Ligado: o comprador vê depois do pagamento aprovado" : `Ligado, mas o comprador não vê: ${offerHiddenReason(kind, offer, upsell, live)}`;
  return (
    <span>
      {state}
      {terms && <><br />{terms}</>}
      {safe && <><br /><a className="au-link" href={safe} target="_blank" rel="noopener noreferrer">{safe}</a></>}
    </span>
  );
}

/** Forma de pagamento: o que o comprador vê é produto E conta; sem os dados da conta (servidor antigo), só o produto. */
function methodValue(key: keyof MethodSet, product: boolean, account: MethodSet | undefined, buyer: MethodSet | undefined): string {
  if (!account || !buyer) return onOff(product);
  if (buyer[key]) return "Ligado";
  if (!product && !account[key]) return "Desligado no produto e bloqueado na conta";
  if (!product) return "Desligado no produto";
  return "Ligado no produto, bloqueado na conta do seller";
}

/** Só vendas aprovadas contam (igual à aba Afiliados); as estornadas aparecem à parte, com a comissão devolvida. */
function affiliateValue(a: ProductDetail["affiliate"]): string {
  const paid = a.sales === 0 ? "Nenhuma" : `${count(a.sales)}, ${money(a.commission)} de comissão`;
  if (a.refunded_sales === 0) return paid;
  return `${paid}; ${plural(a.refunded_sales, "estornada", "estornadas")}, ${money(a.reversed_commission)} de comissão devolvida`;
}

function CheckoutPanel({ d }: { d: ProductDetail }) {
  const p = d.product;
  const am = p.account_methods, bm = p.buyer_methods;
  const methods: InfoItem[] = [
    { label: "Pix", value: methodValue("pix", p.pix, am, bm) }, { label: "Cartão", value: methodValue("card", p.card, am, bm) }, { label: "Boleto", value: methodValue("boleto", p.boleto, am, bm) },
  ];
  const live = p.status === "active" && !isDeleted(p);
  const page: InfoItem[] = [
    { label: "Cronômetro", value: p.timer !== null ? `${count(p.timer)} min` : "Desligado" },
    { label: "Garantia", value: onOff(p.guarantee) },
    { label: "Pede endereço", value: p.address_required ? "Sim" : "Não" },
  ];
  const offers: InfoItem[] = [
    { label: "Order bumps", value: d.bumps.length === 0 ? "Nenhum" : <span>{d.bumps.map((b) => <span key={b.id} style={{ display: "block" }}>{b.name}, {money(b.price)}{b.is_active ? "" : " (desligado)"}</span>)}</span> },
    { label: "Upsell", value: offerValue("upsell", p.upsell_enabled, p.upsell, p.upsell, live) },
    { label: "Downsell", value: offerValue("downsell", p.downsell_enabled, p.downsell, p.upsell, live) },
  ];
  const partners: InfoItem[] = [
    { label: "Programa de afiliados", value: p.affiliate_enabled ? `Aberto, ${percent(p.affiliate_commission, 0)} de comissão` : "Fechado" },
    { label: "Vendas por afiliados", value: affiliateValue(d.affiliate) },
    { label: "Coprodução", value: onOff(p.co_production_enabled) },
    { label: "Área de membros", value: d.courses.length === 0 ? "Sem curso ligado" : <span>{d.courses.map((c) => <span key={c.id} style={{ display: "block" }}>{c.title}{c.is_published ? "" : " (rascunho)"}</span>)}</span> },
  ];
  return (
    <>
      <SheetSection title="Formas de pagamento" description={am && bm ? "O que o comprador vê: ligado no produto e liberado na conta do seller." : "Como estão no produto. Um bloqueio na conta do seller não aparece aqui: confira na ficha dele."}><InfoList items={methods} /></SheetSection>
      <SheetSection title="Página de pagamento"><InfoList items={page} /></SheetSection>
      <SheetSection title="Ofertas"><InfoList items={offers} /></SheetSection>
      <SheetSection title="Parceiros e conteúdo"><InfoList items={partners} /></SheetSection>
    </>
  );
}

function HistoryPanel({ d }: { d: ProductDetail }) {
  const p = d.product;
  return (
    <>
      <SheetSection title="Histórico da equipe" description="As 20 ações mais recentes.">
        <HistoryLog items={d.history.map((h) => ({ id: h.id, title: historyLabel(h), created_at: h.created_at, admin_name: h.admin_name, reason: h.reason }))} />
      </SheetSection>
      <SheetSection title="Código"><InfoList items={[{ label: "Código do produto", value: p.id, copy: p.id }]} /></SheetSection>
    </>
  );
}
