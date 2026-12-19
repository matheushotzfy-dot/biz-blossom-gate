import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { ConfirmDialog, useConfirm, useReason } from "@/components/seller-ui/confirm";
import { ChoiceGrid, CopyField, DialogBody, DialogError, DialogFoot, DialogHead, FormField, fieldAria, focusWithoutKeyboard } from "@/components/seller-ui/form";
import { keyboardInset, watchKeyboard } from "@/components/seller-ui/keyboardInset";
import { maskBRL, parseBRL } from "@/components/seller-ui/money";
import { Dialog, DialogContent } from "@/components/ui/dialog";

describe("ConfirmDialog", () => {
  it("confirma sem fechar sozinho e mostra o título e o texto", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(<ConfirmDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} title="Remover este link?" description="Ele deixa de existir." confirmLabel="Remover link" />);
    expect(screen.getByText("Remover este link?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remover link" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("ocupado: trava os dois botões e não fecha por Esc", () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog open busy onOpenChange={onOpenChange} onConfirm={() => {}} title="Apagar?" />);
    expect((screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Aguarde/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("Cancelar pede para fechar", () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog open onOpenChange={onOpenChange} onConfirm={() => {}} title="Apagar?" cancelLabel="Manter" />);
    fireEvent.click(screen.getByRole("button", { name: "Manter" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

function ConfirmHarness({ onDone }: { onDone: (v: boolean) => void }) {
  const { ask, dialog } = useConfirm();
  return <>{dialog}<button onClick={() => { void ask({ title: "Excluir este gasto?", confirmLabel: "Excluir gasto" }).then(onDone); }}>abrir</button></>;
}

describe("useConfirm (no lugar de window.confirm)", () => {
  it("resolve true ao confirmar", async () => {
    const done = vi.fn();
    render(<ConfirmHarness onDone={done} />);
    fireEvent.click(screen.getByText("abrir"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Excluir gasto" })); });
    expect(done).toHaveBeenCalledWith(true);
  });
  it("resolve false ao cancelar", async () => {
    const done = vi.fn();
    render(<ConfirmHarness onDone={done} />);
    fireEvent.click(screen.getByText("abrir"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Cancelar" })); });
    expect(done).toHaveBeenCalledWith(false);
  });
});

function ReasonHarness({ onDone, min = 5 }: { onDone: (v: string | null) => void; min?: number }) {
  const { ask, dialog } = useReason();
  return <>{dialog}<button onClick={() => { void ask({ title: "Motivo da recusa", minLength: min, confirmLabel: "Recusar" }).then(onDone); }}>abrir</button></>;
}

describe("useReason (no lugar de window.prompt)", () => {
  it("barra texto curto e devolve o motivo sem espaços nas pontas", async () => {
    const done = vi.fn();
    render(<ReasonHarness onDone={done} />);
    fireEvent.click(screen.getByText("abrir"));
    const box = await screen.findByLabelText("Motivo");
    fireEvent.change(box, { target: { value: "abc" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Recusar" })); });
    expect(screen.getByText("Escreva pelo menos 5 caracteres.")).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "  documento ilegível  " } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Recusar" })); });
    expect(done).toHaveBeenCalledWith("documento ilegível");
  });
  it("cancelar devolve null", async () => {
    const done = vi.fn();
    render(<ReasonHarness onDone={done} />);
    fireEvent.click(screen.getByText("abrir"));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Cancelar" })); });
    expect(done).toHaveBeenCalledWith(null);
  });
  it("um segundo pedido abre com o campo vazio", async () => {
    const done = vi.fn();
    render(<ReasonHarness onDone={done} min={1} />);
    fireEvent.click(screen.getByText("abrir"));
    fireEvent.change(await screen.findByLabelText("Motivo"), { target: { value: "primeiro" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Recusar" })); });
    fireEvent.click(screen.getByText("abrir"));
    expect(((await screen.findByLabelText("Motivo")) as HTMLTextAreaElement).value).toBe("");
  });
});

function ChoiceHarness() {
  const [v, setV] = useState<"corrente" | "poupanca">("corrente");
  return <ChoiceGrid<"corrente" | "poupanca"> label="Tipo de conta" value={v} onChange={setV} options={[{ value: "corrente", label: "Conta corrente" }, { value: "poupanca", label: "Poupança" }]} />;
}

describe("ChoiceGrid", () => {
  it("é um radiogroup com um item marcado por vez", () => {
    render(<ChoiceHarness />);
    const [a, b] = screen.getAllByRole("radio");
    expect(a.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(b);
    expect(a.getAttribute("aria-checked")).toBe("false");
    expect(b.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radiogroup", { name: "Tipo de conta" })).toBeTruthy();
  });
});

describe("DialogFoot", () => {
  it("com resumo à esquerda, os botões ficam à direita", () => {
    render(<DialogFoot lead={<p>R$ 49,90 por mês</p>}><button>Criar</button></DialogFoot>);
    expect(screen.getByText("R$ 49,90 por mês")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Criar" })).toBeTruthy();
  });
  it("DialogBody rola e DialogFoot não (estrutura que mantém o rodapé fixo)", () => {
    const { container } = render(<><DialogBody>x</DialogBody><DialogFoot>y</DialogFoot></>);
    expect(container.firstElementChild?.className).toMatch(/overflow-y-auto/);
    expect(container.lastElementChild?.className).toMatch(/shrink-0/);
  });
});

describe("ConfirmDialog com ação demorada", () => {
  it("trava os botões enquanto a promessa não termina e não repete a ação no segundo clique", async () => {
    let finish: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<ConfirmDialog open onOpenChange={() => {}} onConfirm={onConfirm} title="Revogar esta chave?" confirmLabel="Revogar chave" busyLabel="Revogando…" />);
    const button = screen.getByRole("button", { name: "Revogar chave" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: /Revogando/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { finish(); });
    expect((screen.getByRole("button", { name: "Revogar chave" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("useReason pelo teclado", () => {
  it("Ctrl+Enter envia o motivo", async () => {
    const done = vi.fn();
    render(<ReasonHarness onDone={done} />);
    fireEvent.click(screen.getByText("abrir"));
    const box = await screen.findByLabelText("Motivo");
    fireEvent.change(box, { target: { value: "comprovante errado" } });
    await act(async () => { fireEvent.keyDown(box, { key: "Enter", ctrlKey: true }); });
    expect(done).toHaveBeenCalledWith("comprovante errado");
  });
});

function WideChoice({ onPick }: { onPick?: (v: string) => void }) {
  const [v, setV] = useState("pix");
  return <ChoiceGrid label="Forma" value={v} onChange={(next) => { setV(next); onPick?.(next); }} options={[{ value: "pix", label: "Pix" }, { value: "boleto", label: "Boleto", disabled: true }, { value: "cartao", label: "Cartão de crédito", description: "Parcelado em até 12 vezes" }]} />;
}

describe("ChoiceGrid pelo teclado", () => {
  it("só a opção marcada entra no Tab e as setas trocam a escolha, pulando a desligada", () => {
    const picked = vi.fn();
    render(<WideChoice onPick={picked} />);
    const [pix, boleto, cartao] = screen.getAllByRole("radio") as HTMLButtonElement[];
    expect(pix.tabIndex).toBe(0);
    expect(cartao.tabIndex).toBe(-1);
    expect(boleto.disabled).toBe(true);
    fireEvent.keyDown(pix, { key: "ArrowRight" });
    expect(picked).toHaveBeenLastCalledWith("cartao");
    expect(cartao.getAttribute("aria-checked")).toBe("true");
    expect(cartao.tabIndex).toBe(0);
    expect(document.activeElement).toBe(cartao);
    fireEvent.keyDown(cartao, { key: "ArrowDown" });
    expect(picked).toHaveBeenLastCalledWith("pix");
    fireEvent.keyDown(pix, { key: "End" });
    expect(picked).toHaveBeenLastCalledWith("cartao");
  });
  it("mostra o texto inteiro (não corta com reticências)", () => {
    render(<WideChoice />);
    expect(screen.getByText("Parcelado em até 12 vezes").className).not.toMatch(/truncate/);
  });
});

describe("peças do formulário", () => {
  it("FormField liga rótulo, erro e campo; o erro vence a dica", () => {
    const { rerender } = render(<FormField id="f-nome" label="Nome" hint="Só você vê." optional><input {...fieldAria("f-nome", null, true)} /></FormField>);
    const input = screen.getByLabelText("Nome");
    expect(input.getAttribute("aria-describedby")).toBe("f-nome-msg");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByText("opcional")).toBeTruthy();
    rerender(<FormField id="f-nome" label="Nome" hint="Só você vê." error="Informe o nome"><input {...fieldAria("f-nome", "Informe o nome", true)} /></FormField>);
    expect(screen.getByLabelText("Nome").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Informe o nome");
    expect(screen.queryByText("Só você vê.")).toBeNull();
  });

  it("DialogError é um alerta com o texto inteiro, com título opcional", () => {
    render(<DialogError title="Não foi possível salvar">Esse endereço já está em uso.</DialogError>);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Não foi possível salvarEsse endereço já está em uso.");
  });

  it("DialogError continua sendo um <p role=alert> com o texto direto nele (telas e testes procuram assim)", () => {
    render(<DialogError>Escolha quem ganha a disputa.</DialogError>);
    expect(screen.getByText("Escolha quem ganha a disputa.", { selector: "p[role=alert]" })).toBeTruthy();
  });

  it("DialogHead sem apoio não repete o título nem deixa texto solto", () => {
    render(<Dialog open><DialogContent><DialogHead icon={<span />} title="Nova chave" /></DialogContent></Dialog>);
    expect(screen.getAllByText("Nova chave")).toHaveLength(1);
  });

  it("CopyField copia o valor e avisa no próprio botão", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const onCopied = vi.fn();
    render(<CopyField label="Endereço do link" value="https://exemplo.com/pl/consultoria" onCopied={onCopied} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copiar: Endereço do link" })); });
    expect(writeText).toHaveBeenCalledWith("https://exemplo.com/pl/consultoria");
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Copiar: Endereço do link" }).textContent).toBe("Copiado");
  });

  it("CopyField diz o que fazer quando o navegador não deixa copiar", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("negado")) } });
    render(<CopyField label="Chave" value="sk_live_x" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copiar: Chave" })); });
    expect(screen.getByText("Não foi possível copiar. Selecione o texto e copie.")).toBeTruthy();
  });
});

describe("campo de reais", () => {
  it("zero vira campo vazio, para o Backspace conseguir limpar", () => {
    expect(maskBRL("0,0")).toBe("");
    expect(maskBRL("000")).toBe("");
    expect(maskBRL("0,05")).toBe("0,05");
    expect(maskBRL("1.234,56")).toBe("1.234,56");
    expect(parseBRL("")).toBe(0);
  });
});

describe("teclado do celular", () => {
  it("mede o que o teclado cobre e ignora barra do navegador e zoom", () => {
    expect(keyboardInset({ height: 508, offsetTop: 0 }, 844)).toBe(336);
    expect(keyboardInset({ height: 400, offsetTop: 108 }, 844)).toBe(336);
    expect(keyboardInset({ height: 790, offsetTop: 0 }, 844)).toBe(0);
    expect(keyboardInset({ height: 300, offsetTop: 0, scale: 2 }, 844)).toBe(0);
    expect(keyboardInset(null, 844)).toBe(0);
  });

  it("grava a medida no <html> enquanto o teclado está aberto e limpa quando fecha", () => {
    const listeners: Record<string, () => void> = {};
    const vv = { height: 844, offsetTop: 0, scale: 1, addEventListener: (name: string, fn: () => void) => { listeners[name] = fn; }, removeEventListener: () => {} };
    const root = document.documentElement;
    Object.defineProperty(root, "clientHeight", { configurable: true, value: 844 });
    const fakeWindow = { visualViewport: vv, document, requestAnimationFrame: (fn: () => void) => { fn(); return 0; }, HTMLElement } as unknown as Window;
    const stop = watchKeyboard(fakeWindow);
    expect(root.classList.contains("vp-kb-open")).toBe(false);
    vv.height = 508; listeners.resize();
    expect(root.style.getPropertyValue("--vp-kb")).toBe("336px");
    expect(root.classList.contains("vp-kb-open")).toBe(true);
    vv.height = 844; listeners.resize();
    expect(root.style.getPropertyValue("--vp-kb")).toBe("");
    expect(root.classList.contains("vp-kb-open")).toBe(false);
    stop();
  });

  it("focusWithoutKeyboard só age em tela de toque", () => {
    const original = window.matchMedia;
    const event = (el: HTMLElement) => ({ currentTarget: el, target: el, preventDefault: vi.fn() }) as unknown as Event & { preventDefault: ReturnType<typeof vi.fn> };
    const box = document.createElement("div"); box.tabIndex = -1; document.body.appendChild(box);
    window.matchMedia = ((q: string) => ({ matches: false, media: q })) as unknown as typeof window.matchMedia;
    const mouse = event(box); focusWithoutKeyboard(mouse);
    expect(mouse.preventDefault).not.toHaveBeenCalled();
    window.matchMedia = ((q: string) => ({ matches: true, media: q })) as unknown as typeof window.matchMedia;
    const touch = event(box); focusWithoutKeyboard(touch);
    expect(touch.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(box);
    window.matchMedia = original;
    box.remove();
  });
});
