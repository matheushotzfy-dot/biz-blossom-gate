import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EndpointDialog, WebhookSecretDialog } from "@/components/integrations/EndpointDialog";
import { DeliveryDialog } from "@/components/integrations/DeliveryDialog";
import { ALL_EVENTS, type DeliveryRow } from "@/components/integrations/webhookMeta";

const detail = vi.hoisted(() => ({ data: { payload: { event: "payment.approved", data: { id: "tx1" } }, response_body: "skipped: event not relevant for Spedy" } as { payload: unknown; response_body: string | null } }));
vi.mock("@/components/integrations/useWebhookFeed", () => ({ useDeliveryDetail: () => ({ data: detail.data, isError: false }) }));

beforeAll(() => { Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } }); });

const SECRET = "whsec_" + "a1".repeat(24);

describe("novo endpoint", () => {
  it("começa com todos os eventos, mostra para onde vai o aviso e grava a lista inteira", async () => {
    const onSave = vi.fn().mockResolvedValue({ ok: true, secret: SECRET, endpointId: "w9" });
    render(<EndpointDialog target={{ mode: "create" }} existingUrls={[]} onOpenChange={() => {}} onSave={onSave} />);
    expect(screen.getByRole("radio", { name: /Todos os eventos/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.change(screen.getByLabelText("URL do seu servidor"), { target: { value: "https://api.loja.com/hooks" } });
    expect(screen.getByText("api.loja.com")).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar endpoint" })); });
    expect(onSave).toHaveBeenCalledWith({ url: "https://api.loja.com/hooks", events: ALL_EVENTS });
  });

  it("recusa na tela o IP que o banco recusaria", () => {
    const onSave = vi.fn();
    render(<EndpointDialog target={{ mode: "create" }} existingUrls={[]} onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("URL do seu servidor"), { target: { value: "https://8.8.8.8/hooks" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar endpoint" }));
    expect(screen.getByRole("alert").textContent).toMatch(/endereço IP/);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("Escolher mostra os eventos e não deixa salvar sem nenhum", async () => {
    const onSave = vi.fn().mockResolvedValue({ ok: true });
    render(<EndpointDialog target={{ mode: "create" }} existingUrls={[]} onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("URL do seu servidor"), { target: { value: "https://api.loja.com/hooks" } });
    fireEvent.click(screen.getByRole("radio", { name: /Escolher/ }));
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(ALL_EVENTS.length);
    for (const b of boxes) fireEvent.click(b);
    fireEvent.click(screen.getByRole("button", { name: "Criar endpoint" }));
    expect(screen.getByRole("alert").textContent).toBe("Escolha pelo menos um evento.");
    fireEvent.click(screen.getByRole("checkbox", { name: /Reembolso/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar endpoint" })); });
    expect(onSave).toHaveBeenCalledWith({ url: "https://api.loja.com/hooks", events: ["payment.refunded"] });
  });

  it("depois de criar, o mesmo popup mostra a chave; fechar sem copiar pede confirmação", async () => {
    const onOpenChange = vi.fn();
    const onTest = vi.fn();
    render(<EndpointDialog target={{ mode: "create" }} existingUrls={[]} onOpenChange={onOpenChange} onTest={onTest} onSave={async () => ({ ok: true, secret: SECRET, endpointId: "w9" })} />);
    fireEvent.change(screen.getByLabelText("URL do seu servidor"), { target: { value: "https://api.loja.com/hooks" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Criar endpoint" })); });
    expect(await screen.findByText("Endpoint criado")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Chave de assinatura" }).textContent).toContain(SECRET);
    fireEvent.click(screen.getByRole("button", { name: "Concluir" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/ainda não copiou a chave de assinatura/);
    fireEvent.click(screen.getByRole("button", { name: "Copiar: Chave de assinatura" }));
    await screen.findByText("Copiada");
    fireEvent.click(screen.getByRole("button", { name: /Enviar um teste/ }));
    expect(onTest).toHaveBeenCalledWith("w9");
  });

  it("editar abre com os eventos salvos e não mostra o aviso da chave", () => {
    render(<EndpointDialog target={{ mode: "edit", id: "w1", url: "https://api.loja.com/h", events: ["payment.approved"] }} existingUrls={[]} onOpenChange={() => {}} onSave={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Escolher/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: /Pagamento aprovado/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText(/chave de assinatura/)).toBeNull();
  });
});

describe("nova chave de assinatura", () => {
  it("só fecha de primeira depois de copiar", async () => {
    const onClose = vi.fn();
    render(<WebhookSecretDialog value={{ url: "https://api.loja.com/h", secret: SECRET, rotated: true }} onClose={onClose} />);
    expect(screen.getByText(/A chave anterior parou de valer agora/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copiar: Chave de assinatura" }));
    await screen.findByText("Copiada");
    fireEvent.click(screen.getByRole("button", { name: "Já guardei a chave" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

const row = (over: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: "d-123", webhook_config_id: "w1", transaction_id: null, event: "payment.approved", attempt: 5, status: "exhausted",
  response_status: 404, error: null, next_retry_at: null, delivered_at: null, created_at: "2026-12-18T12:00:00Z", ...over,
});

describe("popup de uma entrega", () => {
  it("webhook que falhou: código, o que fazer, cabeçalhos e Reenviar", () => {
    detail.data = { payload: { event: "payment.approved" }, response_body: "Not Found" };
    const onResend = vi.fn();
    render(<DeliveryDialog delivery={row()} source="webhook" target="api.loja.com" onClose={() => {}} onResend={onResend} />);
    expect(screen.getByText("404")).toBeInTheDocument();
    expect(screen.getByText(/não encontrou essa URL/)).toBeInTheDocument();
    expect(screen.getByText("X-Venxpay-Delivery")).toBeInTheDocument();
    expect(screen.getByText("Not Found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar" }));
    expect(onResend).toHaveBeenCalled();
  });

  it("endpoint pausado: Reenviar desligado com o motivo", () => {
    render(<DeliveryDialog delivery={row()} source="webhook" target="api.loja.com" onClose={() => {}} onResend={() => {}} resendBlocked="Reative o endpoint para reenviar." />);
    expect(screen.getByRole("button", { name: "Reenviar" })).toBeDisabled();
    expect(screen.getByText("Reative o endpoint para reenviar.")).toBeInTheDocument();
  });

  it("na fila não diz 0 de 5 tentativas", () => {
    render(<DeliveryDialog delivery={row({ status: "pending", attempt: 0, response_status: null })} source="webhook" target="api.loja.com" onClose={() => {}} />);
    expect(screen.getByText("Nenhuma ainda")).toBeInTheDocument();
  });

  it("app: entrega pulada aparece como pulada, sem o texto interno em inglês como resposta", async () => {
    detail.data = { payload: { event: "Purchase" }, response_body: "skipped: event not relevant for Spedy" };
    render(<DeliveryDialog delivery={row({ status: "delivered", attempt: 1, response_status: 200, event: "Refund" })} source="app" target="Spedy" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/não se aplica a este app/)).toBeInTheDocument());
    expect(screen.getByText("Pulada")).toBeInTheDocument();
    expect(screen.queryByText(/O app respondeu 200/)).toBeNull();
    expect(screen.queryByText(/skipped:/)).toBeNull();
  });
});
