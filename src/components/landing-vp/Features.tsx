import { FileSpreadsheet, Link2, Palette, Plug, Search, Target, TicketPercent, Users, type LucideIcon } from "lucide-react";
import { SELL_FEATURES, SPEC_SHEET } from "./landingData";
import { Tight } from "./Tight";

const ICONS: Record<string, LucideIcon> = {
  "Links de pagamento": Link2,
  "Checkout com a sua cara": Palette,
  "Cupons de desconto": TicketPercent,
  "Afiliados e coprodução": Users,
  "Pixels por produto": Target,
  "Apps conectados": Plug,
  "Relatórios que saem do painel": FileSpreadsheet,
  "Busca em qualquer tela": Search,
};

/** Ferramentas que já vêm na conta. Cada uma existe hoje no painel. */
export function FeaturesSection() {
  return (
    <section id="recursos" className="lp-section">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-head">
          <h2 className="lp-h2 max-w-[13ch] text-foreground"><Tight>Tudo o que vem na conta.</Tight></h2>
          <p className="lp-lead">Nada para instalar: estas ferramentas já estão no painel no dia em que você abre a conta.</p>
        </div>
        <ul className="lp-features">
          {SELL_FEATURES.map((f) => {
            const Icon = ICONS[f.t] ?? Link2;
            return (
              <li key={f.t}>
                <Icon aria-hidden="true" />
                <h3>{f.t}</h3>
                <p>{f.d}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** Ficha técnica: os limites e as regras do produto, em tabela, como numa folha de especificação. */
export function SpecSection() {
  return (
    <section id="ficha" className="lp-section lp-mist">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <div className="lp-head">
          <h2 className="lp-h2 max-w-[12ch] text-foreground"><Tight>Ficha técnica.</Tight></h2>
          <p className="lp-lead">Os limites e as regras do produto, como estão hoje. São os mesmos que o painel aplica na sua conta.</p>
        </div>
        <div className="lp-spec">
          {SPEC_SHEET.map((group) => (
            <div key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.rows.map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
