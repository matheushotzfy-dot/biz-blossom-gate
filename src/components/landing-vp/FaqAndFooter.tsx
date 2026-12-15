import { Link } from "react-router-dom";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { openCookieSettings } from "@/components/CookieConsent";
import { COMPANY, FAQ, NAV_LINKS, hasCompany } from "./landingData";

export { FAQ };

export function FaqSection() {
  return (
    <section id="duvidas" className="lp-chapter" aria-labelledby="duvidas-t">
      <div className="lp-wrap lp-faq-grid">
        <div>
          <p className="lp-eyebrow">Antes de começar</p>
          <h2 id="duvidas-t" className="lp-h2">Perguntas frequentes</h2>
          <p className="lp-body">O que não estiver aqui, a equipe responde por chamado, dentro do painel.</p>
        </div>
        <div className="lp-faq">
          {FAQ.map((f, i) => (
            <details key={f.q} name="lp-faq" open={i === 0}>
              <summary>{f.q}<i aria-hidden /></summary>
              <div>{f.a}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Quem está por trás e como falar com a gente. Só aparece com razão social e CNPJ preenchidos em `COMPANY`. */
export function CompanySection() {
  if (!hasCompany()) return null;
  const phone = COMPANY.whatsapp?.replace(/\D/g, "") ?? "";
  return (
    <section id="empresa" className="lp-company-wrap">
      <div className="lp-wrap">
        <div className="lp-company">
          <div>
            <h2 className="lp-h2">Quem está por trás</h2>
            <p className="lp-body">
              A Vemprapay é operada pela {COMPANY.legalName}. Os dados abaixo são os mesmos dos termos de uso.
            </p>
          </div>
          <dl className="lp-company-data">
            <div><dt>Razão social</dt><dd>{COMPANY.legalName}</dd></div>
            <div><dt>CNPJ</dt><dd className="tabular-nums">{COMPANY.cnpj}</dd></div>
            {COMPANY.city && <div><dt>Cidade</dt><dd>{COMPANY.city}</dd></div>}
            {COMPANY.email && <div><dt>E-mail</dt><dd><a className="lp-link" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a></dd></div>}
            {phone.length >= 10 && <div><dt>WhatsApp</dt><dd><a className="lp-link" href={`https://wa.me/55${phone}`} target="_blank" rel="noopener noreferrer">{COMPANY.whatsapp}</a></dd></div>}
          </dl>
        </div>
      </div>
    </section>
  );
}

export function Closing({ onSignup, onLogin }: { onSignup: () => void; onLogin: () => void }) {
  return (
    <section id="comecar" className="lp-closing" aria-labelledby="comecar-t">
      <div className="lp-wrap lp-closing-grid">
        <div>
          <p className="lp-eyebrow">Vemprapay</p>
          <h2 id="comecar-t" className="lp-h2">Conta grátis, sem mensalidade</h2>
          <p className="lp-body">
            O cadastro leva poucos minutos. Criar produto e sacar dependem da verificação de identidade, e cada
            produto novo passa por uma revisão antes de o checkout aceitar pagamentos.
          </p>
        </div>
        <div className="lp-actions">
          <button type="button" onClick={onSignup} className="lp-btn lp-btn-lg">Abrir conta</button>
          <button type="button" onClick={onLogin} className="lp-btn lp-btn-ghost lp-btn-lg">Já tenho conta</button>
        </div>
      </div>
    </section>
  );
}

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="lp-foot">
      <div className="lp-wrap">
        <div className="grid grid-cols-2 gap-x-8 gap-y-12 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="col-span-2 lg:col-span-1">
            <a href="#topo" className="inline-flex items-center gap-2.5 no-underline" aria-label="Vemprapay, voltar ao topo">
              <VenxpayLogo size={30} />
              <span className="lp-wordmark text-[18px]">vempra<b>pay</b></span>
            </a>
            <p className="mt-4 max-w-[19rem] text-[14.5px] leading-relaxed text-muted-foreground">Gateway de pagamentos para produtos digitais.</p>
          </div>
          <nav aria-label="Seções" className="flex flex-col gap-3">
            <p className="text-[14px] font-extrabold text-foreground">Na página</p>
            {NAV_LINKS.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}
            <a href="#duvidas">Perguntas frequentes</a>
          </nav>
          <nav aria-label="Ajuda" className="flex flex-col gap-3">
            <p className="text-[14px] font-extrabold text-foreground">Ajuda</p>
            <Link to="/documentacao">Documentação</Link>
            <Link to="/status">Status da plataforma</Link>
            <Link to="/auth">Entrar no painel</Link>
          </nav>
          <nav aria-label="Legal" className="flex flex-col gap-3">
            <p className="text-[14px] font-extrabold text-foreground">Legal</p>
            <Link to="/termos-de-uso">Termos de uso</Link>
            <Link to="/politica-de-privacidade">Política de privacidade</Link>
            <button type="button" className="lp-foot-btn" onClick={openCookieSettings}>Preferências de cookies</button>
          </nav>
        </div>
        <p className="lp-foot-legal">
          © {year} Vemprapay. Todos os direitos reservados.
          {hasCompany() && <> {COMPANY.legalName}, CNPJ {COMPANY.cnpj}{COMPANY.city ? `, ${COMPANY.city}` : ""}.</>}
        </p>
      </div>
    </footer>
  );
}
