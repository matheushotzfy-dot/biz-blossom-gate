import { AlertCircle, PackageX, RefreshCw, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CheckoutProcessor } from "../paymentContract";
import type { OfferStep } from "../postPurchase";
import type { PaymentRecord } from "../useCheckoutFlow";
import type { OfferCharge } from "../useOfferFlow";
import { formatBRL } from "../pricing";
import type { CheckoutProduct } from "../types";
import { CheckoutShell } from "./CheckoutShell";
import { ExpiryCountdown, PayInstructions } from "./PayInstructions";
import { PostPurchaseOffer } from "./PostPurchaseOffer";

/* ── Carregando ── */
export function CheckoutSkeleton() {
  return (
    <CheckoutShell mode="gray">
      <div className="ck-wrap ck-split" role="status" aria-label="Carregando o checkout">
        <div className="ck-prod">
          <div className="ck-thumb ck-skel" style={{ border: 0 }} />
          <div className="ck-prod-text"><div className="ck-skel" style={{ height: 22, width: "62%" }} /><div className="ck-skel" style={{ height: 14, width: "34%", marginTop: 8 }} /></div>
        </div>
        <div className="ck-grid">
          <div className="ck-main">
            <div className="ck-block"><div className="ck-skel" style={{ height: 22, width: "38%", marginBottom: 20 }} /><div className="ck-skel" style={{ height: 52, marginBottom: 14 }} /><div className="ck-skel" style={{ height: 52, marginBottom: 14 }} /><div className="ck-skel" style={{ height: 52 }} /></div>
            <div className="ck-block"><div className="ck-skel" style={{ height: 22, width: "32%", marginBottom: 20 }} /><div className="ck-skel" style={{ height: 124 }} /></div>
          </div>
          <div className="ck-aside"><div className="ck-receipt"><div className="ck-skel" style={{ height: 22, width: "48%", marginBottom: 20 }} /><div className="ck-skel" style={{ height: 18, marginBottom: 16 }} /><div className="ck-skel" style={{ height: 34, width: "56%", marginLeft: "auto" }} /></div></div>
        </div>
      </div>
    </CheckoutShell>
  );
}

/* ── Link fechado e erro de carga ── */
const CLOSED_COPY: Record<string, [string, string]> = {
  pending_review: ["Produto em análise", "Este produto está aguardando aprovação e ainda não recebe pagamentos."],
  draft: ["Produto em rascunho", "O produtor ainda não publicou este produto."],
  inactive: ["Produto indisponível", "Este produto não está aceitando pagamentos no momento."],
  rejected: ["Produto indisponível", "Este produto não está aceitando pagamentos no momento."],
};

export function ClosedScreen({ linkStatus }: { linkStatus: string | null }) {
  const [title, text] = (linkStatus && CLOSED_COPY[linkStatus]) || (linkStatus ? ["Produto indisponível", "Este produto não está aceitando pagamentos no momento."] : ["Produto não encontrado", "Confira o link e tente de novo."]);
  return (
    <CheckoutShell mode="gray">
      <main className="ck-state"><div className="ck-state-in">
        <span className="ck-badge-icon"><PackageX size={28} aria-hidden="true" /></span>
        <h1>{title}</h1>
        <p>{text}</p>
      </div></main>
    </CheckoutShell>
  );
}

export function LoadErrorScreen({ onRetry, title = "Não foi possível abrir o checkout" }: { onRetry: () => void; title?: string }) {
  return (
    <CheckoutShell mode="gray">
      <main className="ck-state"><div className="ck-state-in">
        <span className="ck-badge-icon"><WifiOff size={28} aria-hidden="true" /></span>
        <h1>{title}</h1>
        <p>Confira sua conexão e tente de novo. Nada foi cobrado.</p>
        <div className="ck-actions"><button type="button" className="ck-btn" data-primary="true" data-wide="true" onClick={onRetry}><RefreshCw size={16} aria-hidden="true" /> Tentar de novo</button></div>
      </div></main>
    </CheckoutShell>
  );
}

