import { ChevronDown, CreditCard, FileText, QrCode, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { CardFieldsProps } from "../paymentContract";
import { formatBRL, type InstallmentOption } from "../pricing";
import type { CheckoutMethod } from "../types";

const METHODS: Record<CheckoutMethod, { title: string; text: string; icon: LucideIcon }> = {
  pix: { title: "Pix", text: "Código para copiar ou QR Code", icon: QrCode },
  credit_card: { title: "Cartão de crédito", text: "Em até 12x", icon: CreditCard },
  boleto: { title: "Boleto", text: "Compensa em até 3 dias úteis", icon: FileText },
};

/** Parcelas do cartão. Usado no checkout e na oferta de depois da compra. */
export function InstallmentSelect({ id, value, options, onChange, disabled }: { id: string; value: number; options: InstallmentOption[]; onChange: (count: number) => void; disabled?: boolean }) {
  return (
    <div className="ck-field">
      <label className="ck-label" htmlFor={id}>Parcelas</label>
      <div className="ck-select-wrap">
        <select id={id} className="ck-input" value={value} onChange={(event) => onChange(Number(event.target.value))} disabled={disabled}>
          {options.map((option) => (
            <option key={option.count} value={option.count}>
              {option.count === 1
                ? `À vista, ${formatBRL(option.total)}`
                : `${option.count}x de ${formatBRL(option.perInstallment)} (${formatBRL(option.total)} no total)`}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </div>
      {value > 1 && <p className="ck-msg">Parcelar tem acréscimo: o total passa de {formatBRL(options[0].total)} para {formatBRL(options[value - 1].total)}.</p>}
    </div>
  );
}

interface PaymentSectionProps {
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
      <section className="ck-block" aria-labelledby="ck-h-pay">
        <div className="ck-block-head"><h2 id="ck-h-pay">Pagamento</h2></div>
        <div className="ck-note" data-tone="warn" role="status">
          <TriangleAlert size={20} aria-hidden="true" />
          <div><strong>Nenhuma forma de pagamento ativa</strong><p>O vendedor ainda não liberou Pix, cartão nem boleto para este produto.</p></div>
        </div>
      </section>
    );
  }

  return (
    <section className="ck-block" aria-labelledby="ck-h-pay">
      <div className="ck-block-head">
        <h2 id="ck-h-pay">Pagamento</h2>
        <p className="ck-sub">Escolha como prefere pagar.</p>
      </div>

      <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <legend className="ck-sr">Forma de pagamento</legend>
        <div className="ck-methods">
          {methods.map((id) => {
            const item = METHODS[id];
            const Icon = item.icon;
            const checked = id === method;
            return (
              <div key={id} className="ck-method-item" data-checked={checked}>
                <label className="ck-method">
                  <input type="radio" name="ck-method" value={id} checked={checked} onChange={() => onMethod(id)} disabled={disabled} />
                  <span className="ck-radio" aria-hidden="true" />
                  <span className="ck-method-text">
                    <span className="ck-method-title">{item.title}</span>
                    <span className="ck-method-sub">{item.text}</span>
                  </span>
                  <Icon className="ck-method-icon" size={22} aria-hidden="true" />
                </label>
                {checked && (
                  <div className="ck-method-more">
                    {id === "pix" && (
                      <ul className="ck-ticks">
                        <li>O código Pix aparece na próxima tela, pronto para copiar.</li>
                        <li>Você paga no app do seu banco e esta página confirma sozinha.</li>
                      </ul>
                    )}
                    {id === "boleto" && (
                      <ul className="ck-ticks">
                        <li>O boleto é gerado na próxima tela.</li>
                        <li>O acesso é liberado depois que o banco confirmar o pagamento, em até 3 dias úteis.</li>
                      </ul>
                    )}
                    {id === "credit_card" && (
                      <div className="ck-fields">
                        {CardFields ? <CardFields onToken={onCardToken} disabled={disabled} /> : processorAvailable && (
                          <div className="ck-note" data-tone="warn" role="status">
                            <TriangleAlert size={20} aria-hidden="true" />
                            <div><strong>Cartão indisponível</strong><p>O pagamento por cartão ainda não está ativo neste checkout. Escolha outra forma de pagamento.</p></div>
                          </div>
                        )}
                        <InstallmentSelect id="ck-installments" value={installments} options={installmentOptions} onChange={onInstallments} disabled={disabled} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </fieldset>
    </section>
  );
}
