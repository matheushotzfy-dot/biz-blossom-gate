import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn(async () => ({ data: null, error: null })), auth: { getSession: async () => ({ data: { session: null } }) } },
}));

import { ItemCell } from "@/features/admin-products/catalog";
import { DeleteDialog } from "@/features/admin-errors/DeleteDialog";

afterEach(() => cleanup());

const LONG = "Curso de Tráfego Pago do Zero com Mentoria Individual e Comunidade";

describe("nome longo nas listas de Produtos, Ranking e Cursos (ItemCell)", () => {
  it("o nome inteiro fica no texto (leitor de tela) e no balão do mouse, com o apoio", () => {
    render(<ItemCell url={null} name={LONG} sub="Loja do Caio, R$ 497,00" />);
    const name = screen.getByText(LONG);
    expect(name).toHaveClass("cat-name");
    expect(name.closest(".cat-item")).toHaveAttribute("title", `${LONG}\nLoja do Caio, R$ 497,00`);
  });

  it("apoio que não é texto: o balão leva só o nome", () => {
    render(<ItemCell url={null} name={LONG} sub={<b>apoio</b>} />);
    expect(screen.getByText(LONG).closest(".cat-item")).toHaveAttribute("title", LONG);
  });
});

describe("popup de apagar erros resolvidos", () => {
  const wrap = (ui: ReactNode) => <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;

  it("abre com a primeira opção marcada e o foco nela, mesmo quando a opção dos antigos só fica disponível depois", () => {
    // Montado fechado enquanto o resumo carrega (sem antigos), aberto depois com antigos: antes a escolha antiga
    // ("Todos os resolvidos") recebia o foco e a marca ia para a outra.
    const { rerender } = render(wrap(<DeleteDialog open={false} onClose={() => undefined} resolved={2} oldPossible={false} />));
    rerender(wrap(<DeleteDialog open onClose={() => undefined} resolved={2} oldPossible />));
    const old = screen.getByRole("radio", { name: /Resolvidos sem ocorrência há mais de 30 dias/ });
    const all = screen.getByRole("radio", { name: /Todos os resolvidos/ });
    expect(old).toHaveAttribute("aria-checked", "true");
    expect(all).toHaveAttribute("aria-checked", "false");
    expect(old).toHaveAttribute("tabindex", "0");
    expect(all).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).not.toBe(all);
  });

  it("sem erro antigo, a opção dos antigos fica travada e a marcada é Todos os resolvidos", () => {
    render(wrap(<DeleteDialog open onClose={() => undefined} resolved={2} oldPossible={false} />));
    expect(screen.getByRole("radio", { name: /Resolvidos sem ocorrência/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Todos os resolvidos/ })).toHaveAttribute("aria-checked", "true");
  });
});
