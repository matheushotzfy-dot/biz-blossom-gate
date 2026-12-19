import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";

const db = vi.hoisted(() => ({ summary: vi.fn(), offer: null as unknown, product: { name: "Método Escala 10x" } as Record<string, unknown> | null, calls: [] as string[] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (name: string, args: Record<string, unknown>) => {
      db.calls.push(`${name}:${String(args._tx_id ?? args._transaction_id)}`);
      if (name === "get_post_purchase_offer") return Promise.resolve({ data: db.offer, error: null });
      if (name === "get_checkout_status") return Promise.resolve({ data: "pending", error: null });
      return Promise.resolve(db.summary());
    },
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder; builder.eq = () => builder;
      builder.maybeSingle = () => Promise.resolve({ data: db.product, error: null });
      return builder;
    },
  },
}));

import { ThankYouPage } from "@/features/public-checkout/ThankYouPage";
import { parseTransactionId, purchaseOutcome } from "@/features/public-checkout/loadThankYou";
import type { CheckoutProcessor, OfferAttempt } from "@/features/public-checkout/paymentContract";

const TX = "11111111-2222-4333-8444-555555555555";
const row = (status: string, extra: Record<string, unknown> = {}) => ({ data: [{ amount: 1297.5, payment_method: "pix", customer_first_name: "Maria", customer_email_masked: "ma***@exemplo.com", status, product_id: "p1", ...extra }], error: null });

function renderPage(tx: string | null = TX, processor?: CheckoutProcessor) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<HelmetProvider><QueryClientProvider client={client}><MemoryRouter><ThankYouPage transactionParam={tx} processor={processor} /></MemoryRouter></QueryClientProvider></HelmetProvider>);
}
const nbsp = new RegExp(String.fromCharCode(160), "g");

