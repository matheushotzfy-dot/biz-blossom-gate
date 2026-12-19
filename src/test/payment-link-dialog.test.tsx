import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { PaymentLinkDialog } from "@/features/payment-links/PaymentLinkDialog";
import { LinkSaveError } from "@/features/payment-links/linkModel";
import { paymentLinkToDraft, toLocalInput, type PaymentLink } from "@/features/payment-links/types";
import { maskBRL, parseBRL, toMaskedBRL } from "@/components/seller-ui/money";

const perms = { accept_pix: true, accept_card: true, accept_boleto: false };

type Props = Parameters<typeof PaymentLinkDialog>[0];
function open(over: Partial<Props> = {}) {
  const onSubmit = vi.fn().mockResolvedValue({ slug: "consultoria" });
  const onOpenChange = vi.fn();
  const view = render(<PaymentLinkDialog open busy={false} permissions={perms} editing={null} onOpenChange={onOpenChange} onSubmit={onSubmit} {...over} />);
  return { onSubmit, onOpenChange, ...view };
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Criar link$|Salvar alterações/ })); }); };
const preview = () => within(screen.getByTestId("link-preview"));
const text = (el: HTMLElement) => (el.textContent ?? "").replace(/\u00a0/g, " ");

const LINK = {
  id: "pl1", user_id: "u1", title: "Mentoria em grupo", description: "Seis encontros.", amount: 197, slug: "mentoria-em-grupo", cover_url: "https://x.supabase.co/storage/v1/object/public/payment-link-covers/u1/capa.png",
  accept_pix: true, accept_card: true, accept_boleto: false, max_uses: 20, current_uses: 14, expires_at: null, pix_expiration_minutes: 45, instructions: null, redirect_url: null,
} as unknown as PaymentLink;

describe("máscara de valor", () => {
  it("empurra os centavos e volta para número", () => {
    expect(maskBRL("45000")).toBe("450,00");
  });
});

describe("expiração no horário local", () => {
  it("ISO vira o valor local do campo e não UTC", () => {
    const local = new Date(2026, 11, 1, 15, 30);
    expect(toLocalInput(local.toISOString())).toBe("2026-12-01T15:30");
  });
  it("editar e salvar sem mexer não desloca a validade", () => {
    const iso = new Date(2026, 11, 1, 21, 45).toISOString();
    const draft = paymentLinkToDraft({ amount: 450, title: "x", slug: "x", expires_at: iso } as unknown as PaymentLink, perms);
    expect(new Date(draft.expires_at).toISOString()).toBe(iso);
    expect(draft.amount).toBe("450,00");
  });
  it("sem data e data inválida ficam vazias", () => {
    expect(toLocalInput(null)).toBe("");
    expect(toLocalInput("lixo")).toBe("");
  });
  it("valor mascarado ida e volta", () => {
    expect(toMaskedBRL(89.9)).toBe("89,90");
    expect(parseBRL(toMaskedBRL(1997))).toBe(1997);
  });
});

