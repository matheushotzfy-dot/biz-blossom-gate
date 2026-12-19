import { describe, expect, it } from "vitest";
import {
  ALL_METHODS, changedPayload, defaultMethods, formFromRow, imageExtension, imageProblem, isHttpsAddress, isWebAddress, joinLabels,
  maskPrice, missingForReview, missingForReviewOf, offerChargePrice, offerLinkFor, offerSlug, offerTarget, payloadFromForm, productErrorMessage, reviewChecklist, saveIssues, validateQuick,
  type Product, type ProductForm,
} from "@/features/product-create/productRules";
import { getEffectiveStatus, productStage } from "@/components/products/productPresentation";
import { toggleAction } from "@/components/products/ProductActionsMenu";

const row = (over: Partial<Product> = {}): Product => ({
  id: "p1", user_id: "u1", name: "Formação em marketing", description: "Do zero ao primeiro cliente, com aulas gravadas e encontros ao vivo.", price: 297,
  status: "draft", image_url: "https://cdn.test/capa.png", page_url: "https://formacao.com", display_name: "Ana Ribeiro", support_email: "suporte@formacao.com", support_phone: "(44) 99999-0000",
  delivery_type: "link", checkout_url: "https://app.test/pay/ab12cd34", checkout_pix_enabled: true, checkout_credit_card_enabled: true, checkout_boleto_enabled: false,
  checkout_email_confirm: true, checkout_address_required: false, upsell_enabled: false, upsell_type: "none", upsell_name: null, upsell_price: null, upsell_discount: 30, upsell_url: null,
  downsell_enabled: false, downsell_url: null, downsell_price: null, email_timing: "immediate", rejection_reason: null, deleted_at: null,
  affiliate_enabled: true, affiliate_commission: 40, co_production_enabled: true, co_producer_email: "socio@x.com", co_production_split: 30,
  checkout_button_color: "#2563eb", checkout_timer_enabled: true, checkout_timer_minutes: 10, checkout_theme: "dark",
  ...over,
} as Product);
const form = (over: Partial<ProductForm> = {}): ProductForm => ({ ...formFromRow(row()), ...over });

describe("criação rápida", () => {
  it("pede nome, valor e descrição; a foto não entra na conta", () => {
    expect(validateQuick({ name: "", description: "", price: "" })).toEqual({ name: "Dê um nome ao produto.", price: "Informe o valor.", description: "Descreva o que o comprador recebe." });
    expect(validateQuick({ name: "Curso", description: "x".repeat(50), price: "97,00" })).toEqual({});
  });

  it("repete os limites do banco: nome de 2 letras, de R$ 1,00 a R$ 99.999,99, descrição com 50", () => {
    expect(validateQuick({ name: "A", description: "x".repeat(49), price: "0,99" })).toEqual({
      name: "O nome precisa de pelo menos 2 letras.", price: "O valor mínimo é R$ 1,00.", description: "Escreva mais 1 caractere. O mínimo é 50.",
    });
    expect(validateQuick({ name: "Curso", description: "x".repeat(50), price: "100.000,00" }).price).toBe("O valor máximo é R$ 99.999,99.");
    expect(validateQuick({ name: "Curso", description: "x".repeat(50), price: "99.999,99" })).toEqual({});
  });

  it("a máscara do valor aceita só números e para em 8 dígitos", () => {
    expect(maskPrice("29700")).toBe("297,00");
    expect(maskPrice("R$ 1.997,00abc")).toBe("1.997,00");
    expect(maskPrice("123456789012")).toBe("123.456,78");
  });

  it("produto novo liga só o que a conta pode usar, e nunca o boleto sozinho", () => {
    expect(defaultMethods(ALL_METHODS)).toEqual({ checkout_pix_enabled: true, checkout_credit_card_enabled: true, checkout_boleto_enabled: false });
    expect(defaultMethods({ pix: true, card: false, boleto: true })).toEqual({ checkout_pix_enabled: true, checkout_credit_card_enabled: false, checkout_boleto_enabled: false });
  });
});

describe("foto do produto", () => {
  it("a extensão vem do tipo do arquivo, não do nome", () => {
    expect(imageExtension({ type: "image/jpeg" })).toBe("jpg");
    expect(imageExtension({ type: "image/webp" })).toBe("webp");
    expect(imageExtension({ type: "image/svg+xml" })).toBeNull();
  });

  it("recusa tipo que o storage não aceita e arquivo acima de 5 MB", () => {
    expect(imageProblem({ type: "image/svg+xml", size: 10 })).toMatch(/JPG, PNG, WebP ou GIF/);
    expect(imageProblem({ type: "image/png", size: 5 * 1024 * 1024 + 1 })).toMatch(/5 MB/);
    expect(imageProblem({ type: "image/png", size: 5 * 1024 * 1024 })).toBeNull();
  });
});

