import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { AdminButton, AdminShellContext, PageHeader, SearchInput, Segmented, Toolbar } from "@/features/admin-ui";

const shell = () => ({ crumb: { section: "Risco", label: "Abuso e logins" }, refresh: { run: vi.fn(), busy: false, lastSync: null, failed: false }, period: null });

describe("barra de filtros (conferência final)", () => {
  it("a busca fica fora do grupo dos seletores, que é o que desliza de lado no celular", () => {
    const { container } = render(
      <Toolbar>
        <SearchInput label="Buscar pedidos" placeholder="Seller" value="" onChange={() => {}} />
        <Segmented label="Situação" value="a" onChange={() => {}} options={[{ value: "a", label: "Todos" }, { value: "b", label: "Pendentes" }]} />
      </Toolbar>,
    );
    const search = screen.getByRole("searchbox", { name: "Buscar pedidos" });
    const group = container.querySelector(".au-toolbar-filters");
    expect(group).toBeTruthy();
    expect(group?.contains(search)).toBe(false);
    expect(group?.contains(screen.getByRole("button", { name: "Pendentes" }))).toBe(true);
    // A ordem de leitura continua: busca primeiro, depois os seletores.
    expect(search.compareDocumentPosition(screen.getByRole("button", { name: "Todos" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("só com a busca não cria o grupo vazio dos seletores", () => {
    const { container } = render(<Toolbar><SearchInput label="Buscar chamados" placeholder="Seller" value="" onChange={() => {}} /></Toolbar>);
    expect(container.querySelector(".au-toolbar-filters")).toBeNull();
    expect(screen.getByRole("searchbox", { name: "Buscar chamados" })).toBeTruthy();
  });

  it("busca digitada continua chegando a quem usa", () => {
    const onChange = vi.fn();
    render(<Toolbar><SearchInput label="Buscar" placeholder="x" value="" onChange={onChange} /><span>filtro</span></Toolbar>);
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar" }), { target: { value: "ana" } });
    expect(onChange).toHaveBeenCalledWith("ana");
  });
});

describe("cabeçalho com período próprio (conferência final)", () => {
  it("o período próprio fica antes do 'Atualizar' e das ações, como o período global", () => {
    render(
      <AdminShellContext.Provider value={shell()}>
        <PageHeader title="Abuso e logins" periodSlot={<button type="button">Últimas 24 horas</button>} actions={<AdminButton variant="primary">Liberar</AdminButton>} />
      </AdminShellContext.Provider>,
    );
    const slot = screen.getByRole("button", { name: "Últimas 24 horas" });
    const refresh = screen.getByRole("button", { name: "Atualizar" });
    const action = screen.getByRole("button", { name: "Liberar" });
    expect(slot.compareDocumentPosition(refresh) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(refresh.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sem casca nem ações, o período próprio sozinho já mostra a área da direita", () => {
    render(<PageHeader title="Abuso e logins" refresh={false} periodSlot={<button type="button">Últimas 24 horas</button>} />);
    expect(screen.getByRole("button", { name: "Últimas 24 horas" })).toBeTruthy();
  });
});
