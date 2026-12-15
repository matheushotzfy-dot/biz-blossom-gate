import { Link } from "react-router-dom";
import { ACCOUNT_STEPS, COMPANY, PROOFS, SECURITY_POINTS, hasCompany } from "./landingData";

/** Da abertura da conta ao checkout recebendo. A numeração existe porque a ordem é real. */
export function AccountSection() {
  return (
    <section id="conta" className="lp-chapter lp-band" aria-labelledby="conta-t">
      <div className="lp-wrap">
        <div className="lp-head">
          <p className="lp-eyebrow">Comece pela sua conta</p>
          <h2 id="conta-t" className="lp-h2">Abertura da conta</h2>
          <p className="lp-body">Quatro etapas, nesta ordem. Produto e saque dependem da verificação de identidade aprovada.</p>
        </div>
        <ol className="lp-steps">
          {ACCOUNT_STEPS.map((s, i) => (
            <li key={s.t}>
              <span className="lp-n" aria-hidden="true">{i + 1}</span>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** O que dá para conferir sem criar conta. A empresa entra só quando os dados reais estiverem preenchidos. */
export function ProofStrip() {
  const company = hasCompany();
  return (
    <div className="lp-proofs" aria-labelledby="lp-proofs-title">
      <h3 id="lp-proofs-title">Para conferir sem criar conta</h3>
      <ul data-count={company ? 4 : 3}>
        {PROOFS.map((p) => (
          <li key={p.t}>
            <p>{p.t}</p>
            <p>{p.d}</p>
            <Link to={p.to} className="lp-link">{p.cta}</Link>
          </li>
        ))}
        {company && (
          <li>
            <p>Quem está por trás</p>
            <p>{COMPANY.legalName}, CNPJ {COMPANY.cnpj}{COMPANY.city ? `, ${COMPANY.city}` : ""}.</p>
            <a href="#empresa" className="lp-link">Ver os contatos</a>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Segurança: cada controle, como funciona e o lugar do painel onde se confere. */
export function SecuritySection() {
  return (
    <section id="seguranca" className="lp-chapter" aria-labelledby="seguranca-t">
      <div className="lp-wrap">
        <div className="lp-sheet lp-sh">
        <div className="lp-head">
          <p className="lp-eyebrow">Controle e transparência</p>
          <h2 id="seguranca-t" className="lp-h2">Segurança</h2>
          <p className="lp-body">Controles que o painel aplica em toda conta. A última coluna diz onde você vê cada um funcionando.</p>
        </div>
        <div className="lp-table" role="table" aria-label="Controles de segurança">
          <div role="row" className="lp-table-head">
            <span role="columnheader">Controle</span>
            <span role="columnheader">Como funciona</span>
            <span role="columnheader">Onde conferir</span>
          </div>
          {SECURITY_POINTS.map((s) => (
            <div role="row" key={s.t}>
              <span role="cell" className="lp-table-name">{s.t}</span>
              <span role="cell">{s.d}</span>
              <span role="cell" className="lp-table-where">{s.where}, {s.tab}</span>
            </div>
          ))}
        </div>
        <ProofStrip />
        </div>
      </div>
    </section>
  );
}