/* ── Pagamento aberto (Pix ou boleto) ── */
export function PendingScreen({ product, record, onChangeMethod }: { product: CheckoutProduct; record: PaymentRecord; onChangeMethod: () => void }) {
  return (
    <main className="ck-center">
      <div className="ck-pay">
        <div className="ck-pay-top">
          <p className="ck-pay-name">{product.name}</p>
          <p className="ck-pay-total ck-num">{formatBRL(record.total)}</p>
          <p className="ck-wait" role="status"><span className="ck-pulse" aria-hidden="true" /> Aguardando o pagamento</p>
          <ExpiryCountdown payment={record} />
        </div>
        <PayInstructions payment={record} heading={<h1 className="ck-panel-title">{record.method === "boleto" ? "Seu boleto foi gerado" : "Pague com Pix"}</h1>} />
      </div>
      <div className="ck-pay-foot">
        <button type="button" className="ck-link-btn" onClick={onChangeMethod}>Escolher outra forma de pagamento</button>
        <p className="ck-msg">Se já pagou este {record.method === "boleto" ? "boleto" : "código"}, não pague de novo: a confirmação chega sozinha.</p>
      </div>
    </main>
  );
}

/* ── Resultado ── */
const CHECK_DRAWN = (
  <svg className="ck-draw" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);

export interface DoneRow { label: string; value: string; numeric?: boolean }

/**
 * Compra confirmada: o selo, o que aconteceu, a oferta do vendedor (etapa própria, antes do resumo) e as ações.
 * É a mesma peça na tela de pagamento aprovado do checkout e em /obrigado: a oferta continua de onde parou.
 */
export function PurchaseDone(props: {
  title: string; text: string; rows: DoneRow[]; transactionId: string; processor: CheckoutProcessor;
  preferMethod?: string | null; onOfferPaid?: (step: OfferStep, charge: OfferCharge) => void; children: ReactNode;
}) {
  const { title, text, rows, transactionId, processor, preferMethod, onOfferPaid, children } = props;
  return (
    <main className="ck-state"><div className="ck-state-in">
      <span className="ck-badge-icon" data-tone="ok">{CHECK_DRAWN}</span>
      <h1>{title}</h1>
      <p>{text}</p>
      <PostPurchaseOffer transactionId={transactionId} processor={processor} preferMethod={preferMethod} onPaid={onOfferPaid} />
      <dl className="ck-summary">
        {rows.map((row) => <div key={row.label}><dt>{row.label}</dt><dd className={row.numeric ? "ck-num" : undefined}>{row.value}</dd></div>)}
      </dl>
      <div className="ck-actions">{children}</div>
    </div></main>
  );
}

export function ApprovedScreen({ product, record, processor, onOfferPaid }: { product: CheckoutProduct; record: PaymentRecord; processor: CheckoutProcessor; onOfferPaid?: (step: OfferStep, charge: OfferCharge) => void }) {
  return (
    <PurchaseDone
      title="Pagamento confirmado" text="Seu pedido foi aprovado. O acesso vai para o e-mail da compra."
      rows={[{ label: "Produto", value: product.name }, { label: "Valor pago", value: formatBRL(record.total), numeric: true }, { label: "E-mail da compra", value: record.email }]}
      transactionId={record.transactionId} processor={processor} preferMethod={record.method} onOfferPaid={onOfferPaid}
    >
      <Link className="ck-btn" data-primary="true" data-wide="true" to={`/obrigado?tx=${encodeURIComponent(record.transactionId)}`}>Ver detalhes da compra</Link>
    </PurchaseDone>
  );
}

export function FailedScreen({ kind, onRetry }: { kind: "failed" | "expired"; onRetry: () => void }) {
  const expired = kind === "expired";
  return (
    <main className="ck-state"><div className="ck-state-in">
      <span className="ck-badge-icon" data-tone="error"><AlertCircle size={30} aria-hidden="true" /></span>
      <h1>{expired ? "O prazo do pagamento acabou" : "Pagamento não aprovado"}</h1>
      <p>{expired ? "O código venceu e nada foi cobrado. Gere um novo para continuar." : "O pagamento não foi concluído e nada foi cobrado. Confira os dados ou escolha outra forma de pagamento."}</p>
      <div className="ck-actions"><button type="button" className="ck-btn" data-primary="true" data-wide="true" onClick={onRetry}><RefreshCw size={16} aria-hidden="true" /> {expired ? "Gerar novo pagamento" : "Voltar ao checkout"}</button></div>
    </div></main>
  );
}
