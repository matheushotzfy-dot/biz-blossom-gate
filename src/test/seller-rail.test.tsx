import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { SellerRail } from "@/components/seller-shell/SellerRail";

vi.mock("@/hooks/useSupportUnread", () => ({ useSupportUnread: () => 0 }));
vi.mock("@/lib/routePrefetch", () => ({ prefetchRoute: () => {} }));

function Where() { return <p data-testid="where">{useLocation().pathname}</p>; }
const setup = (path: string) => render(<MemoryRouter initialEntries={[path]}><SellerRail /><Where /></MemoryRouter>);

describe("menu lateral", () => {
  it("abre os atalhos da seção da página e recolhe ao clicar de novo, sem sair da página", () => {
    setup("/vendas/produtos");
    const btn = screen.getByRole("button", { name: "Produtos" });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Meus produtos")).toBeTruthy();

    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Meus produtos")).toBeNull();
    expect(screen.getByTestId("where").textContent).toBe("/vendas/produtos");

    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Meus produtos")).toBeTruthy();
  });

  it("ir para outra seção abre a de destino e fecha a anterior", () => {
    setup("/vendas/produtos");
    fireEvent.click(screen.getByRole("link", { name: /Financeiro/ }));
    expect(screen.getByTestId("where").textContent).toBe("/financeiro/saques");
    expect(screen.getByRole("button", { name: "Financeiro" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Saldo e saques")).toBeTruthy();
    expect(screen.queryByText("Meus produtos")).toBeNull();
  });

  it("depois de recolher, outra seção continua abrindo normalmente", () => {
    setup("/vendas/produtos");
    fireEvent.click(screen.getByRole("button", { name: "Produtos" }));
    fireEvent.click(screen.getByRole("link", { name: /Marketing/ }));
    expect(screen.getByRole("button", { name: "Marketing" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Cupons")).toBeTruthy();
  });

  it("seção sem atalhos continua sendo um link", () => {
    setup("/vendas/produtos");
    expect(screen.getByRole("link", { name: "Início" }).getAttribute("href")).toBe("/dashboard");
  });
});

// O jsdom não tem PointerEvent; sem ele o tipo do ponteiro (mouse ou toque) não chega ao componente.
if (typeof window.PointerEvent === "undefined") {
  class PointerEventShim extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? ""; }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventShim;
}

describe("menu lateral: fixar e soltar", () => {
  const rail = () => screen.getByRole("complementary", { name: "Menu principal" });

  it("vem fixado e aberto; soltar guarda a escolha e o menu recolhe quando o mouse sai", async () => {
    localStorage.clear();
    setup("/dashboard");
    expect(rail().getAttribute("data-open")).toBe("true");
    fireEvent.pointerMove(rail(), { pointerType: "mouse" });
    fireEvent.click(screen.getByRole("button", { name: "Soltar o menu" }));
    expect(localStorage.getItem("vp-rail-pinned")).toBe("0");
    // Continua aberto enquanto o mouse está em cima.
    expect(rail().getAttribute("data-open")).toBe("true");
    expect(screen.getByRole("button", { name: "Fixar o menu aberto" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.pointerLeave(rail(), { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 320));
    expect(rail().getAttribute("data-open")).toBe("false");
  });

  it("solto, abre ao passar o mouse (não ao só atravessar), e fixar de novo segura aberto", async () => {
    localStorage.setItem("vp-rail-pinned", "0");
    setup("/dashboard");
    expect(rail().getAttribute("data-open")).toBe("false");
    // Atravessou e saiu antes do tempo: não abre.
    fireEvent.pointerMove(rail(), { pointerType: "mouse" });
    fireEvent.pointerLeave(rail(), { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 120));
    expect(rail().getAttribute("data-open")).toBe("false");
    // Ficou em cima: abre.
    fireEvent.pointerMove(rail(), { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 120));
    expect(rail().getAttribute("data-open")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Fixar o menu aberto" }));
    expect(localStorage.getItem("vp-rail-pinned")).toBe("1");
    fireEvent.pointerLeave(rail(), { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 320));
    expect(rail().getAttribute("data-open")).toBe("true");
    localStorage.clear();
  });

  it("solto e aberto, o Esc recolhe", async () => {
    localStorage.setItem("vp-rail-pinned", "0");
    setup("/dashboard");
    fireEvent.pointerMove(rail(), { pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 120));
    expect(rail().getAttribute("data-open")).toBe("true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(rail().getAttribute("data-open")).toBe("false");
    localStorage.clear();
  });
});
