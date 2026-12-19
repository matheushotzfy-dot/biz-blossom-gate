import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentType } from "react";

const db = vi.hoisted(() => ({
  offer: null as unknown,
  status: "pending" as string,
  calls: [] as Array<[string, Record<string, unknown>]>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string, args: Record<string, unknown>) => {
      db.calls.push([name, args]);
      if (name === "get_post_purchase_offer") return Promise.resolve({ data: db.offer, error: null });
      if (name === "get_checkout_status") return Promise.resolve({ data: db.status, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  },
}));

import { PostPurchaseOffer } from "@/features/public-checkout/components/PostPurchaseOffer";
import type { CardFieldsProps, CheckoutCreationResult, CheckoutProcessor, OfferAttempt } from "@/features/public-checkout/paymentContract";
import { chargeMethods, parseOffer, realDiscount, stepMode, type OfferStep } from "@/features/public-checkout/postPurchase";
import { unavailableProcessor } from "@/features/public-checkout/processor";
import { readOfferStage, resolveOfferView } from "@/features/public-checkout/useOfferFlow";

const TX = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const PIX = { qrCodeText: "00020126580014br.gov.bcb.pix0136oferta-123", expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() };

/** Resposta nova do servidor: a oferta é outro produto do vendedor, com o preço que o servidor vai cobrar. */
const upsell = { kind: "charge", product_id: "up1", name: "Mentoria em grupo", description: "Quatro encontros ao vivo.", image_url: "https://img.exemplo.com/m.png", price: 197, list_price: 297, methods: ["pix", "credit_card"] };
const downsell = { kind: "charge", product_id: "down1", name: "Mentoria gravada", price: 97, list_price: 147, methods: ["pix"] };
const OFFER = {
  type: "popup", name: "Mentoria", price: 197, discount: 30, url: "https://app.exemplo.com/pay/ment0001",
  downsell: { url: "https://app.exemplo.com/pay/lite0001", price: 97 },
  steps: { upsell, downsell }, taken: [],
};

function fakeProcessor(create?: (attempt: OfferAttempt) => Promise<CheckoutCreationResult>, extra: Partial<CheckoutProcessor> = {}) {
  const attempts: OfferAttempt[] = [];
  const processor: CheckoutProcessor = {
    available: true,
    createPayment: async () => ({ status: "unavailable", reason: "acquirer_not_configured" }),
    createOfferPayment: async (attempt) => {
      attempts.push(attempt);
      return create ? create(attempt) : { status: "pending", transactionId: CHILD, paymentPayload: PIX };
    },
    ...extra,
  };
  return { processor, attempts };
}

function show(processor: CheckoutProcessor, onPaid?: (step: OfferStep) => void, preferMethod?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><PostPurchaseOffer transactionId={TX} processor={processor} onPaid={onPaid} preferMethod={preferMethod} /></QueryClientProvider>);
}
const nbsp = new RegExp(String.fromCharCode(160), "g");
const text = (node: Element | null) => (node?.textContent ?? "").replace(nbsp, " ");
const card = () => screen.getByLabelText("Oferta depois da compra");

