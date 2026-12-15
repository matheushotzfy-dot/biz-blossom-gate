/**
 * LandingPage — página pública da Vemprapay (identidade clara, a mesma do painel).
 * Apresentacional: sem consultas ao banco. Escrita como ficha do produto: o topo diz o que é, cinco capítulos seguem
 * o caminho de uma venda (cobrar, entregar, dividir, sacar, avisar) e cada um traz as regras e uma peça do painel.
 * Só afirma o que o produto faz hoje: nada de taxa de aprovação, prazo de saque ou número que o painel não prove.
 */
import { useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Seo } from "@/components/Seo";
import "@/components/landing-vp/landing.css";
import "@/components/landing-vp/premium.css";
import { SiteNav } from "@/components/landing-vp/SiteNav";
import { Sky, useDepthScroll } from "@/components/landing-vp/Depth";
import { HeroSection } from "@/components/landing-vp/HeroSection";
import { Chapters } from "@/components/landing-vp/Chapters";
import { AccountSection, SecuritySection } from "@/components/landing-vp/AccountAndSecurity";
import { AwardsShelf } from "@/components/landing-vp/AwardsShelf";
import { Closing, CompanySection, FAQ, FaqSection, SiteFooter } from "@/components/landing-vp/FaqAndFooter";

const FAQ_JSONLD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
};

export default function LandingPage() {
  const navigate = useNavigate();

  // O app interno trava o scroll no documento; a landing precisa dele liberado.
  useEffect(() => {
    document.documentElement.classList.add("vx-scroll");
    return () => document.documentElement.classList.remove("vx-scroll");
  }, []);

  useDepthScroll();

  const goSignup = useCallback(() => navigate("/auth?mode=signup"), [navigate]);
  const goLogin = useCallback(() => navigate("/auth"), [navigate]);

  return (
    <div id="topo" className="vp-site lp lp-world lp-on-green lp-premium min-h-dvh">
      <Sky />
      <Seo
        title="Vemprapay: gateway de pagamentos para produtos digitais"
        description="Checkout com Pix, cartão e boleto, área de membros, divisão com coprodutor e afiliado e saque por Pix. Sem mensalidade: a cobrança é por venda aprovada e por saque."
        path="/"
        jsonLd={FAQ_JSONLD}
      />
      <SiteNav onLogin={goLogin} onSignup={goSignup} />
      <main id="conteudo" tabIndex={-1} className="outline-none">
        <HeroSection onSignup={goSignup} onLogin={goLogin} />
        <Chapters />
        <AccountSection />
        <SecuritySection />
        <AwardsShelf />
        <FaqSection />
        <CompanySection />
        <Closing onSignup={goSignup} onLogin={goLogin} />
      </main>
      <SiteFooter />
    </div>
  );
}
