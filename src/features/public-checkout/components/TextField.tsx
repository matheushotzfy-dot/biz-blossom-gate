import { Check } from "lucide-react";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "id"> {
  id: string;
  label: ReactNode;
  optional?: boolean;
  error?: string;
  hint?: string;
  /** Campo já visitado e válido: mostra o visto verde (retorno de que está certo, não só de que está errado). */
  ok?: boolean;
  onValue: (value: string) => void;
  trailing?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { id, label, optional, error, hint, ok, onValue, trailing, className, ...rest },
  ref,
) {
  const message = error || hint;
  const mark = trailing ?? (ok && !error ? <Check className="ck-ok-mark" size={18} strokeWidth={2.5} aria-hidden="true" /> : null);
  return (
    <div className="ck-field">
      <label className="ck-label" htmlFor={id}>
        {label}
        {optional && <span className="ck-opt"> (opcional)</span>}
      </label>
      <div className="ck-inbox" data-trail={mark ? "true" : undefined}>
        <input
          ref={ref}
          id={id}
          className={`ck-input${className ? ` ${className}` : ""}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? `${id}-msg` : undefined}
          onChange={(event) => onValue(event.target.value)}
          {...rest}
        />
        {mark}
      </div>
      {message && (
        <p id={`${id}-msg`} className="ck-msg" data-tone={error ? "error" : undefined}>
          {message}
        </p>
      )}
    </div>
  );
});