beforeEach(() => {
  db.offer = OFFER;
  db.status = "pending";
  db.calls = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("oferta depois da compra: o que o servidor diz", () => {
  it("etapa cobrável traz produto, preço do servidor, preço normal e formas liberadas", () => {
    const offer = parseOffer(OFFER);
    expect(offer?.upsell).toMatchObject({ kind: "charge", productId: "up1", name: "Mentoria em grupo", price: 197, listPrice: 297, methods: ["pix", "credit_card"], url: "https://app.exemplo.com/pay/ment0001" });
    expect(offer?.downsell).toMatchObject({ kind: "charge", productId: "down1", price: 97, listPrice: 147, methods: ["pix"] });
    expect(realDiscount(offer!.upsell)).toBe(34);
  });

  it("etapa sem produto, sem preço ou sem forma de pagamento não é cobrável: sobra o link", () => {
    for (const broken of [{ ...upsell, product_id: "" }, { ...upsell, price: 0 }, { ...upsell, methods: [] }, { ...upsell, methods: ["dinheiro"] }, { ...upsell, kind: "outra" }]) {
      expect(parseOffer({ ...OFFER, steps: { upsell: broken } })?.upsell).toMatchObject({ kind: "link", price: 197, discount: 30 });
    }
  });

  it("o preço riscado só existe quando o preço normal é maior, e a foto só entra se for https ou imagem embutida", () => {
    expect(parseOffer({ ...OFFER, steps: { upsell: { ...upsell, list_price: 197 } } })?.upsell.listPrice).toBeNull();
    expect(parseOffer({ ...OFFER, steps: { upsell: { ...upsell, list_price: 100 } } })?.upsell.listPrice).toBeNull();
    expect(parseOffer({ ...OFFER, steps: { upsell: { ...upsell, image_url: "javascript:alert(1)" } } })?.upsell.imageUrl).toBeNull();
    expect(parseOffer({ ...OFFER, steps: { upsell: { ...upsell, image_url: "http://img.exemplo.com/a.png" } } })?.upsell.imageUrl).toBeNull();
    expect(realDiscount({ price: 197, listPrice: null })).toBeNull();
  });

  it("lê as ofertas que já viraram cobrança e ignora o que vier fora do formato", () => {
    const offer = parseOffer({ ...OFFER, taken: [{ step: "upsell", transaction_id: CHILD, status: "paid" }, { step: "outra", transaction_id: "x", status: "paid" }, null, { step: "downsell", transaction_id: "c2", status: "algo-novo" }] });
    expect(offer?.taken).toEqual([{ step: "upsell", transactionId: CHILD, outcome: "approved" }, { step: "downsell", transactionId: "c2", outcome: "pending" }]);
  });
});

describe("oferta depois da compra: falha fechada", () => {
  const step = parseOffer(OFFER)!.upsell;

  it("sem adquirente ou sem a função de cobrar a oferta, nenhuma forma é cobrável e a etapa cai para o link", () => {
    expect(chargeMethods(step, unavailableProcessor)).toEqual([]);
    expect(stepMode(step, unavailableProcessor)).toBe("link");
    const noOfferFn: CheckoutProcessor = { available: true, createPayment: unavailableProcessor.createPayment };
    expect(stepMode(step, noOfferFn)).toBe("link");
    expect(stepMode({ ...step, url: null, host: null }, noOfferFn)).toBe("none");
    expect(stepMode(null, fakeProcessor().processor)).toBe("none");
  });

  it("cartão só é cobrável com o formulário da adquirente, e boleto nunca entra na oferta", () => {
    const CardFields: ComponentType<CardFieldsProps> = () => null;
    expect(chargeMethods(step, fakeProcessor().processor)).toEqual(["pix"]);
    expect(chargeMethods(step, fakeProcessor(undefined, { CardFields }).processor)).toEqual(["pix", "credit_card"]);
    expect(stepMode({ ...step, methods: ["boleto"] }, fakeProcessor().processor)).toBe("link");
    expect(stepMode({ ...step, methods: ["credit_card"] }, fakeProcessor().processor)).toBe("link");
  });

  it("a etapa que não tem como aparecer é pulada, e o tipo página só leva uma vez", () => {
    const offer = parseOffer(OFFER)!;
    const able = fakeProcessor().processor;
    expect(resolveOfferView(offer, { stage: "up" }, able)).toMatchObject({ kind: "charge", step: { step: "upsell" } });
    expect(resolveOfferView(offer, { stage: "down" }, able)).toMatchObject({ kind: "charge", step: { step: "downsell" } });
    expect(resolveOfferView(offer, { stage: "closed" }, able).kind).toBe("none");
    expect(resolveOfferView(offer, { stage: "taken", step: "downsell" }, able)).toMatchObject({ kind: "taken", step: { step: "downsell" } });
    expect(resolveOfferView({ ...offer, downsell: null }, { stage: "down" }, able).kind).toBe("none");
    // upsell sem link e sem cobrança possível: vai direto para o downsell
    expect(resolveOfferView({ ...offer, upsell: { ...offer.upsell, url: null, host: null } }, { stage: "up" }, unavailableProcessor)).toMatchObject({ kind: "link", step: { step: "downsell" } });
    const page = { ...offer, type: "page" as const };
    expect(resolveOfferView(page, { stage: "up" }, able).kind).toBe("redirect");
    expect(resolveOfferView(page, { stage: "up", redirected: true }, able).kind).toBe("link");
    // o servidor diz que a oferta já foi paga: vale mais que o que está guardado no navegador
    expect(resolveOfferView({ ...offer, taken: [{ step: "upsell", transactionId: CHILD, outcome: "approved" }] }, { stage: "closed" }, able).kind).toBe("taken");
    expect(resolveOfferView(null, { stage: "up" }, able).kind).toBe("none");
  });

  it("lê o estágio guardado no formato antigo e no novo, e começa do início com valor estranho", () => {
    window.localStorage.setItem(`vp-ck-offer:${TX}`, "down");
    expect(readOfferStage(TX)).toEqual({ stage: "down" });
    window.localStorage.setItem(`vp-ck-offer:${TX}`, JSON.stringify({ stage: "taken", step: "downsell" }));
    expect(readOfferStage(TX)).toEqual({ stage: "taken", step: "downsell", redirected: false });
    window.localStorage.setItem(`vp-ck-offer:${TX}`, "{quebrado");
    expect(readOfferStage(TX)).toEqual({ stage: "up" });
  });
});

describe("oferta depois da compra: cobrança pelo processador", () => {
  it("mostra a oferta com o preço do servidor, o preço normal riscado e o desconto calculado", async () => {
    show(fakeProcessor().processor);
    expect(await screen.findByRole("heading", { name: "Mentoria em grupo" })).toBeInTheDocument();
    expect(db.calls[0]).toEqual(["get_post_purchase_offer", { _transaction_id: TX }]);
    expect(text(card())).toContain("R$ 197,00");
    expect(text(card().querySelector("s"))).toContain("R$ 297,00");
    expect(screen.getByText("34% de desconto")).toBeInTheDocument();
    expect(screen.queryByText("30% de desconto")).toBeNull();
    expect(screen.getByRole("button", { name: /Adicionar por R\$\s197,00 no Pix/ })).toBeEnabled();
    expect(text(card())).toContain("nova cobrança");
    expect(text(card())).not.toMatch(/últimas vagas|só hoje|expira em/i);
  });

  it("aceitar manda só a venda, a etapa e a forma; abre o Pix ali mesmo e confirma quando o servidor aprova", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { processor, attempts } = fakeProcessor();
    const onPaid = vi.fn();
    show(processor, onPaid);
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar por/ }));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]).toEqual({ parentTransactionId: TX, step: "upsell", method: "pix", installments: undefined, cardToken: undefined });
    expect(JSON.stringify(attempts[0])).not.toMatch(/price|amount|email|document|197/i);

    expect(await screen.findByLabelText("Código Pix copia e cola")).toHaveValue(PIX.qrCodeText);
    expect(screen.getByRole("status")).toHaveTextContent("Aguardando o pagamento da oferta");
    expect(JSON.parse(window.sessionStorage.getItem(`vp-ck-offer-pending:${TX}`) ?? "{}")).toMatchObject({ step: "upsell", transactionId: CHILD, total: 197 });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Copiar código Pix/ })); });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(PIX.qrCodeText);

    db.status = "completed";
    await act(async () => { await vi.advanceTimersByTimeAsync(3200); });
    expect(await screen.findByText("Mentoria em grupo entrou no seu pedido")).toBeInTheDocument();
    expect(db.calls.some(([name, args]) => name === "get_checkout_status" && args._transaction_id === CHILD)).toBe(true);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onPaid.mock.calls[0][0]).toMatchObject({ step: "upsell", productId: "up1" });
    expect(window.sessionStorage.getItem(`vp-ck-offer-pending:${TX}`)).toBeNull();
    expect(screen.queryByRole("button", { name: /Adicionar por/ })).toBeNull();
  });

  it("recusar o upsell mostra o downsell; aprovação na hora fecha a oferta; a escolha fica guardada", async () => {
    const { processor, attempts } = fakeProcessor(async () => ({ status: "approved", transactionId: CHILD }));
    const first = show(processor);
    fireEvent.click(await screen.findByRole("button", { name: "Não, obrigado" }));
    expect(screen.getByRole("heading", { name: "Mentoria gravada" })).toBeInTheDocument();
    expect(screen.getByText("Uma última oferta")).toBeInTheDocument();
    expect(attempts).toHaveLength(0);
    first.unmount();
    // voltou à página: continua no downsell, não recomeça pelo upsell
    show(processor);
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar por R\$\s97,00 no Pix/ }));
    expect(await screen.findByText("Mentoria gravada entrou no seu pedido")).toBeInTheDocument();
    expect(attempts).toEqual([{ parentTransactionId: TX, step: "downsell", method: "pix", installments: undefined, cardToken: undefined }]);
  });

  it("recusar as duas ofertas some com o cartão e nada é cobrado", async () => {
    const { processor, attempts } = fakeProcessor();
    show(processor);
    fireEvent.click(await screen.findByRole("button", { name: "Não, obrigado" }));
    fireEvent.click(screen.getByRole("button", { name: "Não, obrigado" }));
    expect(screen.queryByLabelText("Oferta depois da compra")).toBeNull();
    expect(attempts).toHaveLength(0);
  });

  it("processador que responde 'indisponível' ou falha avisa que nada foi cobrado e mantém a oferta", async () => {
    let calls = 0;
    const { processor } = fakeProcessor(async () => {
      calls += 1;
      if (calls === 1) return { status: "unavailable", reason: "acquirer_not_configured" };
      if (calls === 2) throw new Error("boom");
      return { status: "pending", transactionId: CHILD, paymentPayload: PIX };
    });
    show(processor);
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar por/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("indisponível agora. Nada foi cobrado.");
    fireEvent.click(screen.getByRole("button", { name: /Adicionar por/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível cobrar a oferta agora. Nada foi cobrado."));
    expect(screen.queryByText(/entrou no seu pedido/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Adicionar por/ }));
    expect(await screen.findByLabelText("Código Pix copia e cola")).toBeInTheDocument();
  });

  it("clique duplo não abre duas cobranças", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((done) => { release = done; });
    const { processor, attempts } = fakeProcessor(async () => { await gate; return { status: "pending", transactionId: CHILD, paymentPayload: PIX }; });
    show(processor);
    const button = await screen.findByRole("button", { name: /Adicionar por/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("button", { name: /Processando/ })).toBeDisabled());
    release();
    await screen.findByLabelText("Código Pix copia e cola");
    expect(attempts).toHaveLength(1);
  });

  it("recarregar a página com o Pix da oferta aberto volta para o código e confere o status na hora", async () => {
    window.sessionStorage.setItem(`vp-ck-offer-pending:${TX}`, JSON.stringify({ step: "upsell", transactionId: CHILD, method: "pix", payload: PIX, total: 197, savedAt: Date.now() }));
    const { processor, attempts } = fakeProcessor();
    show(processor);
    expect(await screen.findByLabelText("Código Pix copia e cola")).toHaveValue(PIX.qrCodeText);
    await waitFor(() => expect(db.calls.some(([name]) => name === "get_checkout_status")).toBe(true));
    expect(attempts).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Voltar para a oferta" }));
    expect(screen.getByRole("button", { name: /Adicionar por/ })).toBeInTheDocument();
    expect(window.sessionStorage.getItem(`vp-ck-offer-pending:${TX}`)).toBeNull();
  });

  it("cobrança antiga demais não volta, e status desconhecido nunca aprova", async () => {
    window.sessionStorage.setItem(`vp-ck-offer-pending:${TX}`, JSON.stringify({ step: "upsell", transactionId: CHILD, method: "pix", payload: PIX, total: 197, savedAt: Date.now() - 4 * 3600_000 }));
    const first = show(fakeProcessor().processor);
    expect(await screen.findByRole("button", { name: /Adicionar por/ })).toBeInTheDocument();
    first.unmount();
    window.sessionStorage.setItem(`vp-ck-offer-pending:${TX}`, JSON.stringify({ step: "upsell", transactionId: CHILD, method: "pix", payload: PIX, total: 197, savedAt: Date.now() }));
    db.status = "algo-novo";
    show(fakeProcessor().processor);
    await screen.findByLabelText("Código Pix copia e cola");
    await waitFor(() => expect(db.calls.some(([name]) => name === "get_checkout_status")).toBe(true));
    expect(screen.queryByText(/entrou no seu pedido/)).toBeNull();
  });

  it("pagamento da oferta que falha ou vence volta para a oferta dizendo que nada foi cobrado", async () => {
    window.sessionStorage.setItem(`vp-ck-offer-pending:${TX}`, JSON.stringify({ step: "upsell", transactionId: CHILD, method: "pix", payload: PIX, total: 197, savedAt: Date.now() }));
    db.status = "expired";
    show(fakeProcessor().processor);
    expect(await screen.findByRole("alert")).toHaveTextContent("O prazo para pagar a oferta acabou. Nada foi cobrado.");
    expect(screen.getByRole("button", { name: /Adicionar por/ })).toBeEnabled();
  });

  it("cartão: só cobra depois do token do formulário da adquirente e envia parcelas e token, nunca o número", async () => {
    const CardFields: ComponentType<CardFieldsProps> = ({ onToken }) => <button type="button" onClick={() => onToken("tok_oferta")}>Preencher cartão de teste</button>;
    const { processor, attempts } = fakeProcessor(async () => ({ status: "approved", transactionId: CHILD }), { CardFields });
    show(processor, undefined, "credit_card");
    await screen.findByRole("heading", { name: "Mentoria em grupo" });
    expect(screen.getByRole("radio", { name: "Cartão" })).toBeChecked();
    const pay = screen.getByRole("button", { name: /Adicionar por R\$\s197,00 no cartão/ });
    expect(pay).toBeDisabled();
    expect(pay).toHaveAccessibleDescription(/Preencha os dados do cartão/);
    fireEvent.click(screen.getByRole("button", { name: "Preencher cartão de teste" }));
    fireEvent.change(screen.getByLabelText("Parcelas"), { target: { value: "3" } });
    // 197 × (1 + 0,0199 × 2) / 3 = 68,28
    fireEvent.click(screen.getByRole("button", { name: /Adicionar em 3x de R\$\s68,28/ }));
    expect(await screen.findByText("Mentoria em grupo entrou no seu pedido")).toBeInTheDocument();
    expect(attempts[0]).toEqual({ parentTransactionId: TX, step: "upsell", method: "credit_card", installments: 3, cardToken: "tok_oferta" });
    expect(JSON.stringify(attempts[0])).not.toMatch(/cvv|cardNumber|pan/i);
  });

  it("trocar de cartão para Pix na oferta descarta o token", async () => {
    const CardFields: ComponentType<CardFieldsProps> = ({ onToken }) => <button type="button" onClick={() => onToken("tok_oferta")}>Preencher cartão de teste</button>;
    const { processor, attempts } = fakeProcessor(undefined, { CardFields });
    show(processor, undefined, "credit_card");
    fireEvent.click(await screen.findByRole("button", { name: "Preencher cartão de teste" }));
    fireEvent.click(screen.getByRole("radio", { name: "Pix" }));
    fireEvent.click(screen.getByRole("button", { name: /no Pix/ }));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]).toMatchObject({ method: "pix", cardToken: undefined, installments: undefined });
  });

  it("sem adquirente a oferta cobrável vira link do vendedor e a tela diz que abre outra página", async () => {
    show(unavailableProcessor);
    expect(await screen.findByRole("heading", { name: "Mentoria em grupo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Adicionar por/ })).toBeNull();
    const link = screen.getByRole("link", { name: "Quero aproveitar" });
    expect(link).toHaveAttribute("href", "https://app.exemplo.com/pay/ment0001");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(/Abre em app\.exemplo\.com, em outra aba/)).toBeInTheDocument();
    expect(screen.getByText("34% de desconto")).toBeInTheDocument();
  });

  it("oferta que o servidor já registrou como paga aparece como adicionada, sem botão de cobrar", async () => {
    db.offer = { ...OFFER, taken: [{ step: "upsell", transaction_id: CHILD, status: "paid" }] };
    const { processor, attempts } = fakeProcessor();
    show(processor);
    expect(await screen.findByText("Mentoria em grupo entrou no seu pedido")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Adicionar por/ })).toBeNull();
    expect(attempts).toHaveLength(0);
  });
});