describe("PaymentLinkDialog: criar", () => {
  it("mostra o erro em cada campo e não envia", async () => {
    const { onSubmit } = open();
    await send();
    expect(screen.getByText("Informe um título com pelo menos 3 caracteres")).toBeTruthy();
    expect(screen.getByText("O valor mínimo é R$ 1,00")).toBeTruthy();
    expect(screen.getByLabelText("Título").getAttribute("aria-invalid")).toBe("true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("corrigir o campo tira o erro dele", async () => {
    open();
    await send();
    type("Título", "Consultoria premium");
    expect(screen.queryByText("Informe um título com pelo menos 3 caracteres")).toBeNull();
    expect(screen.getByText("O valor mínimo é R$ 1,00")).toBeTruthy();
  });

  it("a prévia acompanha o que a pessoa digita", () => {
    open();
    expect(preview().getByText("Título da cobrança")).toBeTruthy();
    type("Título", "Consultoria Premium Ágil");
    type("Valor", "45000");
    type("Descrição", "Uma hora por videochamada.");
    expect((screen.getByLabelText("Valor") as HTMLInputElement).value).toBe("450,00");
    expect(preview().getAllByText("Consultoria Premium Ágil").length).toBeGreaterThan(0);
    expect(preview().getByText("Uma hora por videochamada.")).toBeTruthy();
    expect(text(screen.getByTestId("link-preview"))).toContain("R$ 450,00");
    expect(text(screen.getByTestId("link-preview"))).toContain("/pl/consultoria-premium-agil");
    expect(preview().getByText("Aceita Pix")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Aceitar Cartão" }));
    expect(preview().getByText("Aceita Pix ou cartão de crédito")).toBeTruthy();
  });

  it("envia o que foi preenchido, com o endereço tirado do título, e mostra o link pronto para copiar", async () => {
    const { onSubmit, onOpenChange } = open();
    onSubmit.mockResolvedValueOnce({ slug: "consultoria-premium-agil" });
    type("Título", "Consultoria Premium Ágil");
    type("Valor", "45000");
    await send();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [draft, cover] = onSubmit.mock.calls[0];
    expect(draft).toMatchObject({ title: "Consultoria Premium Ágil", amount: "450,00", slug: "consultoria-premium-agil", accept_pix: true, accept_card: false, max_uses: "", expires_at: "", pix_expiration_minutes: "30" });
    expect(cover).toEqual({ file: null, removed: false });
    // não fecha: vira a tela do link pronto
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("Seu link está pronto")).toBeTruthy();
    expect(screen.getByText(/\/pl\/consultoria-premium-agil$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copiar link: Endereço do link" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir a página" }).getAttribute("href")).toBe("/pl/consultoria-premium-agil");
    expect(screen.getByRole("link", { name: "WhatsApp" }).getAttribute("href")).toContain(encodeURIComponent("/pl/consultoria-premium-agil"));
    fireEvent.click(screen.getByRole("button", { name: "Concluir" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("\"Criar outro link\" volta ao formulário vazio", async () => {
    open();
    type("Título", "Consultoria");
    type("Valor", "1000");
    await send();
    fireEvent.click(screen.getByRole("button", { name: "Criar outro link" }));
    expect((screen.getByLabelText("Título") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Valor") as HTMLInputElement).value).toBe("");
  });

  it("dois cliques seguidos enviam uma vez só e os botões travam enquanto grava", async () => {
    let finish: (v: { slug: string }) => void = () => {};
    const { onSubmit, onOpenChange } = open();
    onSubmit.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    type("Título", "Consultoria");
    type("Valor", "1000");
    const button = screen.getByRole("button", { name: "Criar link" });
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: /Criando/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => { finish({ slug: "consultoria" }); });
    expect(screen.getByText("Seu link está pronto")).toBeTruthy();
  });

  it("método não liberado fica desligado e travado", () => {
    open();
    const boleto = screen.getByRole("switch", { name: "Aceitar Boleto" });
    expect((boleto as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Ainda não liberado para a sua conta")).toBeTruthy();
  });

  it("sem nenhuma forma de pagamento ligada avisa e não envia", async () => {
    const { onSubmit } = open();
    type("Título", "Consultoria");
    type("Valor", "1000");
    fireEvent.click(screen.getByRole("switch", { name: "Aceitar Pix" }));
    await send();
    expect(screen.getByText("Ative pelo menos uma forma de pagamento")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("falha do servidor aparece no próprio diálogo", async () => {
    const { onSubmit } = open();
    onSubmit.mockRejectedValueOnce(new Error("Seu cadastro ainda está em análise. Você cria links de pagamento depois da aprovação."));
    type("Título", "Consultoria");
    type("Valor", "1000");
    await send();
    expect((await screen.findByRole("alert")).textContent).toContain("Seu cadastro ainda está em análise");
    // dá para tentar de novo
    expect((screen.getByRole("button", { name: "Criar link" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("endereço em uso abre o bloco do endereço e marca o campo", async () => {
    const { onSubmit } = open();
    onSubmit.mockRejectedValueOnce(new LinkSaveError("Esse endereço já está em uso. Escolha outro endereço para o link.", "slug"));
    type("Título", "Consultoria");
    type("Valor", "1000");
    expect(screen.getByRole("button", { name: /Capa e endereço/ }).getAttribute("aria-expanded")).toBe("false");
    await send();
    expect(screen.getByRole("button", { name: /Capa e endereço/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Endereço do link").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Esse endereço já está em uso. Escolha outro endereço para o link.")).toBeTruthy();
  });

  it("o endereço digitado já sai sem acento, espaço nem maiúscula", () => {
    open();
    type("Endereço do link", "Minha Sessão VIP");
    expect((screen.getByLabelText("Endereço do link") as HTMLInputElement).value).toBe("minha-sessao-vip");
  });

  it("atalhos de validade e de limite preenchem os campos", async () => {
    const { onSubmit } = open();
    type("Título", "Consultoria");
    type("Valor", "1000");
    fireEvent.click(screen.getByRole("button", { name: /Validade e limite/ }));
    fireEvent.click(screen.getByRole("button", { name: "7 dias" }));
    fireEvent.click(screen.getByRole("button", { name: "Um só" }));
    expect(screen.getByRole("button", { name: /Validade e limite/ }).textContent).toContain("um pagamento só");
    fireEvent.click(screen.getByRole("button", { name: /Na hora de pagar e depois/ }));
    fireEvent.click(screen.getByRole("button", { name: "1 hora" }));
    const before = Date.now();
    await send();
    const [draft] = onSubmit.mock.calls[0];
    expect(draft.max_uses).toBe("1");
    expect(draft.pix_expiration_minutes).toBe("60");
    const days = (new Date(draft.expires_at).getTime() - before) / 864e5;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
  });

  it("\"Escolher data\" no passado é recusada dentro do bloco", async () => {
    const { onSubmit } = open();
    type("Título", "Consultoria");
    type("Valor", "1000");
    fireEvent.click(screen.getByRole("button", { name: /Validade e limite/ }));
    fireEvent.click(screen.getByRole("button", { name: "Escolher data" }));
    type("Dia e hora em que o link deixa de valer", "2020-01-01T10:00");
    // a pessoa fecha o bloco e tenta enviar: ele reabre com o erro
    fireEvent.click(screen.getByRole("button", { name: /Validade e limite/ }));
    await send();
    expect(screen.getByText("A validade precisa ser uma data futura")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Validade e limite/ }).getAttribute("aria-expanded")).toBe("true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("capa com tipo errado é recusada com o motivo, dentro do popup", () => {
    open();
    const input = screen.getByLabelText("Arquivo da capa");
    fireEvent.change(input, { target: { files: [new File(["x"], "contrato.pdf", { type: "application/pdf" })] } });
    expect(screen.getByText("Use uma imagem JPG, PNG ou WebP.")).toBeTruthy();
  });

  it("avisa quando o valor passa do limite por venda da conta, sem impedir", async () => {
    const { onSubmit } = open({ maxTicket: 200 });
    type("Título", "Consultoria");
    type("Valor", "45000");
    expect(text(screen.getByRole("status"))).toContain("limite por venda da sua conta, que é R$ 200,00");
    await send();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("as formas liberadas chegam depois de abrir e NÃO apagam o que já foi digitado", () => {
    const none = { accept_pix: false, accept_card: false, accept_boleto: false };
    const { rerender } = open({ permissions: none, permissionsPending: true });
    type("Título", "Consultoria que eu já digitei");
    expect((screen.getByRole("switch", { name: "Aceitar Pix" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<PaymentLinkDialog open busy={false} permissions={{ ...perms }} editing={null} onOpenChange={() => {}} onSubmit={async () => ({ slug: "x" })} />);
    expect((screen.getByLabelText("Título") as HTMLInputElement).value).toBe("Consultoria que eu já digitei");
    expect(screen.getByRole("switch", { name: "Aceitar Pix" }).getAttribute("aria-checked")).toBe("true");
  });

  it("Cancelar fecha sem enviar", () => {
    const { onSubmit, onOpenChange } = open();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("PaymentLinkDialog: editar", () => {
  it("abre com tudo o que o link tem, inclusive o que mora nos blocos fechados", () => {
    open({ editing: LINK });
    expect((screen.getByLabelText("Título") as HTMLInputElement).value).toBe("Mentoria em grupo");
    expect((screen.getByLabelText("Valor") as HTMLInputElement).value).toBe("197,00");
    expect((screen.getByLabelText("Número de pagamentos") as HTMLInputElement).value).toBe("20");
    expect((screen.getByLabelText("Validade do Pix em minutos") as HTMLInputElement).value).toBe("45");
    expect(screen.getByRole("button", { name: /Validade e limite/ }).textContent).toContain("até 20 pagamentos");
    expect(screen.getByRole("button", { name: /Na hora de pagar e depois/ }).textContent).toContain("Pix vale 45 minutos");
    // a prévia desconta os pagamentos já feitos, como a página pública
    expect(text(screen.getByTestId("link-preview"))).toContain("6 vagas");
  });

  it("remover a capa avisa quem salva (antes a capa antiga voltava)", async () => {
    const { onSubmit, onOpenChange } = open({ editing: LINK });
    fireEvent.click(screen.getByRole("button", { name: /Capa e endereço/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remover capa" }));
    await send();
    expect(onSubmit.mock.calls[0][1]).toEqual({ file: null, removed: true });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("trocar o endereço avisa que o antigo para de abrir", () => {
    open({ editing: LINK });
    type("Endereço do link", "mentoria-turma-2");
    expect(screen.getByText(/Quem já recebeu o endereço antigo \(\/pl\/mentoria-em-grupo\)/)).toBeTruthy();
  });

  it("link já vencido deixa trocar o título sem mexer na data", async () => {
    const expired = { ...LINK, expires_at: new Date(Date.now() - 3 * 864e5).toISOString() } as PaymentLink;
    const { onSubmit } = open({ editing: expired });
    type("Título", "Mentoria em grupo, turma 2");
    await send();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].title).toBe("Mentoria em grupo, turma 2");
  });
});
