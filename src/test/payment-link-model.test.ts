import { describe, expect, it } from "vitest";
import {
  LinkSaveError, afterSummary, buyerMethodsText, coverExtension, coverPathFromUrl, coverProblem, expiryInputFor, expiryText, limitsSummary, linkErrorMessage,
  linkPayload, methodsList, pixValidityText, publicLinkUrl, resolveSlug, shareMessage, slugifyLink, typeSlug, validateLinkDraft,
} from "@/features/payment-links/linkModel";
import { emptyPaymentLinkDraft, type PaymentLinkDraft } from "@/features/payment-links/types";

const perms = { accept_pix: true, accept_card: true, accept_boleto: false };
const draft = (over: Partial<PaymentLinkDraft> = {}): PaymentLinkDraft => ({ ...emptyPaymentLinkDraft(perms), title: "Consultoria premium", amount: "450,00", ...over });
const NOW = new Date(2026, 11, 19, 12, 0).getTime();

describe("endereço do link", () => {
  it("tira acento, espaço e símbolo, e corta em 60 sem deixar hífen na ponta", () => {
    expect(slugifyLink("Consultoria Premium Ágil!")).toBe("consultoria-premium-agil");
    expect(slugifyLink("  --Sessão / 1:1--  ")).toBe("sessao-1-1");
    expect(slugifyLink("a".repeat(59) + " b c")).toBe("a".repeat(59));
    expect(slugifyLink("çãõ")).toBe("cao");
  });
  it("enquanto digita mantém o hífen do fim", () => {
    expect(typeSlug("Minha Sessão ")).toBe("minha-sessao-");
    expect(typeSlug("-x")).toBe("x");
  });
  it("sem endereço escrito, vale o título", () => {
    expect(resolveSlug({ slug: "", title: "Mentoria em Grupo" })).toBe("mentoria-em-grupo");
    expect(resolveSlug({ slug: "turma-2-", title: "Mentoria" })).toBe("turma-2");
  });
  it("monta o endereço público", () => {
    expect(publicLinkUrl("consultoria", "https://vemprapay.com")).toBe("https://vemprapay.com/pl/consultoria");
  });
});

describe("validação do formulário", () => {
  it("formulário mínimo passa", () => {
    expect(validateLinkDraft(draft(), { now: NOW })).toEqual({});
  });
  it("cada campo tem a sua mensagem em português", () => {
    const errors = validateLinkDraft(draft({ title: "ab", amount: "0,50", slug: "", accept_pix: false, max_uses: "0", pix_expiration_minutes: "3", redirect_url: "meusite", expires_at: "2020-01-01T10:00" }), { now: NOW });
    expect(errors).toEqual({
      title: "Informe um título com pelo menos 3 caracteres",
      amount: "O valor mínimo é R$ 1,00",
      slug: "O endereço precisa de pelo menos 3 letras ou números",
      accept_pix: "Ative pelo menos uma forma de pagamento",
      max_uses: "Informe um número a partir de 1",
      pix_expiration_minutes: "Escolha entre 5 minutos e 24 horas (1440 minutos)",
      redirect_url: "Use um endereço completo, começando com https://",
      expires_at: "A validade precisa ser uma data futura",
    });
  });
  it("limites de valor, de pagamentos e do Pix", () => {
    expect(validateLinkDraft(draft({ amount: "1.000.000,00" }), { now: NOW }).amount).toBe("O valor máximo é R$ 999.999,00");
    expect(validateLinkDraft(draft({ amount: "999.999,00" }), { now: NOW }).amount).toBeUndefined();
    expect(validateLinkDraft(draft({ max_uses: "1000001" }), { now: NOW }).max_uses).toBe("O limite máximo é 1.000.000");
    expect(validateLinkDraft(draft({ pix_expiration_minutes: "1440" }), { now: NOW }).pix_expiration_minutes).toBeUndefined();
    expect(validateLinkDraft(draft({ pix_expiration_minutes: "1441" }), { now: NOW }).pix_expiration_minutes).toBeTruthy();
  });
  it("endereço de retorno: só http(s) completo", () => {
    expect(validateLinkDraft(draft({ redirect_url: "https://meusite.com/obrigado" }), { now: NOW }).redirect_url).toBeUndefined();
    expect(validateLinkDraft(draft({ redirect_url: "javascript:alert(1)" }), { now: NOW }).redirect_url).toBeTruthy();
    expect(validateLinkDraft(draft({ redirect_url: "ftp://meusite.com" }), { now: NOW }).redirect_url).toBeTruthy();
    expect(validateLinkDraft(draft({ redirect_url: "https://semponto" }), { now: NOW }).redirect_url).toBeTruthy();
  });
  it("validade vencida que a pessoa não mexeu não trava a edição; se mexer, vale a regra", () => {
    const old = "2026-12-01T10:00";
    expect(validateLinkDraft(draft({ expires_at: old }), { now: NOW, originalExpiresAt: old }).expires_at).toBeUndefined();
    expect(validateLinkDraft(draft({ expires_at: "2026-12-02T10:00" }), { now: NOW, originalExpiresAt: old }).expires_at).toBe("A validade precisa ser uma data futura");
    expect(validateLinkDraft(draft({ expires_at: "lixo" }), { now: NOW }).expires_at).toBe("Informe uma data válida");
  });
});