beforeEach(() => { db.calls = []; db.offer = null; db.product = { name: "Método Escala 10x" }; db.summary.mockReset(); window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(() => cleanup());

describe("página de obrigado", () => {
  it("só aceita UUID como código da compra", () => {
    expect(parseTransactionId(TX)).toBe(TX);
    expect(parseTransactionId(` ${TX.toUpperCase()} `)).toBe(TX.toUpperCase());
    expect(parseTransactionId("123")).toBeNull();
    expect(parseTransactionId(`${TX}' or 1=1`)).toBeNull();
    expect(parseTransactionId(null)).toBeNull();
  });

  it("separa reembolso de pendente e nunca aprova status desconhecido", () => {
    expect(purchaseOutcome("completed")).toBe("approved");
    expect(purchaseOutcome("refunded")).toBe("refunded");
    expect(purchaseOutcome("chargeback")).toBe("refunded");
    expect(purchaseOutcome("partially_refunded")).toBe("refunded");
    expect(purchaseOutcome("failed")).toBe("failed");
    expect(purchaseOutcome("expired")).toBe("expired");
    expect(purchaseOutcome("pending")).toBe("pending");
    expect(purchaseOutcome("algo-novo")).toBe("pending");
  });

  it("compra aprovada mostra o resumo e leva à área de membros", async () => {
    db.summary.mockReturnValue(row("completed"));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Compra confirmada" })).toBeInTheDocument();
    expect(screen.getByText("Maria, seu pagamento foi aprovado.")).toBeInTheDocument();
    expect(screen.getByText("Método Escala 10x")).toBeInTheDocument();
    expect(screen.getByText((_, node) => (node?.textContent ?? "").replace(nbsp, " ") === "R$ 1.297,50" && node?.tagName === "DD")).toBeInTheDocument();
    expect(screen.getByText("ma***@exemplo.com")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Acessar a área de membros/ })).toHaveAttribute("href", "/membros-area/login");
    expect(screen.queryByText(/Recibo enviado/)).toBeNull();
    expect(screen.queryByText(/apenas agora|Oferta exclusiva/i)).toBeNull();
  });

  it("compra pendente NÃO diz que foi confirmada", async () => {
    db.summary.mockReturnValue(row("pending"));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Aguardando o pagamento" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Compra confirmada" })).toBeNull();
    expect(screen.queryByRole("link", { name: /área de membros/ })).toBeNull();
  });

  it("'Conferir agora' consulta de novo e vira confirmada quando o servidor aprova", async () => {
    db.summary.mockReturnValueOnce(row("pending")).mockReturnValue(row("completed"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Conferir agora/ }));
    expect(await screen.findByRole("heading", { name: "Compra confirmada" })).toBeInTheDocument();
  });

  it.each([["failed", "Pagamento não concluído"], ["expired", "O prazo do pagamento acabou"], ["refunded", "Compra reembolsada"]])("%s tem tela própria e não libera acesso", async (status, title) => {
    db.summary.mockReturnValue(row(status));
    renderPage();
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /área de membros/ })).toBeNull();
  });

  it("compra que não existe, ou código inválido, é 'não encontrada' (e código inválido nem chama o servidor)", async () => {
    db.summary.mockReturnValue({ data: [], error: null });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Compra não encontrada" })).toBeInTheDocument();
    cleanup();
    db.calls = [];
    renderPage("não-é-uuid");
    expect(await screen.findByRole("heading", { name: "Compra não encontrada" })).toBeInTheDocument();
    renderPage(null);
    expect(db.calls).toHaveLength(0);
  });

  it("erro do servidor oferece tentar de novo em vez de dizer que a compra não existe", async () => {
    db.summary.mockReturnValueOnce({ data: null, error: { message: "boom" } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Não foi possível abrir sua compra" }, { timeout: 4000 })).toBeInTheDocument();
    db.summary.mockReturnValue(row("completed"));
    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    expect(await screen.findByRole("heading", { name: "Compra confirmada" })).toBeInTheDocument();
  });

  it("sem o nome do produto a confirmação continua valendo", async () => {
    db.product = null;
    db.summary.mockReturnValue(row("completed", { customer_first_name: "" }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Compra confirmada" })).toBeInTheDocument();
    expect(screen.getByText("Seu pagamento foi aprovado.")).toBeInTheDocument();
    expect(screen.getByText("Seu pedido")).toBeInTheDocument();
    await waitFor(() => expect(db.calls).toContain(`get_thank_you_summary:${TX}`));
  });
});

describe("página de obrigado: tema e oferta", () => {
  const OFFER = {
    type: "popup", name: "Mentoria", price: 197, discount: 30, url: "https://app.example/pay/ment0001",
    steps: { upsell: { kind: "charge", product_id: "up1", name: "Mentoria em grupo", price: 197, list_price: 297, methods: ["pix"] } }, taken: [],
  };

  it("usa o tema e a cor do checkout do produto comprado, e ignora cor inválida", async () => {
    db.product = { name: "Método Escala 10x", checkout_theme: "dark", checkout_button_color: "#ff5a1f" };
    db.summary.mockReturnValue(row("completed"));
    const view = renderPage();
    await screen.findByRole("heading", { name: "Compra confirmada" });
    const root = view.container.querySelector(".ck") as HTMLElement;
    expect(root.dataset.ckTheme).toBe("dark");
    expect(root.style.getPropertyValue("--ck-accent")).toBe("#ff5a1f");
    cleanup();
    db.product = { name: "Método Escala 10x", checkout_theme: "neon", checkout_button_color: "red;}" };
    const second = renderPage();
    await screen.findByRole("heading", { name: "Compra confirmada" });
    const fallback = second.container.querySelector(".ck") as HTMLElement;
    expect(fallback.dataset.ckTheme).toBe("gray");
    expect(fallback.style.getPropertyValue("--ck-accent")).toBe("#10b981");
  });

  it("compra confirmada cobra a oferta pelo processador e passa a mostrar que ela entrou no pedido", async () => {
    db.offer = OFFER;
    db.summary.mockReturnValue(row("completed"));
    const attempts: OfferAttempt[] = [];
    const processor: CheckoutProcessor = {
      available: true,
      createPayment: async () => ({ status: "unavailable", reason: "acquirer_not_configured" }),
      createOfferPayment: async (attempt) => { attempts.push(attempt); return { status: "approved", transactionId: "22222222-2222-4222-8222-222222222222" }; },
    };
    renderPage(TX, processor);
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar por/ }));
    expect(await screen.findByText("Mentoria em grupo entrou no seu pedido")).toBeInTheDocument();
    expect(attempts).toEqual([{ parentTransactionId: TX, step: "upsell", method: "pix", installments: undefined, cardToken: undefined }]);
    expect(db.calls).toContain(`get_post_purchase_offer:${TX}`);
  });

  it("sem adquirente a página não mostra botão de cobrar: a oferta só abre o link do vendedor", async () => {
    db.offer = OFFER;
    db.summary.mockReturnValue(row("completed"));
    renderPage();
    expect(await screen.findByRole("link", { name: "Quero aproveitar" })).toHaveAttribute("href", "https://app.example/pay/ment0001");
    expect(screen.queryByRole("button", { name: /Adicionar por/ })).toBeNull();
  });

  it("compra que ainda não foi paga não pede oferta nenhuma", async () => {
    db.offer = OFFER;
    db.summary.mockReturnValue(row("pending"));
    renderPage();
    await screen.findByRole("heading", { name: "Aguardando o pagamento" });
    expect(db.calls.some((call) => call.startsWith("get_post_purchase_offer"))).toBe(false);
    expect(screen.queryByLabelText("Oferta depois da compra")).toBeNull();
  });
});
