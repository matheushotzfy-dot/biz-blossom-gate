import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Package, PlayCircle, ShieldOff, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, ViewTabs, count, money, useAdminShell, useLastValue,
  type InfoItem, type RowMenuItem,
} from "@/features/admin-ui";
import { copyText } from "@/components/seller-ui/copy";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { accountStatus } from "@/features/admin-finance/sellersModel";
import { fmtDateTime } from "@/features/admin-finance/format";
import { HistoryLog, kitTone, plural, useSaleRow } from "@/features/admin-products/catalog";
import { ProductSheet } from "@/features/admin-products/ProductSheet";
import { paymentLabel, saleStatus } from "@/features/admin-products/productsModel";
import { TransactionSheet } from "@/features/admin-transactions/TransactionSheet";
import { friendlyError } from "@/lib/friendlyError";
import {
  HOLD_PRESETS, RELEASE_PRESETS, dayLabel, discountLabel, expiryLabel, historyLabel, parseCouponDetail, stateInfo, usesLabel, zeroesPrice,
  type CouponDetail, type CouponItem,
} from "./couponsModel";

type View = "summary" | "sales" | "history";

/** Ficha do cupom: regras, uso, vendas e histórico; pausar ou liberar no rodapé. */
export function CouponSheet({ id, seed, onClose }: { id: string | null; seed: CouponItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const shell = useAdminShell();
  const openId = useLastValue(id);
  const base = useLastValue(seed);
  const [view, setView] = useState<View>("summary");
  const [holding, setHolding] = useState<boolean | null>(null);
  const shownHold = useLastValue(holding);
  const [sellerOf, setSellerOf] = useState<string | null>(null);
  const [productOf, setProductOf] = useState<string | null>(null);
  const [saleId, setSaleId] = useState<string | null>(null);
  const sale = useSaleRow(saleId);

  useEffect(() => { if (id) { setView("summary"); setHolding(null); } }, [id]);
  useEffect(() => {
    if (saleId && sale.isError) { toast.error("Não foi possível abrir a venda.", { description: friendlyError(sale.error, "Tente de novo em instantes.") }); setSaleId(null); }
    if (saleId && sale.isSuccess && !sale.data) { toast.error("Essa venda não foi encontrada."); setSaleId(null); }
  }, [saleId, sale.isError, sale.isSuccess, sale.data, sale.error]);

  const q = useQuery({
    queryKey: ["admin-coupon-detail", openId],
    enabled: !!openId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_coupon_detail" as never, { _id: openId } as never);
      if (error) throw error;
      return parseCouponDetail(data);
    },
  });
  if (!openId) return null;
  const d = q.data && q.data.coupon.id === openId ? q.data : null;
  const seedRow = base && base.id === openId ? base : null;
  const head = d?.coupon ?? seedRow;
  const st = head ? stateInfo(head.state) : null;
  const sellerName = d?.seller.name ?? seedRow?.seller_name ?? "Seller";
  const held = !!d?.coupon.hold_at;
  const label = shownHold ? "Pausar cupom" : "Liberar cupom";
  const effect = shownHold
    ? "O checkout recusa o código na hora. Quem já gerou um Pix com ele continua com o desconto. O seller recebe o motivo e não consegue ativar de novo nem apagar o cupom até você liberar."
    : "O cupom continua pausado: o seller decide quando ativar de novo. Ele recebe um aviso de que foi liberado.";

  const menu: RowMenuItem[] = !d ? [] : [
    ...(d.seller.user_id ? [{ label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => setSellerOf(d.seller.user_id) }] : []),
    ...(d.product ? [{ label: "Abrir o produto", icon: Package, onSelect: () => setProductOf(d.product?.id ?? null) }] : []),
    { label: "Copiar o código", icon: Copy, onSelect: () => { void copyText(d.coupon.code, "Código copiado"); } },
  ];

  return (
    <>
      <DetailSheet open={!!id} onClose={onClose} wide title={head?.code ?? "Cupom"}
        subtitle={`${sellerName}${head?.created_at ? `, criado em ${fmtDateTime(head.created_at)}` : ""}`}
        badge={st ? { tone: kitTone(st.tone), label: st.label } : null}
        menu={menu.length ? <RowMenu items={menu} label="Mais ações do cupom" /> : null}
        footer={d ? (held
          ? <AdminButton variant="primary" onClick={() => setHolding(false)}>Liberar cupom</AdminButton>
          : <AdminButton variant="danger" icon={ShieldOff} onClick={() => setHolding(true)}>Pausar cupom</AdminButton>) : undefined}>
        {q.isError && !d ? (
          <div className="cat-gap"><ErrorState title="Não foi possível abrir este cupom." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cat-gap"><SkeletonRows rows={6} label="Carregando a ficha do cupom" /></div>
        ) : (
          <>
            <Notices d={d} />
            <div className="au-sheet-hero" style={{ marginTop: 16 }}>
              <div><p>Desconto</p><b>{discountLabel(d.coupon)}</b></div>
              <p>{usesLabel(d.coupon)}</p>
            </div>
            <div className="cat-tabs">
              <ViewTabs<View> label="Assuntos da ficha" value={view} onChange={setView} panelId="coupon-panel" tabs={[
                { value: "summary", label: "Regras e uso" }, { value: "sales", label: "Vendas", count: d.sales.length }, { value: "history", label: "Histórico" },
              ]} />
            </div>
            <div id="coupon-panel" role="tabpanel" className="cat-panel" aria-label={{ summary: "Regras e uso", sales: "Vendas", history: "Histórico" }[view]}>
              {view === "summary" && <Summary d={d} onSeller={() => setSellerOf(d.seller.user_id)} onProduct={() => setProductOf(d.product?.id ?? null)} />}
              {view === "sales" && <Sales d={d} onSale={setSaleId} />}
              {view === "history" && (
                <SheetSection title="Histórico da equipe" description="As 20 ações mais recentes.">
                  <HistoryLog items={d.history.map((h) => ({ id: h.id, title: historyLabel(h.action), created_at: h.created_at, admin_name: h.admin_name, reason: h.reason }))} />
                </SheetSection>
              )}
            </div>
          </>
        )}
      </DetailSheet>

      <ReasonDialog open={holding !== null && !!d} onClose={() => setHolding(null)}
        icon={shownHold ? <ShieldOff className="h-5 w-5" /> : <PlayCircle className="h-5 w-5" />}
        title={`${label}?`} subtitle={d ? `${d.coupon.code}, ${sellerName}` : undefined}
        confirmLabel={label} danger={!!shownHold} reason="required" presets={shownHold ? HOLD_PRESETS : RELEASE_PRESETS}
        confirmText={d ? `${label}: ${d.coupon.code}, de ${sellerName}. ${effect}` : ""}
        onSubmit={async (reason) => {
          if (!d || shownHold === null) return;
          const { error } = await supabase.rpc("admin_set_coupon_hold" as never, { _id: d.coupon.id, _hold: shownHold, _reason: reason } as never);
          if (error) throw error;
          toast.success(shownHold ? "Cupom pausado. O checkout já recusa o código." : "Cupom liberado. O seller decide quando ativar.");
          void qc.invalidateQueries({ queryKey: ["admin-coupons"] });
          void qc.invalidateQueries({ queryKey: ["admin-coupon-detail", d.coupon.id] });
        }}>
        <p className="cat-effect">{effect}{shownHold ? " O seller vê o motivo que você escrever." : ""}</p>
      </ReasonDialog>

      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
      <ProductSheet id={productOf} onClose={() => setProductOf(null)} />
      <TransactionSheet tx={saleId && sale.data ? sale.data : null} onClose={() => setSaleId(null)}
        sellerOf={() => ({ name: sellerName, email: d?.seller.email })} productOf={() => d?.product?.name ?? "Produto"} onNavigate={shell.navigate} />
    </>
  );
}

