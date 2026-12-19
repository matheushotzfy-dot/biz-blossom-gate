import type { FieldName, FormValues } from "../useCheckoutForm";
import { suggestEmail } from "../emailHint";
import { TextField } from "./TextField";

export interface FieldApi {
  values: FormValues;
  errors: Partial<Record<FieldName, string>>;
  /** Campos já visitados e válidos (visto verde). */
  ok: Partial<Record<FieldName, boolean>>;
  setValue: (field: FieldName, raw: string) => void;
  touch: (field: FieldName) => void;
  register: (field: FieldName) => (element: HTMLInputElement | null) => void;
}

export function CustomerSection({ api, confirmEmail }: { api: FieldApi; confirmEmail: boolean }) {
  const { values, errors, ok, setValue, touch, register } = api;
  // "gmial.com" e parecidos: oferece a correção com um toque (e-mail errado = comprador sem acesso).
  const fixed = errors.email ? null : suggestEmail(values.email);
  return (
    <section className="ck-block" aria-labelledby="ck-h-customer">
      <div className="ck-block-head">
        <h2 id="ck-h-customer">Seus dados</h2>
        <p className="ck-sub">O acesso à compra chega no e-mail que você informar.</p>
      </div>
      <div className="ck-fields">
        <TextField
          id="ck-email" ref={register("email")} label="E-mail" type="email" inputMode="email" enterKeyHint="next" autoCapitalize="none" spellCheck={false}
          value={values.email} onValue={(v) => setValue("email", v)} onBlur={() => touch("email")} error={errors.email} ok={ok.email && !fixed}
          autoComplete="email" placeholder="voce@email.com"
        />
        {fixed && (
          <p className="ck-fix" role="status">
            Você quis dizer <strong>{fixed}</strong>?
            <button type="button" className="ck-link-btn" onClick={() => { setValue("email", fixed); if (confirmEmail && values.emailConfirm) setValue("emailConfirm", fixed); }}>Corrigir</button>
          </p>
        )}
        {confirmEmail && (
          <TextField
            id="ck-email-confirm" ref={register("emailConfirm")} label="Confirme o e-mail" type="email" inputMode="email" enterKeyHint="next" autoCapitalize="none" spellCheck={false}
            value={values.emailConfirm} onValue={(v) => setValue("emailConfirm", v)} onBlur={() => touch("emailConfirm")} error={errors.emailConfirm} ok={ok.emailConfirm}
            autoComplete="email" placeholder="Digite de novo"
          />
        )}
        <TextField
          id="ck-name" ref={register("name")} label="Nome completo" enterKeyHint="next"
          value={values.name} onValue={(v) => setValue("name", v)} onBlur={() => touch("name")} error={errors.name} ok={ok.name}
          autoComplete="name" placeholder="Como está no seu documento"
        />
        <div className="ck-cols-2">
          <TextField
            id="ck-document" ref={register("document")} label="CPF ou CNPJ" inputMode="numeric" enterKeyHint="next"
            value={values.document} onValue={(v) => setValue("document", v)} onBlur={() => touch("document")} error={errors.document} ok={ok.document}
            autoComplete="off" placeholder="000.000.000-00"
          />
          <TextField
            id="ck-phone" ref={register("phone")} label="WhatsApp (com DDD)" type="tel" inputMode="tel" enterKeyHint="done"
            value={values.phone} onValue={(v) => setValue("phone", v)} onBlur={() => touch("phone")} error={errors.phone} ok={ok.phone}
            autoComplete="tel" placeholder="(00) 00000-0000"
          />
        </div>
      </div>
    </section>
  );
}
