import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Mail, PauseCircle, PlayCircle, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, count, money, useLastValue,
  type InfoItem, type RowMenuItem,
} from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { HistoryLog, SheetList, SheetRow } from "@/features/admin-crescimento/parts";
import { dayOf, kitTone, niceError, plural } from "@/features/admin-crescimento/shared";
import {
  HOLD_PRESETS, affiliateState, conversionLabel, historyLabel, holdCopy, linkIneffective, linkState, parseAffiliateDetail, pctLabel, saleStatus,
  type AffiliateDetail, type AffiliateItem, type LinkRow,
} from "./affiliatesModel";

/** `link` nulo = todos os links do afiliado. */
interface HoldTarget { link: { id: string; label: string } | null; hold: boolean }

/** Ficha do afiliado: resultado, links (com a pausa de cada um), vendas e histórico. A ação principal é pausar ou liberar. */
export function AffiliateSheet({ affiliate, onClose }: { affiliate: AffiliateItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const seed = useLastValue(affiliate);
  const id = seed?.user_id ?? null;
  const [hold, setHold] = useState<HoldTarget | null>(null);
  const shownHold = useLastValue(hold);
  const [sellerOf, setSellerOf] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["admin-affiliate-detail", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_affiliate_detail" as never, { _user_id: id } as never);
      if (error) throw error;
      return parseAffiliateDetail(data);
    },
  });
  if (!seed || !id) return null;
  const d = q.data && q.data.affiliate.user_id === id ? q.data : null;
  const name = d?.affiliate.name ?? seed.name;
  const email = d?.affiliate.email ?? seed.email;
  const st = affiliateState(d?.stats ?? seed);
  const canHold = !!d && d.links.some((l) => !l.hold_at);
  const anyHeld = !!d && d.links.some((l) => !!l.hold_at);

  const copy = shownHold ? holdCopy(shownHold.hold, !!shownHold.link) : null;
  const menu: RowMenuItem[] = [
    ...(email ? [{ label: "Copiar e-mail", icon: Mail, onSelect: () => { void copyText(email, "E-mail copiado"); } }] : []),
    { label: "Copiar código da conta", icon: Copy, onSelect: () => { void copyText(id, "Código copiado"); } },
  ];

  const footer = d && (canHold || anyHeld) ? <>
    {canHold && <AdminButton variant="danger" icon={PauseCircle} onClick={() => setHold({ link: null, hold: true })}>{anyHeld ? "Pausar os outros links" : "Pausar afiliado"}</AdminButton>}
    {anyHeld && <AdminButton variant="primary" icon={PlayCircle} onClick={() => setHold({ link: null, hold: false })}>Liberar afiliado</AdminButton>}
  </> : undefined;

  return (
    <>
      <DetailSheet open={!!affiliate} onClose={onClose} wide title={name} subtitle={email ?? "Afiliado sem e-mail"}
        badge={{ tone: kitTone(st.tone), label: st.label }} menu={<RowMenu items={menu} label="Mais ações do afiliado" />} footer={footer}>
        {q.isError && !d ? (
          <div className="cr-gap"><ErrorState title="Não foi possível abrir este afiliado." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !d ? (
          <div className="cr-gap"><SkeletonRows rows={6} label="Carregando a ficha do afiliado" /></div>
        ) : (
          <Detail d={d} onHoldLink={(l, h) => setHold({ link: { id: l.id, label: l.product_name ?? "Produto sem nome" }, hold: h })} onSeller={setSellerOf} />
        )}
      </DetailSheet>

      <ReasonDialog open={!!hold} onClose={() => setHold(null)}
        icon={shownHold?.hold ? <PauseCircle className="h-5 w-5" /> : <PlayCircle className="h-5 w-5" />}
        title={copy ? `${copy.label}?` : ""} subtitle={shownHold?.link ? `${shownHold.link.label}, de ${name}` : name}
        confirmLabel={copy?.label ?? ""} danger={!!shownHold?.hold} reason="required" presets={shownHold?.hold ? HOLD_PRESETS : []}
        confirmText={copy && shownHold ? `${copy.label}: ${shownHold.link ? `${shownHold.link.label}, de ${name}` : name}. ${copy.effect}` : ""}
        onSubmit={async (reason) => {
          if (!shownHold || !copy) return;
          const { error } = await supabase.rpc("admin_set_affiliate_hold" as never, { _affiliate_user_id: id, _link_id: shownHold.link?.id ?? null, _hold: shownHold.hold, _reason: reason } as never);
          if (error) throw error;
          toast.success(copy.done);
          void qc.invalidateQueries({ queryKey: ["admin-affiliates"] });
          void qc.invalidateQueries({ queryKey: ["admin-affiliate-products"] });
          void qc.invalidateQueries({ queryKey: ["admin-affiliate-detail", id] });
        }}>
        {copy && <p className="cr-effect">{copy.effect}{shownHold?.hold ? " O motivo que você escrever fica no histórico e o afiliado lê." : ""}</p>}
      </ReasonDialog>

      <SellerSheet userId={sellerOf} onClose={() => setSellerOf(null)} />
    </>
  );
}