describe("endereços", () => {
  it("página de vendas aceita sem https e recusa o que o banco recusaria", () => {
    expect(isWebAddress("seuproduto.com")).toBe(true);
    expect(isWebAddress("https://loja.com.br/oferta?x=1")).toBe(true);
    expect(isWebAddress("meu site.com")).toBe(false);
    expect(isWebAddress('loja.com/"x"')).toBe(false);
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("semponto")).toBe(false);
  });

  it("link de oferta só com https", () => {
    expect(isHttpsAddress("https://loja.com/pay/abc")).toBe(true);
    expect(isHttpsAddress("http://loja.com/pay/abc")).toBe(false);
    expect(isHttpsAddress("https://loja.com/pay abc")).toBe(false);
    expect(isHttpsAddress("loja.com")).toBe(false);
  });
});

describe("salvar no editor", () => {
  it("sem mudança não há nada para gravar", () => {
    expect(changedPayload(form(), form())).toEqual({});
  });

  it("manda só as colunas que mudaram e nunca as de afiliados, coprodução ou aparência do checkout", () => {
    const patch = changedPayload(form(), form({ price: "397,00", pageUrl: "novo-site.com" }));
    expect(patch).toEqual({ price: 397, page_url: "https://novo-site.com" });
    const all = Object.keys(payloadFromForm(form()));
    for (const column of ["affiliate_enabled", "affiliate_commission", "co_production_enabled", "co_producer_email", "co_production_split", "checkout_button_color", "checkout_timer_minutes", "checkout_theme", "status"]) {
      expect(all).not.toContain(column);
    }
  });

  it("forma de pagamento bloqueada na conta nunca vai ligada", () => {
    const patch = changedPayload(form(), form({ boleto: true, card: true }), { pix: true, card: false, boleto: false });
    expect(patch).toEqual({ checkout_credit_card_enabled: false });
  });

  it("rascunho pode ser salvo incompleto: só nome e valor são obrigatórios", () => {
    const empty = form({ description: "", pageUrl: "", displayName: "", supportEmail: "", supportPhone: "", imageUrl: null });
    expect(saveIssues(empty)).toEqual([]);
    expect(saveIssues(form({ name: " ", price: "" })).map((issue) => issue.field)).toEqual(["name", "price"]);
  });

  it("campo preenchido errado impede salvar e aponta a etapa", () => {
    const issues = saveIssues(form({ supportEmail: "sem-arroba", supportPhone: "(44) 9999", pageUrl: "meu site" }));
    expect(issues.map((issue) => [issue.field, issue.step])).toEqual([["pageUrl", "produto"], ["supportEmail", "produto"], ["supportPhone", "produto"]]);
  });

  it("oferta ligada exige link https; desconto vai de 0 a 90", () => {
    expect(saveIssues(form({ upsellEnabled: true, upsellType: "popup" })).map((issue) => issue.field)).toEqual(["upsellUrl"]);
    expect(saveIssues(form({ upsellEnabled: true, upsellType: "page", upsellUrl: "http://loja.com" }))[0].message).toMatch(/https/);
    expect(saveIssues(form({ upsellEnabled: true, upsellType: "popup", upsellUrl: "https://loja.com/pay/x", upsellDiscount: "95" })).map((issue) => issue.field)).toEqual(["upsellDiscount"]);
    expect(saveIssues(form({ upsellEnabled: true, upsellType: "popup", upsellUrl: "https://loja.com/pay/x", downsellEnabled: true })).map((issue) => issue.field)).toEqual(["downsellUrl"]);
  });

  it("valor e desconto do upsell persistem como número (0 de desconto continua 0)", () => {
    const payload = payloadFromForm(form({ upsellPrice: "1.234,56", upsellDiscount: "0", downsellPrice: "" }));
    expect(payload.upsell_price).toBe(1234.56);
    expect(payload.upsell_discount).toBe(0);
    expect(payload.downsell_price).toBeNull();
  });
});

describe("o que falta para a análise", () => {
  it("produto completo não tem pendência", () => {
    expect(missingForReviewOf(row())).toEqual([]);
  });

  it("o que a criação rápida não pede aparece como pendência", () => {
    const quick = row({ image_url: null, page_url: null, display_name: null, support_email: null, support_phone: null });
    expect(missingForReviewOf(quick).map((item) => item.key)).toEqual(["cover", "page", "producer", "support"]);
    expect(joinLabels(missingForReviewOf(quick).map((item) => item.label))).toBe("foto do produto, página de vendas, nome do produtor e contato de suporte");
  });

  it("foto escolhida e ainda não enviada já conta; suporte precisa de e-mail e telefone", () => {
    const f = form({ imageUrl: null, supportPhone: "" });
    expect(missingForReview(reviewChecklist(f, true)).map((item) => [item.key, item.field])).toEqual([["support", "supportPhone"]]);
  });

  it("sem forma de pagamento ligada (ou liberada) o produto não vai para a análise", () => {
    expect(missingForReview(reviewChecklist(form({ pix: false, card: false }), true)).map((item) => item.key)).toEqual(["methods"]);
    expect(missingForReview(reviewChecklist(form(), true, { pix: false, card: false, boleto: false })).map((item) => item.key)).toEqual(["methods"]);
  });
});

