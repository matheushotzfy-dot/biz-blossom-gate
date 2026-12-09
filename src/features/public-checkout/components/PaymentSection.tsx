import { ChevronDown, CreditCard, FileText, QrCode, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { CardFieldsProps } from "../paymentContract";
import { formatBRL, type InstallmentOption } from "../pricing";
import type { CheckoutMethod } from "../types";

const METHODS: Record<CheckoutMethod, { title: string; text: string; icon: LucideIcon }> = {
  pix: { title: "Pix", text: "Aprova na hora", icon: QrCode },
  credit_card: { title: "Cartão de crédito", text: "Até 12x", icon: CreditCard },
  boleto: { title: "Boleto", text: "Até 3 dias úteis", icon: FileText },
};

interface PaymentSectionProps {
  step: number;
  methods: CheckoutMethod[];
  method: CheckoutMethod;
  onMethod: (method: CheckoutMethod) => void;
  installments: number;
  installmentOptions: InstallmentOption[];
  onInstallments: (count: number) => void;
  CardFields?: ComponentType<CardFieldsProps>;
  onCardToken: (token: string | null) => void;
  processorAvailable: boolean;
  disabled: boolean;
}

export function PaymentSection(props: PaymentSectionProps) {
  const { methods, method, onMethod, installments, installmentOptions, onInstallments, CardFields, onCardToken, processorAvailable, disabled } = props;

  if (methods.length === 0) {
    return (
      <section className="ck-card" aria-labelledby="ck-h-pay">
        <div className="ck-card-head"><h2 id="ck-h-pay">Pagamento</h2></div>
        <div className="ck-note" data-tone="warn" role="status">
          <TriangleAlert size={20} aria-hidden="true" />
          <div><strong>Nenhuma forma de pagamento ativa</strong><p>O vendedor ainda não liberou Pix, cartão nem boleto para este produto.</p></div>
        </div>
      </section>
    );
  }

  return (
    <section className="ck-card" aria-labelledby="ck-h-pay">
      <div className="ck-card-head">
        <div>
          <h2 id="ck-h-pay">Pagamento</h2>
          <p className="ck-card-sub">Escolha como prefere pagar.</p>
        </div>
      </div>

      <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <legend className="ck-sr">Forma de pagamento</legend>
        <div className="ck-seg" data-count={methods.length}>
          {methods.map((id) => {
            const item = METHODS[id];
            const Icon = item.icon;
            const checked = id === method;
            return (
              <label key={id} className="ck-seg-item" data-checked={checked}>
                <input type="radio" name="ck-method" value={id} checked={checked} onChange={() => onMethod(id)} disabled={disabled} />
                <Icon size={22} aria-hidden="true" />
                <span className="ck-seg-title">{id === "credit_card" ? <>Cartão<span className="ck-sr"> de crédito</span></> : item.title}</span>
                <span className="ck-seg-text">{item.text}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="ck-method-body">
        {method === "pix" && (
          <ul className="ck-ticks">
            <li>O código Pix aparece na próxima tela, pronto para copiar.</li>
            <li>Você paga no app do seu banco e a confirmação chega em segundos.</li>
          </ul>
        )}
        {method === "boleto" && (
          <ul className="ck-ticks">
            <li>O boleto é gerado na próxima tela.</li>
            <li>O acesso é liberado depois que o banco confirmar o pagamento, em até 3 dias úteis.</li>
          </ul>
        )}
        {method === "credit_card" && (
          <div className="ck-fields">
            {CardFields ? <CardFields onToken={onCardToken} disabled={disabled} /> : processorAvailable && (
              <div className="ck-note" data-tone="warn" role="status">
                <TriangleAlert size={20} aria-hidden="true" />
                <div><strong>Cartão indisponível</strong><p>O pagamento por cartão ainda não está ativo neste checkout. Escolha outra forma de pagamento.</p></div>
              </div>
            )}
            <div className="ck-field">
              <label className="ck-label" htmlFor="ck-installments">Parcelas</label>
              <div className="ck-select-wrap">
                <select id="ck-installments" className="ck-input" value={installments} onChange={(event) => onInstallments(Number(event.target.value))} disabled={disabled}>
                  {installmentOptions.map((option) => (
                    <option key={option.count} value={option.count}>
                      {option.count === 1
                        ? `À vista, ${formatBRL(option.total)}`
                        : `${option.count}x de ${formatBRL(option.perInstallment)} (${formatBRL(option.total)} no total)`}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </div>
              {installments > 1 && <p className="ck-msg">Parcelar tem acréscimo: o total passa de {formatBRL(installmentOptions[0].total)} para {formatBRL(installmentOptions[installments - 1].total)}.</p>}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
