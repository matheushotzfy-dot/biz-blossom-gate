import { useRef, type ReactNode } from "react";
import { AlertCircle, Check, ImagePlus, Loader2, Lock, Minus, Package, Plus } from "lucide-react";
import { PRESET_COLORS, THEMES, THEME_COLORS, buttonLook, type Theme } from "./builderModel";
import type { SaveView } from "./useAutosave";

/** Bloco de ajuste: título, apoio e o controle. Separado do próximo por um fio. */
export function Group({ title, description, aside, children, id }: { title: string; description?: ReactNode; aside?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <section className="ckb-group" aria-labelledby={id}>
      <div className="ckb-group-head">
        <div>
          <h3 id={id}>{title}</h3>
          {description && <p>{description}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function SectionHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ckb-head">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

/* ───────── Estado do salvamento ───────── */

export function SaveBadge({ view, onRetry }: { view: SaveView; onRetry: () => void }) {
  const time = view.kind === "saved" && view.at ? view.at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className="ckb-save" data-kind={view.kind} role="status" aria-live="polite" title={time ? `Salvo às ${time}` : undefined}>
      {view.kind === "saving" && <><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> Salvando…</>}
      {view.kind === "saved" && <><Check aria-hidden strokeWidth={2.6} /> Tudo salvo</>}
      {view.kind === "invalid" && <><AlertCircle aria-hidden /> Corrija o campo marcado para salvar</>}
      {view.kind === "error" && (
        <>
          <AlertCircle aria-hidden /> <span>Não salvou</span>
          <button type="button" className="ckb-save-retry" onClick={onRetry}>Tentar de novo</button>
        </>
      )}
    </div>
  );
}

/* ───────── Tema ───────── */

export function ThemePicker({ value, color, onChange }: { value: Theme; color: string; onChange: (theme: Theme) => void }) {
  const look = buttonLook(color);
  return (
    <div role="radiogroup" aria-label="Tema da página" className="ckb-themes">
      {THEMES.map((t) => {
        const c = THEME_COLORS[t.key];
        const on = value === t.key;
        return (
          <button key={t.key} type="button" role="radio" aria-checked={on} onClick={() => onChange(t.key)} className="ckb-theme"
            onKeyDown={(e) => {
              if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
              e.preventDefault();
              const i = THEMES.findIndex((x) => x.key === value);
              const next = THEMES[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + THEMES.length) % THEMES.length];
              onChange(next.key);
              (e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=radio]")[THEMES.indexOf(next)])?.focus();
            }}
            tabIndex={on ? 0 : -1}>
            <span className="ckb-mini" aria-hidden style={{ background: c.page, border: `1px solid ${c.line}` }}>
              <i className="l1" style={{ background: c.text }} />
              <span className="card" style={{ background: c.card, border: `1px solid ${c.line}` }}>
                <i className="l2" style={{ background: c.muted }} />
                <i className="l2" style={{ background: c.muted, width: "70%" }} />
                <i className="btn" style={{ background: look.background }} />
              </span>
            </span>
            <span className="ckb-theme-name">{t.name}{on && <Check aria-hidden strokeWidth={3} />}</span>
            <span className="sr-only">{t.hint}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ───────── Cor do botão ───────── */

export function ColorPicker({ value, error, onChange }: { value: string; error: string | null; onChange: (hex: string) => void }) {
  const look = buttonLook(value);
  const current = value.trim().toLowerCase();
  return (
    <div>
      <div role="radiogroup" aria-label="Cores prontas" className="ckb-swatches">
        {PRESET_COLORS.map((c) => {
          const on = current === c.hex;
          const ink = buttonLook(c.hex).color;
          return (
            <button key={c.hex} type="button" role="radio" aria-checked={on} aria-label={c.name} title={c.name} onClick={() => onChange(c.hex)} className="ckb-swatch">
              <span style={{ background: c.hex, color: ink }}>{on && <Check aria-hidden strokeWidth={3} />}</span>
            </button>
          );
        })}
      </div>
      <div className="ckb-custom">
        <label className="ckb-picker" style={{ background: look.background }}>
          <span className="sr-only">Escolher outra cor</span>
          <input type="color" value={look.background} onChange={(e) => onChange(e.target.value)} />
        </label>
        <div className="ckb-hex">
          <input className="vp-field" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Código da cor" aria-invalid={!!error} aria-describedby={error ? "ckb-color-error" : undefined} maxLength={7} spellCheck={false} autoCapitalize="off" autoComplete="off" />
        </div>
        <span className="ckb-sample" style={look} aria-hidden><Lock /> Pagar com Pix</span>
      </div>
      {error && <p id="ckb-color-error" className="ckb-error">{error}</p>}
    </div>
  );
}

/* ───────── Minutos do cronômetro ───────── */

export function MinutesField({ value, error, onChange }: { value: string; error: string | null; onChange: (v: string) => void }) {
  const n = Number(value);
  const step = (d: number) => onChange(String(Math.min(60, Math.max(1, (Number.isFinite(n) && n > 0 ? Math.round(n) : 15) + d))));
  return (
    <div>
      <div className="ckb-stepper">
        <button type="button" onClick={() => step(-1)} aria-label="Um minuto a menos" disabled={n <= 1}><Minus aria-hidden /></button>
        <div className="ckb-min">
          <input className="vp-field" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 2))} aria-label="Minutos do cronômetro" aria-invalid={!!error} aria-describedby={error ? "ckb-timer-error" : undefined} />
        </div>
        <button type="button" onClick={() => step(1)} aria-label="Um minuto a mais" disabled={n >= 60}><Plus aria-hidden /></button>
        <span className="ckb-stepper-unit">minutos</span>
      </div>
      {error && <p id="ckb-timer-error" className="ckb-error">{error}</p>}
    </div>
  );
}

/* ───────── Banner ───────── */

export function BannerSlot({ kind, label, size, image, onFile, onClear }: {
  kind: "desktop" | "mobile"; label: string; size: string; image: string; onFile: (file: File) => void; onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const name = label.toLowerCase();
  return (
    <div>
      <div className="ckb-slot-label"><strong>{label}</strong><span>{size}</span></div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label={`Escolher a imagem do banner do ${name}`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
      {image ? (
        <>
          <div className="ckb-slot" data-kind={kind}><img src={image} alt={`Banner do ${name}`} /></div>
          <div className="ckb-slot-actions">
            <button type="button" className="vp-ghost" onClick={() => input.current?.click()}>Trocar imagem</button>
            <button type="button" className="vp-ghost" onClick={onClear}>Remover</button>
          </div>
        </>
      ) : (
        <button type="button" className="ckb-slot" data-kind={kind} onClick={() => input.current?.click()} aria-label={`Enviar banner do ${name}`}>
          <span><ImagePlus aria-hidden /> Enviar imagem</span>
        </button>
      )}
    </div>
  );
}

export function Thumb({ src }: { src: string | null | undefined }) {
  return <span className="ckb-thumb" aria-hidden>{src ? <img src={src} alt="" /> : <Package />}</span>;
}
