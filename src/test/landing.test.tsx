import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { AFTER_SALE } from "@/components/landing-vp/HeroSection";
import { ACCOUNT_STEPS, AWARD_MARKS, CHAPTERS, FAQ, HERO_FACTS, NAV_LINKS, PROOFS, SALE, SECURITY_POINTS, hasCompany } from "@/components/landing-vp/landingData";
import { LANDING_VERIFY } from "@/components/landing-vp/CodePanel";
import { VERIFY_SNIPPET } from "@/components/integrations/SignatureGuide";
import { ALL_EVENTS } from "@/components/integrations/webhookMeta";
import { SiteNav } from "@/components/landing-vp/SiteNav";
import LandingPage from "@/pages/LandingPage";

const brl = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2 });

describe("dados da landing", () => {
  it("todas as perguntas têm resposta e nenhum texto promete número que o painel não prova", () => {
    expect(FAQ.length).toBeGreaterThanOrEqual(8);
    for (const f of FAQ) {
      expect(f.q.trim().endsWith("?")).toBe(true);
      expect(f.a.trim().length).toBeGreaterThan(30);
    }
    const all = JSON.stringify([FAQ, CHAPTERS, SECURITY_POINTS, ACCOUNT_STEPS, PROOFS, HERO_FACTS, AFTER_SALE]);
    for (const banned of ["75%", "24/7", "24h", "instantâneo", "exclusiv", "antifraude", "na hora em que paga", "imediat"]) {
      expect(all.toLowerCase()).not.toContain(banned.toLowerCase());
    }
  });

  it("não repete âncoras no menu", () => {
    const hrefs = NAV_LINKS.map((l) => l.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("o exemplo de venda fecha a conta", () => {
    expect(Math.round((SALE.price - SALE.fee) * 100) / 100).toBe(SALE.net);
    expect(Math.round(SALE.net * SALE.partnerPct) / 100).toBe(SALE.partner);
    expect(Math.round((SALE.net - SALE.partner) * 100) / 100).toBe(SALE.seller);
  });

  it("os limites escritos são os do produto", () => {
    const fact = (c: keyof typeof CHAPTERS, k: string) => (CHAPTERS[c].facts as readonly (readonly [string, string])[]).find(([name]) => name === k)?.[1] ?? "";
    expect(fact("hooks", "Tentativas")).toBe("Até 5 por entrega, esperando 10 s, 30 s, 2 min e 10 min.");
    expect(fact("hooks", "Assinatura")).toContain("HMAC-SHA256");
    expect(fact("hooks", "Endereços")).toContain("Até 10");
    expect(fact("checkout", "Order bumps")).toContain("Até 5");
    expect(fact("split", "Coprodutor")).toContain("De 1% a 99%");
    expect(fact("split", "Afiliado")).toContain("1% a 90%");
    expect(fact("members", "Aulas")).toContain("500 MB");
    expect(AWARD_MARKS).toHaveLength(7);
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

  it("os títulos dizem o assunto, sem slogan: nenhum termina em ponto e a lista é esta", () => {
    const { container } = renderPage();
    const titles = [...container.querySelectorAll("h1, h2")].map((h) => (h.textContent ?? "").replace(/^\d/, "").trim());
    expect(titles).toEqual([
      "Gateway de pagamentos para produtos digitais",
      "Checkout", "Área de membros", "Divisão da venda", "Saldo e saque", "Integrações",
      "Abertura da conta", "Segurança", "Premiações por faturamento", "Perguntas frequentes", "Conta grátis, sem mensalidade",
    ]);
    for (const t of titles) expect(/[.!]$/.test(t), t).toBe(false);
  });

  it("lista as perguntas em detalhes nativos, sem script", () => {
    const { container } = renderPage();
    expect(container.querySelectorAll(".lp-faq details")).toHaveLength(FAQ.length);
  });

  it("o rodapé aponta para as páginas legais e a documentação", () => {
    const { container } = renderPage();
    const foot = container.querySelector("footer")!;
    const hrefs = [...foot.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/termos-de-uso", "/politica-de-privacidade", "/documentacao", "/status", "#duvidas"]));
  });

  it("as sete peças de premiação têm texto alternativo e o marco de faturamento escrito", () => {
    const { container } = renderPage();
    const shelf = container.querySelector("#premiacoes")!;
    const imgs = [...shelf.querySelectorAll("img")];
    expect(imgs.length).toBe(7);
    for (const i of imgs) expect(i.alt.length).toBeGreaterThan(8);
    expect([...shelf.querySelectorAll("figcaption b")].map((b) => b.textContent)).toEqual([...AWARD_MARKS]);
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
  it("não usa imagem: mostra o registro de uma venda, com a conta fechada, e avisa que é exemplo", () => {
    const { container } = renderPage();
    const hero = container.querySelector(".lp-hero")!;
    expect(hero.querySelectorAll("img")).toHaveLength(0);
    const record = screen.getByRole("figure", { name: /registro de uma venda aprovada/i });
    expect(record.textContent).toContain("Exemplo");
    for (const v of [SALE.price, SALE.fee, SALE.partner, SALE.seller]) expect(record.textContent).toContain(`R$ ${brl(v)}`);
    expect(within(record).getAllByRole("listitem").map((li) => li.querySelector("b")?.textContent)).toEqual(AFTER_SALE.map((a) => a.what));
    // Nenhuma promessa de prazo no topo.
    expect(hero.textContent).not.toMatch(/segundo|minuto|na hora|instant/i);
  });

  it("as condições ficam numa faixa só", () => {
    renderPage();
    const facts = screen.getByLabelText("Condições da conta");
    expect([...facts.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(HERO_FACTS.map(([k]) => k));
    expect([...facts.querySelectorAll("dd")].map((d) => d.textContent)).toEqual(HERO_FACTS.map(([, v]) => v));
  });

  it("os dois botões do topo existem: abrir conta e entrar", () => {
    const { container } = renderPage();
    const hero = container.querySelector(".lp-hero")!;
    expect(within(hero as HTMLElement).getByRole("button", { name: "Abrir conta" })).toBeTruthy();
    expect(within(hero as HTMLElement).getByRole("button", { name: "Entrar" })).toBeTruthy();
  });
});

describe("capítulos", () => {
  it("seguem a ordem de uma venda e cada regra escrita aparece na página", () => {
    const { container } = renderPage();
    const ids = ["checkout", "membros", "divisao", "saque", "integracoes"];
    const sections = [...container.querySelectorAll("section.lp-chapter")].map((s) => s.id).filter((id) => ids.includes(id));
    expect(sections).toEqual(ids);
    ids.forEach((id, i) => expect(container.querySelector(`#${id} .lp-n`)?.textContent).toBe(String(i + 1)));
    for (const chapter of Object.values(CHAPTERS)) {
      for (const [k, v] of chapter.facts) {
        expect(container.textContent, k).toContain(k);
        expect(container.textContent, v).toContain(v);
      }
    }
    // Toda peça desenhada avisa que é exemplo.
    for (const piece of container.querySelectorAll(".lp-piece-card, .lp-code")) expect(piece.textContent).toContain("Exemplo");
  });

  it("a peça do checkout responde: forma de pagamento troca o botão e a oferta muda o total", () => {
    const { container } = renderPage();
    const ck = within(container.querySelector("#checkout") as HTMLElement);
    const piece = container.querySelector("#checkout .lp-ck")!;
    expect(piece.textContent).toContain("Pagar com Pix");
    expect(piece.textContent).toContain(`R$ ${brl(SALE.price + SALE.bump.price)}`);
    fireEvent.click(ck.getByRole("radio", { name: "Boleto" }));
    expect(ck.getByRole("radio", { name: "Boleto" }).getAttribute("aria-checked")).toBe("true");
    expect(piece.textContent).toContain("Gerar boleto");
    expect(piece.textContent).not.toContain("Pagar com Pix");
    const bump = ck.getByRole("checkbox", { name: new RegExp(SALE.bump.name) });
    fireEvent.click(bump);
    expect(bump.getAttribute("aria-checked")).toBe("false");
    expect(piece.querySelector(".lp-ck-total b")?.textContent).toBe(`R$ ${brl(SALE.price)}`);
    // Nada de valor de parcela (a regra de juros não está fechada).
    fireEvent.click(ck.getByRole("radio", { name: "Cartão" }));
    expect(piece.textContent).not.toMatch(/12x de/);
  });

  it("a divisão e o extrato usam o mesmo exemplo do topo", () => {
    const { container } = renderPage();
    for (const id of ["divisao", "saque"]) {
      const text = container.querySelector(`#${id}`)!.textContent ?? "";
      for (const v of [SALE.price, SALE.fee, SALE.partner]) expect(text, `${id} ${v}`).toContain(`R$ ${brl(v)}`);
    }
    expect(container.querySelector("#divisao")!.textContent).toContain(`R$ ${brl(SALE.seller)}`);
  });

  it("integrações mostram o que chega, como conferir e os eventos do produto", () => {
    const { container } = renderPage();
    const hooks = container.querySelector("#integracoes") as HTMLElement;
    const tabs = within(hooks).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["O que chega", "Como conferir"]);
    const shown = () => [...hooks.querySelectorAll('[role="tabpanel"]')].filter((p) => !(p as HTMLElement).hidden);
    expect(shown()[0].textContent).toContain("X-Venxpay-Signature");
    fireEvent.click(tabs[1]);
    expect(shown()).toHaveLength(1);
    expect(shown()[0].textContent).toContain("timingSafeEqual");
    expect(LANDING_VERIFY).toBe(VERIFY_SNIPPET);
    for (const key of ALL_EVENTS) expect(hooks.textContent).toContain(key);
    expect(within(hooks).getByRole("heading", { level: 3 }).textContent).toBe(`${ALL_EVENTS.length} eventos`);
    expect(hooks.textContent).not.toMatch(/mesmo instante|na hora/);
    expect(within(hooks).getByRole("link", { name: "Ler a documentação" }).getAttribute("href")).toBe("/documentacao");
  });
});

describe("conta e segurança", () => {
  it("a abertura da conta tem as quatro etapas na ordem real", () => {
    const { container } = renderPage();
    const steps = [...container.querySelectorAll("#conta .lp-steps li")];
    expect(steps.map((li) => li.querySelector("h3")?.textContent)).toEqual(["Cadastro", "Documentos", "Aprovação", "Produto revisado"]);
    expect(steps.map((li) => li.querySelector(".lp-n")?.textContent)).toEqual(["1", "2", "3", "4"]);
  });

  it("cada controle de segurança diz onde se confere", () => {
    renderPage();
    const table = screen.getByRole("table", { name: "Controles de segurança" });
    expect(within(table).getAllByRole("row")).toHaveLength(SECURITY_POINTS.length + 1);
    for (const p of SECURITY_POINTS) {
      expect(table.textContent).toContain(p.t);
      expect(table.textContent).toContain(`${p.where}, ${p.tab}`);
    }
  });

  it("as provas levam a páginas públicas que existem", () => {
    const { container } = renderPage();
    const strip = container.querySelector(".lp-proofs") as HTMLElement;
    for (const p of PROOFS) {
      expect(within(strip).getByRole("link", { name: p.cta }).getAttribute("href")).toBe(p.to);
    }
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
