import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Scale, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useReason } from "@/components/seller-ui/confirm";
import {
  AdminButton, DetailSheet, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, money, useAdminShell, useLastValue, type InfoItem,
} from "@/features/admin-ui";
import { formatPhone } from "@/features/kyc/kycReviewModel";
import { friendlyError } from "@/lib/friendlyError";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { DecisionDialog, type Outcome } from "./DecisionDialog";
import { buyerOf, disputeMenu, kitTone } from "./DisputesList";
import { EvidenceLinks } from "./parts";
import {
  dateLabel, deadlineInfo, deadlineTone, disputeError, eventLabel, feeReturned, isActive, keptFeeOf, linkify, saleNumbersOf, methodLabel, statusInfo, typeLabel,
  type DisputeItem,
} from "./disputesModel";
import { DISPUTES_KEY, useDisputeEvents, useDisputeOne, useDisputeSale, useFeePolicy } from "./useDisputeData";
import "./disputes.css";

interface Props {
  /** A linha clicada na lista (aparece na hora); a ficha relê a disputa pelo id. `null` fecha. */
  seed: DisputeItem | null;
  onClose: () => void;
  onOpenSale: (d: DisputeItem) => void;
  onOpenSeller: (d: DisputeItem) => void;
}

/** Texto livre com os endereços http(s) virando link seguro (a defesa do seller cola os links no texto). */
export function LinkedText({ text }: { text: string }) {
  return (
    <p className="dsp-text">
      {linkify(text).map((part, i) => {
        const safe = part.href ? safeNavigationUrl(part.href) : null;
        return safe ? <a key={i} className="au-link" href={safe} target="_blank" rel="noopener noreferrer">{part.text}</a> : <span key={i}>{part.text}</span>;
      })}
    </p>
  );
}

