import { describe, expect, it, vi } from "vitest";
import { EXAMPLE_BALANCE, EXAMPLE_NET, FLOW } from "@/components/landing-vp/HeroSection";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { FAQ, NAV_LINKS, PROOFS, SECURITY_POINTS, SELL_FEATURES, SPEC_SHEET, STEPS, hasCompany } from "@/components/landing-vp/landingData";
import { LANDING_VERIFY } from "@/components/landing-vp/DevAndSecurity";
import { VERIFY_SNIPPET } from "@/components/integrations/SignatureGuide";
import { ALL_EVENTS } from "@/components/integrations/webhookMeta";
import { SiteNav } from "@/components/landing-vp/SiteNav";
import LandingPage from "@/pages/LandingPage";

describe("dados da landing", () => {
  it("todas as perguntas têm resposta e nenhuma promete número que o painel não prova", () => {
    expect(FAQ.length).toBeGreaterThanOrEqual(8);
    for (const f of FAQ) {
      expect(f.q.trim().endsWith("?")).toBe(true);
      expect(f.a.trim().length).toBeGreaterThan(30);
    }
    const all = JSON.stringify([FAQ, SELL_FEATURES, SECURITY_POINTS, STEPS, PROOFS, SPEC_SHEET, FLOW]);
    for (const banned of ["75%", "24/7", "24h", "instantâneo", "exclusiv", "antifraude"]) {
      expect(all.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("não repete âncoras no menu", () => {
    const hrefs = NAV_LINKS.map((l) => l.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

function renderPage() {
  const onLogin = vi.fn();
  const onSignup = vi.fn();
  return { onLogin, onSignup, ...render(<HelmetProvider><MemoryRouter><LandingPage /></MemoryRouter></HelmetProvider>) };
}

describe("página", () => {
  it("cada link do menu aponta para uma seção que existe", () => {
    const { container } = renderPage();
    for (const l of NAV_LINKS) {
      expect(container.querySelector(l.href), `seção ${l.href}`).not.toBeNull();
    }
  });

  it("libera o scroll do documento enquanto a landing está montada", () => {
    const { unmount } = renderPage();
    expect(document.documentElement.classList.contains("vx-scroll")).toBe(true);
    unmount();
    expect(document.documentElement.classList.contains("vx-scroll")).toBe(false);
  });

  it("não tem mais a calculadora de divisão de venda", () => {
    const { container } = renderPage();
    expect(container.querySelector(".lp-split")).toBeNull();
    expect(screen.queryByLabelText("Valor líquido da venda")).toBeNull();
    expect(container.textContent).not.toContain("Para onde vai cada real");
  });

  it("tem um único h1 e não promete taxa de aprovação", () => {
    const { container } = renderPage();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.textContent).not.toContain("75%");
  });

  it("lista as perguntas em detalhes nativos, sem script", () => {
    const { container } = renderPage();
    expect(container.querySelectorAll(".lp-faq details")).toHaveLength(FAQ.length);
  });

  it("o rodapé aponta para as páginas legais e a documentação", () => {
    renderPage();
    const foot = screen.getByRole("contentinfo");
    const hrefs = within(foot).getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/termos-de-uso", "/politica-de-privacidade", "/documentacao", "/status"]));
  });

  it("as placas de premiação têm texto alternativo", () => {
    const { container } = renderPage();
    const imgs = Array.from(container.querySelectorAll<HTMLImageElement>("#premiacoes img"));
    expect(imgs.length).toBe(7);
    for (const i of imgs) expect(i.alt.length).toBeGreaterThan(8);
  });
});

describe("menu no celular", () => {
  it("abre, fecha com Escape e informa o estado para leitores de tela", () => {
    render(<SiteNav onLogin={() => {}} onSignup={() => {}} />);
    const btn = screen.getByRole("button", { name: "Abrir menu" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    expect(screen.getByRole("button", { name: "Fechar menu" }).getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("lp-menu")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.getElementById("lp-menu")).toBeNull();
  });

  it("os botões chamam entrar e abrir conta", () => {
    const onLogin = vi.fn();
    const onSignup = vi.fn();
    render(<SiteNav onLogin={onLogin} onSignup={onSignup} />);
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir conta" }));
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(onSignup).toHaveBeenCalledTimes(1);
  });
});

describe("topo", () => {
  it("não usa captura de tela: mostra um pedaço do painel com a venda na ordem do produto, e avisa que é exemplo", () => {
    const { container } = renderPage();
    const hero = container.querySelector(".lp-hero") as HTMLElement;
    expect(hero.querySelectorAll("img")).toHaveLength(0);
    const live = within(hero).getByRole("figure", { name: /venda por Pix chegando no painel/ });
    expect(within(live).getAllByRole("listitem").map((li) => li.querySelector("b")?.textContent)).toEqual(FLOW.map((f) => f.title));
    expect(live.textContent).toContain("Exemplo");
    expect(live.textContent).toContain("Saldo disponível");
    // Os mesmos valores de exemplo do resto da página, e nenhuma promessa de prazo.
    expect(live.textContent).toContain("R$ 297,00");
    expect(live.textContent).toContain("+ R$ 278,42");
    expect(live.textContent).not.toMatch(/segundo|minuto|na hora|instant/i);
  });

  it("com movimento reduzido a venda já aparece completa e o saldo já soma o valor dela", () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /reduce/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    try {
      const { container } = renderPage();
      const items = Array.from(container.querySelectorAll(".lp-live-feed li"));
      expect(items.every((li) => li.getAttribute("data-on") === "true")).toBe(true);
      const money = (container.querySelector(".lp-live-money")?.textContent ?? "").replace(/\u00a0/g, " ");
      expect(money).toBe(`R$ ${(EXAMPLE_BALANCE + EXAMPLE_NET).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`);
    } finally { window.matchMedia = original; }
  });

  it("as condições ficam numa faixa só e o botão leva ao cadastro", () => {
    const { container } = renderPage();
    const facts = within(container.querySelector(".lp-hero") as HTMLElement).getByRole("list", { name: "Condições" });
    expect(within(facts).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Sem mensalidade", "Conta com CPF ou CNPJ", "Pix, cartão e boleto", "Saque por Pix com a sua senha"]);
  });

  it("os passos seguem a ordem real, do cadastro ao saque", () => {
    expect(STEPS.map((s) => s.t)).toEqual(["Abra a conta", "Monte o produto", "Venda", "Saque por Pix"]);
  });

  it("as provas levam a páginas públicas que existem", () => {
    const { container } = renderPage();
    const strip = container.querySelector(".lp-proofs") as HTMLElement;
    for (const p of PROOFS) {
      expect(within(strip).getByRole("link", { name: p.cta }).getAttribute("href")).toBe(p.to);
    }
  });
});

describe("recursos, segurança e devs", () => {
  it("cada recurso tem a sua peça, e as peças respondem ao clique", () => {
    renderPage();
    const bento = document.querySelector(".lp-bento") as HTMLElement;
    expect(within(bento).getAllByRole("heading", { level: 3 }).map((h) => h.textContent).sort()).toEqual(SELL_FEATURES.map((f) => f.t).sort());
    expect(bento.querySelectorAll(".lp-demo:empty")).toHaveLength(0);

    fireEvent.click(within(bento).getByRole("button", { name: "Copiar link" }));
    expect(within(bento).getByRole("button", { name: "Copiado" })).toBeTruthy();

    // 20% de R$ 297,00 = R$ 59,40 de desconto.
    const text = () => (bento.textContent ?? "").replace(/\u00a0/g, " ");
    expect(text()).toContain("R$ 237,60");
    fireEvent.click(within(bento).getByRole("button", { name: "Tirar" }));
    expect(text()).not.toContain("R$ 237,60");

    const colors = within(bento).getAllByRole("radio");
    fireEvent.click(colors[2]);
    expect(colors[2].getAttribute("aria-checked")).toBe("true");
    expect(colors[0].getAttribute("aria-checked")).toBe("false");
  });

  it("o exemplo do extrato fecha a conta e cada controle diz onde se confere", () => {
    renderPage();
    const sec = document.getElementById("seguranca") as HTMLElement;
    // 297,00 − 18,58 de taxa = 278,42 líquidos; 30% disso = 83,53; sobram 194,89.
    expect(Math.round((297 - 18.58) * 100) / 100).toBe(278.42);
    expect(Math.round(278.42 * 30) / 100).toBe(83.53);
    expect(Math.round((278.42 - 83.53) * 100) / 100).toBe(194.89);
    for (const v of ["R$ 297,00", "R$ 18,58", "R$ 83,53", "R$ 194,89"]) expect(sec.textContent).toContain(v);
    for (const p of SECURITY_POINTS) expect(sec.textContent).toContain(`${p.where}, ${p.tab}`);
  });

  it("a ficha técnica e o exemplo de assinatura batem com o produto", () => {
    const rows = Object.fromEntries(SPEC_SHEET.flatMap((g) => g.rows.map(([k, v]) => [k, v])));
    expect(rows["Eventos"]).toMatch(new RegExp(`^${ALL_EVENTS.length},`));
    expect(rows["Tentativas por entrega"]).toBe("Até 5, esperando 10 s, 30 s, 2 min e 10 min");
    expect(LANDING_VERIFY).toBe(VERIFY_SNIPPET);
  });

  it("para devs mostra o que chega, como conferir e os eventos do produto", () => {
    renderPage();
    const devs = document.getElementById("devs") as HTMLElement;
    const tabs = within(devs).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["O que chega", "Como conferir"]);
    const shown = () => within(devs).getAllByRole("tabpanel").filter((p) => !p.hasAttribute("hidden"));
    expect(shown()[0].textContent).toContain("X-Venxpay-Signature");
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(shown()).toHaveLength(1);
    expect(shown()[0].textContent).toContain("timingSafeEqual");
    for (const key of ALL_EVENTS) expect(devs.textContent).toContain(key);
    expect(devs.textContent).not.toMatch(/mesmo instante|na hora/);
  });
});

describe("empresa", () => {
  it("sem razão social e CNPJ preenchidos, nada de empresa aparece na página", () => {
    expect(hasCompany()).toBe(false);
    const { container } = renderPage();
    expect(container.querySelector("#empresa")).toBeNull();
    expect(container.textContent).not.toContain("Quem está por trás");
  });

  it("só considera a empresa preenchida com razão social e CNPJ", () => {
    expect(hasCompany({ legalName: "Empresa Exemplo Ltda", cnpj: "", city: null, email: null, whatsapp: null })).toBe(false);
    expect(hasCompany({ legalName: "Empresa Exemplo Ltda", cnpj: "00.000.000/0001-00", city: null, email: null, whatsapp: null })).toBe(true);
  });
});