describe("recusas do banco viram texto que dá para entender", () => {
  const fallback = "Não foi possível criar o produto. Tente de novo.";
  it.each([
    ["KYC pendente — aguarde a aprovação para criar produtos", /conta ainda não foi aprovada/],
    ["Conta congelada — criação de produtos suspensa", /congelada/],
    ["rate_limit_exceeded: máximo de 30 produtos por minuto.", /Espere um minuto/],
    ["Boleto não está liberado para esta conta", /Boleto não está liberado para esta conta\. Desligue/],
    ['new row violates check constraint "products_page_url_http_chk"', /endereços não é válido/],
    ["A equipe desativou este produto. Envie para revisão para ele voltar ao ar.", /^A equipe desativou/],
  ])("%s", (message, expected) => {
    expect(productErrorMessage({ message }, fallback)).toMatch(expected);
  });
  it("o que não reconhecemos cai no texto padrão", () => {
    expect(productErrorMessage({ message: "algo estranho" }, fallback)).toBe(fallback);
    expect(productErrorMessage(null, fallback)).toBe(fallback);
  });
});

describe("situação mostrada", () => {
  it("é sempre a do banco: produto ativo sem foto continua ativo", () => {
    expect(getEffectiveStatus(row({ status: "active", image_url: null, description: null }))).toBe("active");
    expect(productStage(row({ status: "active", image_url: null }))).toBe("live");
  });

  it("inativo com motivo da equipe é 'desativado pela equipe' e não tem reativar", () => {
    const held = row({ status: "inactive", rejection_reason: "Página promete resultado garantido." });
    expect(productStage(held)).toBe("held");
    expect(toggleAction(held)).toBeNull();
    expect(productStage(row({ status: "inactive" }))).toBe("paused");
    expect(toggleAction(row({ status: "inactive" }))).toBe("resume");
  });
});

describe("oferta depois da compra com um produto do vendedor", () => {
  const mine = [
    { id: "p1", checkout_url: "https://app.test/pay/ab12cd34" },
    { id: "p2", checkout_url: "https://outro-dominio.com/pay/mentoria9" },
    { id: "p3", checkout_url: "/checkout/ebook_01" },
    { id: "p4", checkout_url: "https://app.test/produto/solto" },
  ];

  it("reconhece só /pay/<código> e /checkout/<código> em https, como o servidor", () => {
    expect(offerSlug("https://vemprapay.com/pay/mentoria9")).toBe("mentoria9");
    expect(offerSlug("https://vemprapay.com/checkout/ebook_01/?utm_source=x")).toBe("ebook_01");
    expect(offerSlug("http://vemprapay.com/pay/mentoria9")).toBeNull();
    expect(offerSlug("https://vemprapay.com/p/mentoria9")).toBeNull();
    expect(offerSlug("https://vemprapay.com/pay/com espaço")).toBeNull();
  });

  it("acha o produto pelo código do checkout, sem olhar o domínio, e nunca o próprio produto", () => {
    expect(offerTarget("https://vemprapay.com/pay/mentoria9", mine, "p1")?.id).toBe("p2");
    expect(offerTarget("https://vemprapay.com/pay/ebook_01", mine, "p1")?.id).toBe("p3");
    expect(offerTarget("https://vemprapay.com/pay/ab12cd34", mine, "p1")).toBeNull();
    expect(offerTarget("https://vemprapay.com/pay/solto", mine, "p1")).toBeNull();
    expect(offerTarget("https://minhapagina.com/oferta", mine, "p1")).toBeNull();
  });

  it("o link da oferta é sempre https, no endereço do painel", () => {
    expect(offerLinkFor("https://app.test/pay/mentoria9", "vemprapay.com")).toBe("https://vemprapay.com/pay/mentoria9");
    expect(offerLinkFor("http://localhost:5199/pay/mentoria9/", "localhost:5199")).toBe("https://localhost:5199/pay/mentoria9");
    expect(offerLinkFor(null, "vemprapay.com")).toBe("");
    const link = offerLinkFor("https://app.test/pay/mentoria9", "vemprapay.com");
    expect(isHttpsAddress(link)).toBe(true);
    expect(offerTarget(link, mine, "p1")?.id).toBe("p2");
  });

  it("cobra o preço da oferta só quando é menor que o normal", () => {
    expect(offerChargePrice("", 197)).toBe(197);
    expect(offerChargePrice("97,00", 197)).toBe(97);
    expect(offerChargePrice("197,00", 197)).toBe(197);
    expect(offerChargePrice("297,00", 197)).toBe(197);
  });
});