/** Cupom que zera o preço: a venda sai por R$ 0,01. Com `zeroed_products` (rodada 5) diz em quantos produtos no ar. */
export function zeroText(d: Pick<CouponDetail, "coupon" | "product">): string {
  const n = d.coupon.zeroed_products;
  if (d.product) return `Com este cupom a venda de ${d.product.name} sai por R$ 0,01.`;
  if (n === undefined) return "Com este cupom a venda sai por R$ 0,01 em qualquer produto do seller que custe até o desconto.";
  if (n === 0) return "Com este cupom a venda sai por R$ 0,01 nos produtos que custam até o desconto; hoje nenhum produto no ar do seller.";
  return `Com este cupom a venda sai por R$ 0,01 em ${n === 1 ? "1 produto no ar" : `${n.toLocaleString("pt-BR")} produtos no ar`} do seller.`;
}

function Notices({ d }: { d: CouponDetail }) {
  const c = d.coupon;
  const list: JSX.Element[] = [];
  if (c.hold_at) list.push(<Notice key="held" tone="bad">Pausado pela equipe em {fmtDateTime(c.hold_at)}{c.hold_reason ? `. Motivo: ${c.hold_reason}` : ""}. O seller não consegue ativar nem apagar até você liberar.</Notice>);
  else if (zeroesPrice(c, d.product?.price)) {
    list.push(<Notice key="zero" tone="warn">{zeroText(d)} Confira se isso foi combinado com o seller.</Notice>);
  }
  if (list.length === 0) return null;
  return <div className="cat-stack cat-gap">{list}</div>;
}

