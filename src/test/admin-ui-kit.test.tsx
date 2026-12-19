import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { AdminButton, AdminPage, AdminShellContext, DataTable, Notice, Pager, Segmented, Stat, StatRow, ViewTabs, money, percent } from "@/features/admin-ui";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import AdminPager from "@/components/admin/AdminPager";
import { PremiumMetric, PremiumPanel, PremiumSegmented, premiumTable } from "@/pages/admin/tabs/AdminPremium";
import { Chip, splitCount } from "@/features/admin-settings/Chip";
import { reauthErrorMessage } from "@/features/admin-finance/useSensitiveConfirm";

const shell = (over = {}) => ({ crumb: { section: "Financeiro", label: "Saques" }, refresh: { run: vi.fn(), busy: false, lastSync: new Date(2026, 11, 19, 9, 5), failed: false }, period: null, ...over });

describe("formatos", () => {
  it("dinheiro e percentual em pt-BR", () => {
    expect(money(-1.2).replace(/\s/g, " ")).toBe("-R$ 1,20");
    expect(percent(66.666)).toBe("66,7%");
    expect(percent(Number.NaN)).toBe("0,0%");
  });
});

describe("cabeçalho da página", () => {
  it("mostra caminho, título e o 'Atualizar' da casca, que refaz a carga e o que a tela pedir", () => {
    const info = shell();
    const own = vi.fn();
    render(<AdminShellContext.Provider value={info}><AdminPage title="Saques" refresh={{ onRefresh: own }}><p>corpo</p></AdminPage></AdminShellContext.Provider>);
    expect(screen.getByText("Financeiro")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Saques" })).toBeTruthy();
    expect(screen.getByText("Atualizado às 09:05")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
    expect(info.refresh.run).toHaveBeenCalled();
    expect(own).toHaveBeenCalled();
  });

  it("aba antiga com o próprio 'Atualizar' (mesmo só com ícone) não ganha um segundo", () => {
    render(<AdminShellContext.Provider value={shell()}>
      <AdminPageHeader title="Sellers" actions={<button type="button" aria-label="Atualizar lista">x</button>} />
    </AdminShellContext.Provider>);
    expect(screen.getAllByRole("button", { name: /Atualizar/ })).toHaveLength(1);
  });

  it("fora da casca (painel da equipe) desenha só título, etiqueta e ações", () => {
    render(<AdminPageHeader title="Carteira" status={{ tone: "warning", label: "1 esperando" }} actions={<button type="button">Pedir</button>} />);
    expect(screen.queryByRole("button", { name: "Atualizar" })).toBeNull();
    expect(screen.getByText("1 esperando").getAttribute("data-tone")).toBe("warn");
  });
});

describe("números", () => {
  it("total comum é tinta; cor só por tom; número clicável é botão com nome", () => {
    const go = vi.fn();
    render(<StatRow><Stat label="Volume" value="R$ 10" /><Stat label="Falhas" value="3" tone="bad" onClick={go} actionLabel="Abrir falhas" /></StatRow>);
    expect(screen.getByText("Volume").closest(".au-stat")?.getAttribute("data-tone")).toBe("neutral");
    fireEvent.click(screen.getByRole("button", { name: /Falhas/ }));
    expect(go).toHaveBeenCalled();
  });

  it("legado: o primeiro número não fica mais verde; só atenção e risco têm cor", () => {
    render(<div><PremiumMetric label="Total" value="1" tone="primary" /><PremiumMetric label="Pausado" value="sim" tone="destructive" /><PremiumMetric label="Ok" value="2" tone="success" /></div>);
    expect(screen.getByText("Total").closest(".au-stat")?.getAttribute("data-tone")).toBe("neutral");
    expect(screen.getByText("Pausado").closest(".au-stat")?.getAttribute("data-tone")).toBe("bad");
    expect(screen.getByText("Ok").closest(".au-stat")?.getAttribute("data-tone")).toBe("neutral");
  });
});

describe("abas e segmentos", () => {
  it("abas sublinhadas: contagem no nome falado e setas trocam de aba", () => {
    const onChange = vi.fn();
    render(<ViewTabs label="Situação" value="a" onChange={onChange} tabs={[{ value: "a", label: "Todas", count: 12 }, { value: "b", label: "Pagas", count: 3 }]} />);
    const first = screen.getByRole("tab", { name: "Todas 12" });
    expect(first).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("legado: 'Nome · 12' vira nome e contagem, e o nome falado continua o texto inteiro", () => {
    expect(splitCount("Aprovadas · 12")).toEqual({ text: "Aprovadas", count: "12", full: "Aprovadas · 12" });
    expect(splitCount("Sem número · x")).toEqual({ text: "Sem número · x" });
    const onChange = vi.fn();
    render(<div>
      <PremiumSegmented value="a" onChange={onChange} options={[{ value: "a", label: "Pendentes · 4" }, { value: "b", label: "Todos" }]} />
      <Chip active={false} onClick={() => onChange("chip")}>Abertos · 2</Chip>
      <Segmented label="Medida" value="x" onChange={onChange} options={[{ value: "x", label: "Volume" }, { value: "y", label: "Vendas" }]} />
    </div>);
    expect(screen.getByRole("button", { name: "Pendentes · 4" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Abertos · 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Vendas" }));
    expect(onChange).toHaveBeenCalledWith("chip");
    expect(onChange).toHaveBeenCalledWith("y");
  });

  it("legado: painel com contagem no título e tabela com as classes da tabela nova", () => {
    render(<PremiumPanel title="Pedidos · 3"><table className={premiumTable.table}><tbody><tr><td>x</td></tr></tbody></table></PremiumPanel>);
    expect(screen.getByRole("heading", { name: "Pedidos · 3" })).toBeTruthy();
    expect(screen.getByRole("table").className).toBe("au-table");
  });
});

describe("tabela", () => {
  const rows = [{ id: "1", name: "Ana" }, { id: "2", name: "Bia" }];
  const cols = [
    { key: "n", header: "Nome", cell: (r: { id: string; name: string }) => r.name },
    { key: "a", header: "", align: "end" as const, cell: (r: { id: string; name: string }) => <AdminButton size="sm" onClick={() => acted(r.name)}>Analisar</AdminButton> },
  ];
  const acted = vi.fn();

  it("linha clicável abre o item; o botão da linha não abre a ficha junto", () => {
    const open = vi.fn();
    render(<DataTable caption="Pessoas" columns={cols} rows={rows} rowKey={(r) => r.id} onRowClick={(r) => open(r.id)} rowLabel={(r) => `Abrir ${r.name}`} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Bia" }));
    expect(open).toHaveBeenCalledWith("2");
    open.mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "Analisar" })[0]);
    expect(acted).toHaveBeenCalledWith("Ana");
    expect(open).not.toHaveBeenCalled();
  });

  it("erro substitui a lista e oferece 'Tentar de novo'; vazio mostra o que foi passado", () => {
    const retry = vi.fn();
    const { rerender } = render(<DataTable caption="Pessoas" columns={cols} rows={[] as { id: string; name: string }[]} rowKey={(r) => r.id} error={{ title: "Não carregou.", onRetry: retry }} empty={<p>Ninguém</p>} />);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(retry).toHaveBeenCalled();
    expect(screen.queryByText("Ninguém")).toBeNull();
    rerender(<DataTable caption="Pessoas" columns={cols} rows={[] as { id: string; name: string }[]} rowKey={(r) => r.id} empty={<p>Ninguém</p>} />);
    expect(screen.getByText("Ninguém")).toBeTruthy();
  });

  it("ficha do celular: célula 'aside' e 'hide' marcadas e linha de apoio no título", () => {
    render(<DataTable caption="Pessoas" rows={rows} rowKey={(r) => r.id} cardMeta={(r) => `meta ${r.name}`}
      columns={[{ key: "n", header: "Nome", cell: (r) => r.name }, { key: "v", header: "Valor", card: "aside", cell: () => "R$ 1" }, { key: "x", header: "Data", card: (r) => (r.id === "1" ? "hide" : undefined), cell: () => "hoje" }]} />);
    const [, first] = screen.getAllByRole("row");
    const cells = within(first).getAllByRole("cell");
    expect(cells[1].dataset.card).toBe("aside");
    expect(cells[2].dataset.card).toBe("hide");
    expect(within(cells[0]).getByText("meta Ana")).toBeTruthy();
  });

  it("paginação: '1 a 25 de 130', e o invólucro antigo mantém a API", () => {
    const onPage = vi.fn();
    render(<div><Pager page={1} pageSize={25} total={130} onPage={onPage} /><AdminPager page={2} pageSize={25} totalCount={30} onPageChange={onPage} /></div>);
    expect(screen.getByText("1 a 25 de 130")).toBeTruthy();
    expect(screen.getByText("26 a 30 de 30")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Próxima" })[0]);
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe("aviso", () => {
  it("risco é anunciado na hora; 'Entenda' abre a explicação", () => {
    render(<Notice tone="bad" details="Explicação longa">Falhou.</Notice>);
    expect(screen.getByRole("alert").textContent).toContain("Falhou.");
    fireEvent.click(screen.getByRole("button", { name: "Entenda" }));
    expect(screen.getByText("Explicação longa")).toBeTruthy();
  });
});

describe("confirmação de senha", () => {
  it("separa senha errada de limite de tentativas e de rede caída", () => {
    expect(reauthErrorMessage({ message: "Invalid login credentials", status: 400 })).toBe("Senha incorreta");
    expect(reauthErrorMessage({ message: "Request rate limit reached", status: 429 })).toMatch(/Muitas tentativas/);
    expect(reauthErrorMessage({ message: "Failed to fetch" })).toMatch(/Sem conexão/);
    expect(reauthErrorMessage({ message: "algo novo", status: 500 })).toMatch(/Não foi possível confirmar/);
  });
});

describe("CSS do kit", () => {
  const css = readFileSync("src/features/admin-ui/admin.css", "utf8");
  const index = readFileSync("src/index.css", "utf8");
  it("o index.css guarda só a moldura comum do admin", () => {
    expect(index).not.toMatch(/\.admin-shell|\.adm-top|\[data-admin-content\]|html\.vp-admin/);
    expect(index).toContain("Admin: moldura comum");
  });
  it("nenhuma classe do kit tem 'border' no nome (a regra global repinta a borda)", () => {
    expect(css.match(/\.au-[a-z0-9-]*border/g)).toBeNull();
  });

});