describe("o que vai para o banco", () => {
  it("valor vira número, vazios viram nulo e forma não liberada nunca vai ligada", () => {
    const payload = linkPayload(draft({ description: "  ", accept_boleto: true, accept_card: true, max_uses: "20", instructions: " Mande o comprovante. " }), perms, null);
    expect(payload).toMatchObject({ title: "Consultoria premium", amount: 450, slug: "consultoria-premium", description: null, cover_url: null, accept_pix: true, accept_card: true, accept_boleto: false, max_uses: 20, expires_at: null, pix_expiration_minutes: 30, instructions: "Mande o comprovante.", redirect_url: null });
    expect(Object.keys(payload)).not.toContain("user_id");
    expect(Object.keys(payload)).not.toContain("current_uses");
    expect(Object.keys(payload)).not.toContain("admin_status");
  });
  it("a validade local vira instante em UTC", () => {
    const payload = linkPayload(draft({ expires_at: "2026-12-26T18:00" }), perms, null);
    expect(payload.expires_at).toBe(new Date(2026, 11, 26, 18, 0).toISOString());
  });
});

describe("erros do banco em português", () => {
  it("endereço repetido aponta o campo", () => {
    expect(linkErrorMessage({ code: "23505", message: 'duplicate key value violates unique constraint "payment_links_slug_lower_key"' })).toEqual({ message: "Esse endereço já está em uso. Escolha outro endereço para o link.", field: "slug" });
  });
  it("mensagens dos gatilhos passam como estão", () => {
    expect(linkErrorMessage({ code: "42501", message: "Seu cadastro ainda está em análise. Você cria links de pagamento depois da aprovação." }).message).toMatch(/^Seu cadastro ainda está em análise/);
    expect(linkErrorMessage({ message: "Cartão não está liberado para esta conta" })).toEqual({ message: "Cartão não está liberado para esta conta. Desligue essa forma de pagamento para salvar.", field: "accept_pix" });
  });
  it("texto técnico nunca chega ao seller", () => {
    expect(linkErrorMessage({ code: "23503", message: 'update or delete on table "payment_links" violates foreign key constraint' }).message).toBe("Este link tem histórico e não pode ser apagado.");
    expect(linkErrorMessage({ message: "protected payment link fields cannot be changed" }).message).not.toMatch(/protected/);
    expect(linkErrorMessage({ code: "23514", message: 'new row violates check constraint "payment_links_redirect_url_http_chk"' }).field).toBe("redirect_url");
    expect(linkErrorMessage({ message: "TypeError: Failed to fetch" }).message).toBe("Sem conexão. Confira a internet e tente de novo.");
    expect(linkErrorMessage({ message: "algo estranho" }).message).toBe("Não foi possível salvar o link. Tente de novo.");
    expect(linkErrorMessage(null, "Outro texto.").message).toBe("Outro texto.");
  });
  it("erro já traduzido é mantido", () => {
    expect(linkErrorMessage(new LinkSaveError("Este link não existe mais.", "slug"))).toEqual({ message: "Este link não existe mais.", field: "slug" });
  });
});

