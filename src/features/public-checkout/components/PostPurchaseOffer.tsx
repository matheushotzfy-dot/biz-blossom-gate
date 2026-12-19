import { useQuery } from "@tanstack/react-query";
import { CircleCheck, Loader2, Package, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CheckoutProcessor } from "../paymentContract";
import { chargeMethods, loadOffer, realDiscount, type OfferStep, type PostPurchaseOffer as Offer } from "../postPurchase";
import { formatBRL, installmentOptions } from "../pricing";
import { defaultCheckoutProcessor } from "../processor";
import type { CheckoutMethod } from "../types";
import { useOfferFlow, type OfferCharge } from "../useOfferFlow";
import { InstallmentSelect } from "./PaymentSection";
import { PayInstructions } from "./PayInstructions";

const REDIRECT_SECONDS = 6;
const LABEL = "Oferta depois da compra";
type Flow = ReturnType<typeof useOfferFlow>;

interface Props {
  transactionId: string;
  processor?: CheckoutProcessor;
  /** Forma usada na compra: a oferta começa nela quando está liberada. */
  preferMethod?: string | null;
  onPaid?: (step: OfferStep, charge: OfferCharge) => void;
}

/**
 * Oferta do vendedor depois do pagamento aprovado (upsell e, para quem recusa, downsell).
 *
 * O servidor diz qual oferta vale para a venda e quanto custa. Quando a etapa é cobrável e há adquirente, aceitar cria a
 * cobrança aqui mesmo (`createOfferPayment`): o Pix abre no próprio cartão e a página confere o status. Sem como cobrar,
 * a etapa cai para o link do vendedor, e a tela diz que abre outra página. Recusar leva ao downsell e depois some.
 * Sem cronômetro de escassez; o único preço riscado é o preço normal do produto, que vem do servidor.
 */