describe("oferta depois da compra: tipo levar para a página", () => {
  const assign = vi.fn();
  const original = window.location;
  beforeEach(() => {
    assign.mockReset();
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    db.offer = { type: "page", name: "Aula bônus", price: null, url: "https://loja.com/oferta" };
  });
  afterEach(() => { Object.defineProperty(window, "location", { configurable: true, value: original }); });
  // A contagem é um timer por segundo, e cada um depende da tela ter redesenhado o anterior.
  const seconds = async (count: number) => { for (let i = 0; i < count; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); };

  it("leva ao link do vendedor uma vez só: quem volta vê o cartão com o link, sem ser levado de novo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const first = show(unavailableProcessor);
    expect(await screen.findByText(/você vai para loja\.com/)).toBeInTheDocument();
    await seconds(7);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("https://loja.com/oferta");
    expect(readOfferStage(TX)).toMatchObject({ stage: "up", redirected: true });
    first.unmount();

    show(unavailableProcessor);
    expect(await screen.findByRole("link", { name: "Quero aproveitar" })).toHaveAttribute("href", "https://loja.com/oferta");
    await seconds(8);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/você vai para/)).toBeNull();
  });
});

describe("migration da oferta com cobrança", () => {
  const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261219120000_oferta_pos_compra_cobranca.sql"), "utf8");

  it("só responde para venda paga, recente, de verdade, e a venda de uma oferta não abre outra oferta", () => {
    expect(sql.match(/t\.status IN \('approved', 'paid', 'completed'\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sql.match(/NOT COALESCE\(t\.is_simulated, false\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sql.match(/NOT \(t\.metadata \? 'post_purchase'\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sql).toContain("interval '7 days'");
  });

  it("a oferta só é cobrável quando é outro produto ativo do MESMO vendedor, e nunca cobra mais que o preço dele", () => {
    expect(sql).toContain("p.user_id = _seller");
    expect(sql).toContain("p.id <> _main_product");
    expect(sql).toContain("p.status = 'active' AND p.deleted_at IS NULL AND p.price > 0");
    expect(sql).toContain("_offer_price > 0 AND _offer_price < _p.price THEN _offer_price ELSE _p.price");
    expect(sql).toMatch(/checkout_pix_enabled, false\) AND COALESCE\(pr\.pix_enabled, false\)/);
  });

  it("quem resolve a cobrança é só o servidor; o visitante lê apenas a função pública, sem o id do vendedor", () => {
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.resolve_post_purchase_charge(uuid, text) FROM PUBLIC;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION app_private.resolve_post_purchase_charge(uuid, text) TO service_role;");
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION app_private\.(resolve_post_purchase_charge|post_purchase_step|post_purchase_target)\([^)]*\) TO [^;]*(anon|authenticated)/);
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.get_post_purchase_offer(uuid) TO anon, authenticated;");
    expect(sql.match(/- 'seller_id'/g)?.length).toBe(2);
  });
});
