import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CreditCard, LayoutDashboard, Users, Wallet } from "lucide-react";

import { AdminShell, type ShellNavSection } from "@/features/admin-ui";
import { NAV_SECTIONS, searchTabs, tabPlace } from "@/pages/admin/adminNav";

const sections: ShellNavSection[] = [
  { id: "core", label: "Operacional", icon: LayoutDashboard, items: [{ id: "god-mode", label: "Visão geral", icon: LayoutDashboard }, { id: "sellers", label: "Sellers", icon: Users }] },
  { id: "treasury", label: "Financeiro", icon: Wallet, items: [{ id: "withdrawals", label: "Saques", icon: Wallet }, { id: "transactions", label: "Transações", icon: CreditCard }] },
];

const setWide = (wide: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes("min-width"), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};

function renderShell(over: Partial<React.ComponentProps<typeof AdminShell>> = {}) {
  const onNavigate = vi.fn();
  const onLogout = vi.fn();
  render(
    <AdminShell tag="admin" sections={sections} activeId="god-mode" onNavigate={onNavigate}
      search={(q) => searchTabs(NAV_SECTIONS, q)} tabbar={[{ id: "god-mode", label: "Início", icon: LayoutDashboard }, { id: "withdrawals", label: "Saques", icon: Wallet }]}
      queues={[{ tabId: "withdrawals", label: "Saques na fila", count: 3, detail: "R$ 10,00" }]} queuesKnown
      account={{ name: "Ana", email: "ana@x.com" }} theme="light" onToggleTheme={vi.fn()} onLogout={onLogout} {...over}>
      <p>conteúdo</p>
    </AdminShell>,
  );
  return { onNavigate, onLogout };
}

beforeEach(() => { localStorage.clear(); setWide(true); });

describe("busca de telas", () => {
  it("acha por palavra-chave e por nome, sem acento, e diz a seção", () => {
    expect(searchTabs(NAV_SECTIONS, "kyc")[0]).toMatchObject({ id: "kyc", section: "Operacional" });
    expect(searchTabs(NAV_SECTIONS, "comissoes")[0].id).toBe("staff-commissions");
    expect(searchTabs(NAV_SECTIONS, "taxa").map((h) => h.id)).toContain("settings");
    expect(tabPlace("withdrawals")).toEqual({ section: "Financeiro", label: "Saques" });
  });
});

describe("AdminShell", () => {
  it("seção fechada soma o que espera decisão; a da tela aberta já vem aberta", () => {
    renderShell();
    const fin = screen.getByRole("button", { name: /Financeiro/ });
    expect(fin).toHaveAttribute("aria-expanded", "false");
    expect(within(fin).getByText("3")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Operacional/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Visão geral" })).toHaveAttribute("aria-current", "page");
  });

  it("abrir a seção só abre (não navega); clicar na tela navega", () => {
    const { onNavigate } = renderShell();
    fireEvent.click(screen.getByRole("button", { name: /Financeiro/ }));
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Telas do painel" })).getByRole("button", { name: /^Saques/ }));
    expect(onNavigate).toHaveBeenCalledWith("withdrawals");
  });

  it("'Buscar tela' com Enter abre o primeiro resultado", () => {
    const { onNavigate } = renderShell();
    const input = screen.getByRole("combobox", { name: "Buscar tela do painel" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "estorno" } });
    expect(screen.getByRole("listbox", { name: "Telas encontradas" })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledWith("refund-approvals");
  });

  it("a conta tem tema, avisos e sair com nome; sair chama o logout", () => {
    const { onLogout } = renderShell();
    expect(screen.getByRole("button", { name: "Mudar para o tema escuro" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Avisos: 3 itens esperam decisão/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sair do painel" }));
    expect(onLogout).toHaveBeenCalled();
  });

  it("abaixo de 1280px: menu é gaveta (fora do teclado enquanto fechado) e a barra de baixo abre", () => {
    setWide(false);
    renderShell();
    const menu = document.getElementById("au-menu")!;
    expect(menu.hasAttribute("inert")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Abrir o menu com todas as telas" }));
    expect(menu.hasAttribute("inert")).toBe(false);
    expect(within(screen.getByRole("navigation", { name: "Atalhos do painel" })).getByText("Início")).toBeTruthy();
  });
});