describe("textos de apoio", () => {
  it("formas aceitas: resumo e a frase da página pública", () => {
    expect(methodsList({ accept_pix: true, accept_card: true, accept_boleto: true })).toBe("Pix, cartão e boleto");
    expect(methodsList({ accept_pix: true, accept_card: false, accept_boleto: false })).toBe("Pix");
    expect(buyerMethodsText({ accept_pix: true, accept_card: true, accept_boleto: false })).toBe("Aceita Pix ou cartão de crédito");
    expect(buyerMethodsText({ accept_pix: false, accept_card: false, accept_boleto: true })).toBe("Nenhuma forma de pagamento liberada");
  });
  it("atalhos de validade contam a partir de agora", () => {
    expect(expiryInputFor("none", NOW)).toBe("");
    expect(expiryInputFor("custom", NOW)).toBe("");
    expect(expiryInputFor("24h", NOW)).toBe("2026-12-20T12:00");
    expect(expiryInputFor("7d", NOW)).toBe("2026-12-26T12:00");
    expect(expiryText("2026-12-26T18:05", NOW)).toBe("26 de dezembro às 18:05");
    expect(expiryText("2027-01-02T09:00", NOW)).toBe("2 de janeiro de 2027 às 09:00");
    expect(expiryText("", NOW)).toBeNull();
  });
  it("validade do Pix por extenso", () => {
    expect(pixValidityText(30)).toBe("30 minutos");
    expect(pixValidityText(60)).toBe("1 hora");
    expect(pixValidityText(120)).toBe("2 horas");
    expect(pixValidityText(45)).toBe("45 minutos");
  });
  it("resumo dos blocos fechados", () => {
    expect(limitsSummary({ expires_at: "", max_uses: "" }, NOW)).toBe("Sem validade, sem limite de pagamentos");
    expect(limitsSummary({ expires_at: "2026-12-26T18:00", max_uses: "1" }, NOW)).toBe("Vale até 26 de dezembro às 18:00, um pagamento só");
    expect(limitsSummary({ expires_at: "", max_uses: "20" }, NOW)).toBe("Sem validade, até 20 pagamentos");
    expect(afterSummary({ pix_expiration_minutes: "30", redirect_url: "", instructions: "" })).toBe("Pix vale 30 minutos");
    expect(afterSummary({ pix_expiration_minutes: "60", redirect_url: "https://a.com", instructions: "oi" })).toBe("Pix vale 1 hora, leva para a sua página, com instruções");
  });
  it("mensagem para compartilhar", () => {
    expect(shareMessage({ title: "Consultoria premium", amount: 450, slug: "consultoria-premium" }, "https://vemprapay.com")).toBe("Consultoria premium, R$ 450,00. Pague por aqui: https://vemprapay.com/pl/consultoria-premium");
  });
});

describe("capa", () => {
  it("só imagem JPG, PNG ou WebP de até 4 MB", () => {
    expect(coverProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(coverProblem({ type: "image/svg+xml", size: 1000 })).toBe("Use uma imagem JPG, PNG ou WebP.");
    expect(coverProblem({ type: "image/jpeg", size: 4 * 1024 * 1024 + 1 })).toBe("A capa pode ter no máximo 4 MB.");
  });
  it("a extensão vem do tipo, não do nome", () => {
    expect(coverExtension({ type: "image/jpeg" })).toBe("jpg");
    expect(coverExtension({ type: "image/webp" })).toBe("webp");
  });
  it("acha o caminho do arquivo no bucket a partir do endereço público", () => {
    expect(coverPathFromUrl("https://x.supabase.co/storage/v1/object/public/payment-link-covers/u1/abc.png?v=2")).toBe("u1/abc.png");
    expect(coverPathFromUrl("https://outro.com/imagem.png")).toBeNull();
    expect(coverPathFromUrl(null)).toBeNull();
  });
});