function Summary({ d, onSeller, onProduct }: { d: CouponDetail; onSeller: () => void; onProduct: () => void }) {
  const { coupon: c, seller: s, stats: x, product: p } = d;
  const acc = s.account_status ? accountStatus(s.account_status) : null;
  const rules: InfoItem[] = [
    { label: "Vale para", value: p ? `${p.name}${p.deleted ? " (apagado)" : ""}, ${money(p.price)}` : "Todos os produtos do seller" },
    { label: "Ofertas adicionais", value: c.apply_to_bumps ? "O desconto vale também nelas" : "Só no produto principal" },
    { label: "Validade", value: expiryLabel(c) ?? "Sem validade" },
    { label: "Limite de usos", value: c.max_uses == null ? "Sem limite" : count(c.max_uses) },
  ];
  const use: InfoItem[] = [
    { label: "Vendas pagas", value: `${plural(x.sales, "venda", "vendas")}, ${plural(x.buyers, "comprador", "compradores")}`, strong: true },
    { label: "Desconto dado", value: money(x.discount) },
    { label: "Vendido com o cupom", value: money(x.gross) },
    { label: "Usos reservados", value: usesLabel(c) },
    { label: "Aguardando pagamento", value: count(x.open_reservations), hidden: x.open_reservations === 0 },
    { label: "Reservas que voltaram", value: count(x.lost), hidden: x.lost === 0 },
    { label: "Reembolsos", value: count(x.refunds), tone: "warn", hidden: x.refunds === 0 },
    { label: "Chargebacks", value: count(x.chargebacks), tone: "bad", hidden: x.chargebacks === 0 },
    { label: "Vendas simuladas", value: `${count(x.simulated)}, fora das contas`, hidden: x.simulated === 0 },
  ];
  const owner: InfoItem[] = [
    { label: "Seller", value: s.name },
    { label: "E-mail", value: s.email, copy: s.email, hidden: !s.email },
    { label: "Situação da conta", value: acc?.label, tone: acc?.tone === "bad" ? "bad" : acc?.tone === "warn" ? "warn" : undefined, hidden: !acc },
  ];
  return (
    <>
      <SheetSection title="Regras"><InfoList items={rules} /></SheetSection>
      <SheetSection title="Uso" description="O uso é reservado quando o comprador gera a cobrança e volta para o cupom se o pagamento não acontece. Vendas pagas contam também as em disputa e as com reembolso parcial; reembolsos contam qualquer devolução. Venda simulada não conta."><InfoList items={use} /></SheetSection>
      <SheetSection title="Seller">
        <InfoList items={owner} />
        <div className="cat-shortcuts">
          {s.user_id && <AdminButton size="sm" icon={UserRound} onClick={onSeller}>Abrir a ficha do seller</AdminButton>}
          {p && <AdminButton size="sm" icon={Package} onClick={onProduct}>Abrir o produto</AdminButton>}
        </div>
      </SheetSection>
    </>
  );
}

function Sales({ d, onSale }: { d: CouponDetail; onSale: (id: string) => void }) {
  if (d.sales.length === 0) return <SheetSection title="Tentativas com o cupom"><p className="cat-none">Ninguém usou este cupom ainda.</p></SheetSection>;
  return (
    <SheetSection title="Tentativas com o cupom" description={`${d.sales.length >= 50 ? "As 50 mais recentes, " : ""}inclui Pix gerado e não pago. Clique para abrir a venda.`}>
      <ul className="cat-list">
        {d.sales.map((t) => {
          const ss = saleStatus(t.status);
          const who = t.buyer_name ?? t.buyer_email ?? "Comprador sem identificação";
          return (
            <li key={t.id}>
              <button type="button" className="cat-list-btn" aria-label={`Abrir a venda de ${who}`} onClick={() => onSale(t.id)}>
                <span className="cat-list-main"><b>{who}</b><span>{[t.buyer_name ? t.buyer_email : null, paymentLabel(t.payment_method), dayLabel(t.created_at)].filter(Boolean).join(", ")}</span></span>
                <span className="cat-list-side">
                  {t.simulated && <StatusBadge tone="info">Simulada</StatusBadge>}
                  <StatusBadge tone={kitTone(ss.tone)}>{ss.label}</StatusBadge>
                  <span>{money(t.amount)}</span>
                  {t.discount_amount > 0 && <span style={{ color: "var(--au-soft)" }}>{`−${money(t.discount_amount)}`}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </SheetSection>
  );
}