/** Ficha da disputa: valor e prazo, venda, comprador, seller, motivo, defesa, decisão e histórico; decidir no rodapé. */
export function DisputeSheet({ seed, onClose, onOpenSale, onOpenSeller }: Props) {
  const qc = useQueryClient();
  const shell = useAdminShell();
  const base = useLastValue(seed);
  const id = seed?.id ?? null;
  const one = useDisputeOne(id);
  const d = (one.data && one.data.id === base?.id ? one.data : null) ?? base;
  const events = useDisputeEvents(id);
  const sale = useDisputeSale(seed?.transaction_id ?? null);
  const active = !!d && isActive(d);
  const policy = useFeePolicy(!!seed && active);
  const { ask, dialog: reasonDialog } = useReason();
  const [deciding, setDeciding] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const openedActive = useRef<boolean | null>(null);
  const decidedHere = useRef(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!seed) return;
    openedActive.current = isActive(seed); decidedHere.current = false; setDeciding(false); setServerError(null); setNow(Date.now());
  }, [seed?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /* o prazo anda enquanto a ficha está aberta */
  useEffect(() => {
    if (!seed) return;
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, [seed]);
  /* decidida por outra pessoa enquanto o popup estava aberto: fecha o popup, a ficha avisa */
  useEffect(() => { if (!active && deciding) setDeciding(false); }, [active, deciding]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: DISPUTES_KEY });
    void qc.invalidateQueries({ queryKey: ["admin-queues"] });
  };

  const review = useMutation({
    mutationFn: async (text: string) => {
      const { error } = await supabase.rpc("admin_set_dispute_review" as never, { _dispute_id: id, _note: text } as never);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Disputa movida para análise."); refresh(); },
    onError: (e) => setServerError(disputeError(e, "Não foi possível mover para análise. Nada mudou.", friendlyError)),
  });

  if (!d) return null;

  const st = statusInfo(d);
  const dl = deadlineInfo(d, now);
  const tx = sale.data ?? null;
  const returned = feeReturned(d.type, policy.data);
  // Números da venda: os que a lista já manda por item (`tx_*`); servidor sem eles, a venda lida de `transactions`.
  const own = saleNumbersOf(d);
  const keptFee = own ? keptFeeOf(own) : tx ? keptFeeOf({ amount: Number(tx.amount) || 0, fee_amount: Number(tx.fee_amount) || 0, refunded_amount: Number(tx.refunded_amount) || 0 }) : null;
  const changedElsewhere = openedActive.current === true && !active && !decidedHere.current;
  const refundQueued = d.type === "refund" && d.status === "resolved_buyer";

  const onReview = async () => {
    setServerError(null);
    const text = await ask({
      title: "Mover para análise", label: "O que você vai verificar?", minLength: 3, maxLength: 1000, confirmLabel: "Mover para análise", tone: "default",
      description: "A anotação fica no histórico da disputa; escreva como se o seller fosse ler. O valor continua congelado.",
    });
    if (text) review.mutate(text);
  };

  const onDecided = (outcome: Outcome, item: DisputeItem) => {
    decidedHere.current = true;
    setDeciding(false);
    refresh();
    void qc.invalidateQueries({ queryKey: ["admin-refunds"] });
    if (outcome === "seller") toast.success("Decidido a favor do seller. O valor voltou para o saldo dele.");
    else if (item.type === "refund") {
      toast.success("Decidido contra o seller.", {
        description: `Nasceu um pedido em Reembolsos a confirmar para devolver ${money(item.amount)} ao comprador.`,
        action: shell.navigate ? { label: "Abrir Reembolsos a confirmar", onClick: () => shell.navigate?.("refund-approvals") } : undefined,
      });
    } else toast.success("Decidido contra o seller. O valor saiu do saldo dele.");
    onClose();
  };

  const sellerItems: InfoItem[] = [
    { label: "Nome", value: d.seller_name },
    { label: "E-mail", value: d.seller_email, copy: d.seller_email, hidden: !d.seller_email || d.seller_email === d.seller_name },
  ];
  const buyerItems: InfoItem[] = [
    { label: "Nome", value: d.buyer_name || "Não informado" },
    { label: "E-mail", value: d.buyer_email || "Não informado", copy: d.buyer_email },
    { label: "Telefone", value: tx?.customer_phone ? formatPhone(tx.customer_phone) || tx.customer_phone : null, hidden: !tx?.customer_phone },
  ];
  const saleItems: InfoItem[] = [
    { label: "Produto", value: d.product_name || "Produto" },
    { label: "Valor da venda", value: `${money(d.tx_amount)} no ${methodLabel(d.payment_method)}` },
    { label: "Código da venda", value: d.transaction_id, copy: d.transaction_id },
    { label: active ? "Congelado no saldo do seller" : "Ficou congelado", value: money(d.held_amount), strong: active },
    { label: "Referência do banco", value: d.external_ref, copy: d.external_ref, hidden: !d.external_ref },
    { label: "Aberta em", value: dateLabel(d.created_at) },
  ];
  const decisionItems: InfoItem[] = [
    { label: "Resultado", value: st.label, tone: d.status === "resolved_buyer" ? "bad" : d.status === "resolved_seller" ? "good" : undefined },
    { label: "Decidida em", value: dateLabel(d.resolved_at), hidden: !d.resolved_at },
    { label: "Taxa da disputa cobrada", value: money(d.fee_amount), hidden: !(d.fee_amount > 0) },
  ];

  return (
    <>
      <DetailSheet open={!!seed} onClose={onClose} title={`${typeLabel(d.type)} de ${money(d.amount)}`} subtitle={`${d.seller_name}, aberta em ${dateLabel(d.created_at)}`}
        badge={{ tone: kitTone(st.tone), label: st.label }}
        menu={<RowMenu label="Mais ações da disputa" items={disputeMenu(d, { onOpenSale, onOpenSeller })} />}
        footer={active ? <>
          {d.status === "open" && <AdminButton busy={review.isPending} onClick={() => void onReview()}>Mover para análise</AdminButton>}
          <AdminButton variant="primary" icon={Scale} disabled={review.isPending} onClick={() => { setServerError(null); setDeciding(true); }}>Registrar decisão</AdminButton>
        </> : undefined}>
        <div className="au-sheet-hero">
          <div><p>Valor contestado</p><b>{money(d.amount)}</b></div>
          {dl && <p><span className="dsp-when" data-tone={deadlineTone(d, now)}>{dl.label}</span></p>}
        </div>

        {changedElsewhere && <div className="dsp-gap"><Notice tone="warn">Esta disputa foi decidida enquanto a ficha estava aberta. Veja abaixo o resultado.</Notice></div>}
        {serverError && <div className="dsp-gap"><Notice tone="bad">{serverError}</Notice></div>}
        {one.isError && !one.isFetching && <div className="dsp-gap"><Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void one.refetch() }}>Não foi possível reler a disputa. Os dados podem estar desatualizados.</Notice></div>}
        {refundQueued && (
          <div className="dsp-gap">
            <Notice tone="info" action={shell.navigate ? { label: "Abrir Reembolsos a confirmar", onClick: () => shell.navigate?.("refund-approvals") } : undefined}>
              A devolução ao comprador espera confirmação em Reembolsos a confirmar.
            </Notice>
          </div>
        )}

        <SheetSection title="Venda">
          <InfoList items={saleItems} />
          <div className="dsp-shortcuts">
            <AdminButton size="sm" icon={CreditCard} onClick={() => onOpenSale(d)}>Abrir a venda</AdminButton>
            {d.seller_user_id && <AdminButton size="sm" icon={UserRound} onClick={() => onOpenSeller(d)}>Abrir a ficha do seller</AdminButton>}
          </div>
        </SheetSection>

        <SheetSection title="Motivo da abertura">
          {d.reason ? <p className="dsp-text">{d.reason}</p> : <p className="dsp-none">Sem motivo registrado.</p>}
        </SheetSection>

        <SheetSection title="Defesa do seller">
          {d.seller_response ? (
            <>
              <LinkedText text={d.seller_response} />
              {d.seller_responded_at && <p className="dsp-meta">Enviada em {dateLabel(d.seller_responded_at)}</p>}
              {d.evidence.length > 0 && <div className="dsp-gap"><EvidenceLinks urls={d.evidence} /></div>}
            </>
          ) : <p className="dsp-none">{active ? "O seller ainda não respondeu." : "O seller não enviou defesa."}</p>}
        </SheetSection>

        {!active && (
          <SheetSection title="Decisão">
            <InfoList items={decisionItems} />
            {d.admin_notes && <p className="dsp-text dsp-gap">{d.admin_notes}</p>}
          </SheetSection>
        )}

        <SheetSection title="Comprador"><InfoList items={buyerItems} /></SheetSection>
        <SheetSection title="Seller"><InfoList items={sellerItems} /></SheetSection>

        <SheetSection title="Histórico">
          {events.isPending ? <SkeletonRows rows={2} label="Carregando o histórico" />
            : events.isError ? <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void events.refetch() }}>{friendlyError(events.error, "Não foi possível carregar o histórico.")}</Notice>
              : events.data.length === 0 ? <p className="dsp-none">Ainda não há registros.</p>
                : (
                  <ol className="dsp-log">
                    {events.data.map((ev) => (
                      <li key={ev.id}>
                        <b>{eventLabel(ev.event)}</b>
                        <span>{dateLabel(ev.created_at)}{ev.actor_name ? `, ${ev.actor_name}` : ""}</span>
                        {ev.note && <p>{ev.note}</p>}
                      </li>
                    ))}
                  </ol>
                )}
        </SheetSection>
      </DetailSheet>

      <DecisionDialog dispute={deciding && active ? d : null} returned={returned} keptFee={keptFee} onClose={() => setDeciding(false)} onDone={onDecided} />
      {reasonDialog}
    </>
  );
}