function Detail({ d, onHoldLink, onSeller }: { d: AffiliateDetail; onHoldLink: (l: LinkRow, hold: boolean) => void; onSeller: (id: string) => void }) {
  const x = d.stats;
  const held = d.links.filter((l) => l.hold_at);
  const reason = held.find((l) => l.hold_reason)?.hold_reason ?? null;
  const since = held.map((l) => l.hold_at).filter((v): v is string => !!v).sort()[0] ?? null;

  const result: InfoItem[] = [
    { label: "Vendas pagas", value: `${count(x.sales)}, ${conversionLabel(x.sales, x.clicks)}` },
    { label: "Vendido", value: money(x.revenue) },
    { label: "Estornadas", value: `${plural(x.refunded, "venda", "vendas")}, ${money(x.reversed)} de comissão`, tone: "warn", hidden: x.refunded === 0 && x.reversed === 0 },
    { label: "Cliques", value: count(x.clicks) },
    { label: "Links no ar", value: `${count(x.links_active)} de ${count(x.links)}` },
  ];

  return (
    <>
      <div className="au-sheet-hero">
        <div><p>Comissão líquida</p><b>{money(x.commission)}</b></div>
        <p>{plural(x.sales, "venda paga", "vendas pagas")}, {money(x.revenue)} vendidos</p>
      </div>

      {held.length > 0 && (
        <div className="cr-gap">
          <Notice tone="bad" details={reason ? <>Motivo: {reason}</> : undefined}>
            {held.length === d.links.length ? "Todos os links estão pausados pela equipe" : `${plural(held.length, "link pausado", "links pausados")} pela equipe`}
            {since ? ` desde ${fmtDateTime(since)}` : ""}. O afiliado não reativa nem cria link novo.
          </Notice>
        </div>
      )}

      <SheetSection title="Resultado" description="Vendas pagas, sem simuladas. A comissão entra no saldo do afiliado quando a venda é paga; reembolso total ou chargeback estornam, reembolso parcial não reduz.">
        <InfoList items={result} />
      </SheetSection>

      <SheetSection title={`Links (${count(d.links.length)})`}>
        {d.links.length === 0 ? <p className="cr-none">Este afiliado ainda não criou nenhum link.</p> : (
          <SheetList label="Links do afiliado">
            {d.links.map((l) => {
              const ls = linkState(l);
              const product = l.product_name ?? "Produto sem nome";
              const items: RowMenuItem[] = [
                l.hold_at
                  ? { label: "Liberar este link", icon: PlayCircle, onSelect: () => onHoldLink(l, false) }
                  : { label: "Pausar este link", icon: PauseCircle, danger: true, onSelect: () => onHoldLink(l, true) },
                ...(l.slug ? [{ label: "Copiar código do link", icon: Copy, separatorBefore: true, onSelect: () => { void copyText(l.slug, "Código do link copiado"); } }] : []),
                ...(l.seller_user_id ? [{ label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => onSeller(l.seller_user_id) }] : []),
              ];
              return (
                <SheetRow key={l.id}
                  title={`${product}${l.product_deleted ? " (apagado)" : ""}`}
                  sub={`${l.seller_name}, comissão ${pctLabel(l.commission_pct)}, ${plural(l.clicks, "clique", "cliques")}, ${plural(l.sales, "venda", "vendas")}${l.slug ? `, código ${l.slug}` : ""}`}
                  note={linkIneffective(l) ? "O afiliado vê o link no ar, mas o checkout não paga comissão por ele." : l.hold_reason ? `Motivo: ${l.hold_reason}` : undefined}
                  noteTone={linkIneffective(l) ? "warn" : undefined}
                  side={<><StatusBadge tone={kitTone(ls.tone)}>{ls.label}</StatusBadge><span>{money(l.commission)}</span></>}
                  tools={<RowMenu items={items} label={`Ações do link de ${product}`} />} />
              );
            })}
          </SheetList>
        )}
      </SheetSection>

      <SheetSection title="Últimas vendas" description={d.sales.length >= 50 ? "As 50 mais recentes." : undefined}>
        {d.sales.length === 0 ? <p className="cr-none">Nenhuma venda por este afiliado ainda.</p> : (
          <SheetList label="Últimas vendas do afiliado">
            {d.sales.map((t) => {
              const ss = saleStatus(t.status);
              return (
                <SheetRow key={t.id} title={t.product_name ?? "Produto sem nome"} sub={`${t.seller_name}, ${dayOf(t.created_at)}`}
                  side={<><StatusBadge tone={kitTone(ss.tone)}>{ss.label}</StatusBadge><span>{money(t.sale_amount)}</span><small>comissão {money(t.commission_amount)}</small></>} />
              );
            })}
          </SheetList>
        )}
      </SheetSection>

      <SheetSection title="Histórico da equipe">
        <HistoryLog items={d.history.map((h) => ({ id: h.id, title: historyLabel(h.action, h.links), created_at: h.created_at, admin_name: h.admin_name, reason: h.reason }))} empty="Nenhuma ação da equipe registrada." />
      </SheetSection>
    </>
  );
}