export function PostPurchaseOffer({ transactionId, processor = defaultCheckoutProcessor, preferMethod, onPaid }: Props) {
  const query = useQuery({ queryKey: ["post-purchase-offer", transactionId], queryFn: () => loadOffer(transactionId), staleTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const offer = query.data ?? null;
  const flow = useOfferFlow({ transactionId, offer, processor, onPaid });
  const view = flow.view;
  if (!offer || view.kind === "none") return null;
  if (view.kind === "taken") return <DoneCard step={view.step} />;
  if (view.kind === "redirect") return <RedirectCard step={view.step} flow={flow} />;
  if (view.kind === "charge") {
    return flow.charge
      ? <PayingCard step={view.step} charge={flow.charge} flow={flow} />
      : <ChargeCard key={view.step.step} step={view.step} processor={processor} preferMethod={preferMethod} flow={flow} />;
  }
  return <LinkCard step={view.step} offer={offer} flow={flow} />;
}

const leadOf = (step: OfferStep) => (step.step === "downsell" ? "Uma última oferta" : "Oferta para quem acabou de comprar");

function Media({ step, title, text }: { step: OfferStep; title: string; text: string | null }) {
  return (
    <div className="ck-offer-media">
      {step.kind === "charge" && (
        <div className="ck-offer-thumb" aria-hidden="true">{step.imageUrl ? <img src={step.imageUrl} alt="" loading="lazy" /> : <Package size={26} />}</div>
      )}
      <div className="ck-offer-body">
        <h2 className="ck-offer-title">{title}</h2>
        {text && <p className="ck-offer-text ck-clamp">{text}</p>}
      </div>
    </div>
  );
}

function Price({ price, before, off }: { price: number | null; before?: number | null; off?: string | null }) {
  if (price === null) return null;
  return (
    <p className="ck-offer-price ck-num">
      <strong>{formatBRL(price)}</strong>
      {before && before > price ? <s><span className="ck-sr">Preço normal: </span>{formatBRL(before)}</s> : null}
      {off ? <span className="ck-offer-off">{off}</span> : null}
    </p>
  );
}

const Decline = ({ flow, children = "Não, obrigado" }: { flow: Flow; children?: string }) => (
  <button type="button" className="ck-link-btn ck-offer-no" onClick={flow.decline} disabled={flow.submitting}>{children}</button>
);

/* ── Cobrança aqui mesmo ── */
const METHOD_NAME: Partial<Record<CheckoutMethod, string>> = { pix: "Pix", credit_card: "Cartão" };

function ChargeCard({ step, processor, preferMethod, flow }: { step: OfferStep; processor: CheckoutProcessor; preferMethod?: string | null; flow: Flow }) {
  const methods = useMemo(() => chargeMethods(step, processor), [step, processor]);
  const [method, setMethod] = useState<CheckoutMethod>(() => methods.find((item) => item === preferMethod) ?? methods[0]);
  const [installments, setInstallments] = useState(1);
  const [cardToken, setCardToken] = useState<string | null>(null);
  const price = step.price ?? 0;
  const options = useMemo(() => installmentOptions(price), [price]);
  const installment = options[Math.min(Math.max(installments, 1), options.length) - 1];
  const card = method === "credit_card";
  const CardFields = processor.CardFields;
  const total = card ? installment.total : price;
  const percent = realDiscount(step);
  const waitingCard = card && !cardToken;
  const action = card
    ? installment.count > 1 ? `Adicionar em ${installment.count}x de ${formatBRL(installment.perInstallment)}` : `Adicionar por ${formatBRL(price)} no cartão`
    : `Adicionar por ${formatBRL(price)} no Pix`;
  const pick = (next: CheckoutMethod) => { setMethod(next); setCardToken(null); };

  return (
    <section className="ck-offer" aria-label={LABEL}>
      <p className="ck-offer-lead">{leadOf(step)}</p>
      <Media step={step} title={step.name ?? "Oferta complementar"} text={step.description} />
      <Price price={price} before={step.listPrice} off={percent ? `${percent}% de desconto` : null} />

      {methods.length > 1 && (
        <fieldset className="ck-offer-methods">
          <legend className="ck-sr">Como pagar a oferta</legend>
          {methods.map((item) => (
            <label key={item} className="ck-seg-opt" data-checked={item === method}>
              <input type="radio" name={`ck-offer-method-${step.step}`} value={item} checked={item === method} onChange={() => pick(item)} disabled={flow.submitting} />
              {METHOD_NAME[item]}
            </label>
          ))}
        </fieldset>
      )}
      {card && CardFields && (
        <div className="ck-fields">
          <CardFields onToken={setCardToken} disabled={flow.submitting} />
          <InstallmentSelect id={`ck-offer-installments-${step.step}`} value={installment.count} options={options} onChange={setInstallments} disabled={flow.submitting} />
        </div>
      )}
      {flow.notice && (
        <div className="ck-note" data-tone="error" role="alert">
          <TriangleAlert size={20} aria-hidden="true" />
          <div><strong>{flow.notice}</strong></div>
        </div>
      )}

      <button
        type="button" className="ck-cta" disabled={flow.submitting || waitingCard} data-busy={flow.submitting} aria-describedby={`ck-offer-help-${step.step}`}
        onClick={() => void flow.accept(method, { installments: card ? installment.count : undefined, cardToken: card ? cardToken ?? undefined : undefined, total })}
      >
        {flow.submitting ? <><Loader2 size={20} className="ck-spin-inline" aria-hidden="true" /> Processando…</> : action}
      </button>
      <p id={`ck-offer-help-${step.step}`} className="ck-offer-help">
        {waitingCard ? "Preencha os dados do cartão para continuar. " : ""}
        {card ? "É uma nova cobrança no cartão, separada da compra que você já fez." : "É uma nova cobrança, separada da compra que você já fez. O código Pix aparece aqui mesmo."}
      </p>
      <Decline flow={flow} />
    </section>
  );
}

function PayingCard({ step, charge, flow }: { step: OfferStep; charge: OfferCharge; flow: Flow }) {
  return (
    <section className="ck-offer ck-offer-pay" aria-label={LABEL}>
      <h2 className="ck-panel-title">Pague {formatBRL(charge.total)} para adicionar {step.name ?? "a oferta"}</h2>
      <p className="ck-wait" role="status"><span className="ck-pulse" aria-hidden="true" /> Aguardando o pagamento da oferta</p>
      <PayInstructions payment={charge} />
      <button type="button" className="ck-link-btn ck-offer-no" onClick={flow.cancelCharge}>Voltar para a oferta</button>
      <p className="ck-offer-help">Se já pagou este código, não pague de novo: a confirmação chega sozinha.</p>
    </section>
  );
}

function DoneCard({ step }: { step: OfferStep }) {
  return (
    <section className="ck-offer" data-state="done" aria-label={LABEL} role="status">
      <CircleCheck size={22} aria-hidden="true" />
      <div>
        <strong>{step.name ?? "A oferta"} entrou no seu pedido</strong>
        <span>O pagamento da oferta foi confirmado.</span>
      </div>
    </section>
  );
}

/* ── Link do vendedor (página de fora, ou oferta que não dá para cobrar por aqui) ── */
function LinkCard({ step, offer, flow }: { step: OfferStep; offer: Offer; flow: Flow }) {
  if (!step.url) return null;
  const down = step.step === "downsell";
  const sameOffer = down && step.kind === "link";
  const title = step.name ?? (down ? (offer.upsell.name ? `${offer.upsell.name} por menos` : "Uma condição melhor para você") : "Oferta complementar");
  const text = sameOffer ? "A mesma oferta com um preço menor." : step.description ?? "Combina com o que você acabou de comprar.";
  // No downsell por link, o riscado é o preço do upsell que a pessoa acabou de recusar (o preço de verdade daquela oferta).
  const before = step.kind === "charge" ? step.listPrice : sameOffer ? offer.upsell.price : null;
  const percent = step.kind === "charge" ? realDiscount(step) : step.discount;
  return (
    <section className="ck-offer" aria-label={LABEL}>
      <p className="ck-offer-lead">{leadOf(step)}</p>
      <Media step={step} title={title} text={text} />
      <Price price={step.price} before={before} off={percent ? `${percent}% de desconto` : null} />
      <a className="ck-cta" href={step.url} target="_blank" rel="noopener noreferrer">{down ? "Quero com este preço" : "Quero aproveitar"}</a>
      <p className="ck-offer-help">Abre em {step.host}, em outra aba. A sua compra já está confirmada.</p>
      <Decline flow={flow} />
    </section>
  );
}

/* ── Tipo "levar para a página": avisa, conta alguns segundos e leva. Só uma vez por venda. ── */
function RedirectCard({ step, flow }: { step: OfferStep; flow: Flow }) {
  const [left, setLeft] = useState(REDIRECT_SECONDS);
  const { markRedirected } = flow;
  const url = step.url ?? "";
  useEffect(() => {
    if (!url) return;
    if (left <= 0) { markRedirected(); window.location.assign(url); return; }
    const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left, url, markRedirected]);
  return (
    <section className="ck-offer" aria-label={LABEL}>
      <p className="ck-offer-lead">O vendedor preparou uma oferta</p>
      <div className="ck-offer-media"><div className="ck-offer-body">
        <h2 className="ck-offer-title">{step.name ?? "Uma oferta para você"}</h2>
        <p className="ck-offer-text" role="status">Sua compra já está confirmada. Em {left > 0 ? `${left} s` : "instantes"} você vai para {step.host}.</p>
      </div></div>
      <a className="ck-cta" style={{ marginTop: 14 }} href={url} onClick={markRedirected}>Ver a oferta agora</a>
      <Decline flow={flow}>Ficar nesta página</Decline>
    </section>
  );
}
