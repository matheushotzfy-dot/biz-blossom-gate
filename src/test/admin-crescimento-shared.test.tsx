import { describe, expect, it } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { clampSearch, dayOf, fixPage, isBefore, kitTone, niceError, useClampPage } from "@/features/admin-crescimento/shared";

describe("peças comuns de Afiliados, Assinaturas e Indicações", () => {
  it("página que deixou de existir volta para a última válida", () => {
    expect(fixPage(1, 0, 25, 0)).toBeNull();
    expect(fixPage(2, 30, 25, 5)).toBeNull();
    expect(fixPage(2, 25, 25, 0)).toBe(1);
    expect(fixPage(4, 51, 25, 0)).toBe(3);
    expect(fixPage(3, 0, 25, 0)).toBe(1);
    // página certa mas vazia por outro motivo (o servidor ainda não contou): não mexe
    expect(fixPage(2, 60, 25, 0)).toBeNull();
  });

  it("useClampPage só corrige com a resposta da página atual", () => {
    function Probe({ data, fresh }: { data: { total: number; items: unknown[] }; fresh: boolean }) {
      const [page, setPage] = useState(3);
      useClampPage(page, setPage, data, 25, fresh);
      return <><span>página {page}</span><button type="button" onClick={() => setPage(3)}>voltar</button></>;
    }
    const empty = { total: 40, items: [] };
    const { rerender } = render(<Probe data={empty} fresh={false} />);
    expect(screen.getByText("página 3")).toBeInTheDocument();
    rerender(<Probe data={empty} fresh />);
    expect(screen.getByText("página 2")).toBeInTheDocument();
    act(() => { fireEvent.click(screen.getByRole("button", { name: "voltar" })); });
    expect(screen.getByText("página 2")).toBeInTheDocument();
  });

  it("busca para em 120 caracteres", () => {
    expect(clampSearch("a".repeat(300))).toHaveLength(120);
    expect(clampSearch("caio")).toBe("caio");
  });

  it("mensagem do servidor ganha maiúscula e ponto", () => {
    expect(niceError({ message: "afiliado não encontrado" }, "x")).toBe("Afiliado não encontrado.");
    expect(niceError({ message: "Já foi." }, "x")).toBe("Já foi.");
    expect(niceError(null, "Tente de novo em instantes.")).toBe("Tente de novo em instantes.");
  });

  it("tons antigos viram os do kit", () => {
    expect(kitTone("success")).toBe("good");
    expect(kitTone("warning")).toBe("warn");
    expect(kitTone("destructive")).toBe("bad");
    expect(kitTone("info")).toBe("info");
    expect(kitTone("neutral")).toBe("neutral");
  });

  it("datas: dia em Brasília e comparação pelo instante, não pelo texto", () => {
    expect(dayOf("2026-11-25T02:00:00Z")).toBe("24/11/2026");
    expect(dayOf(null)).toBe("—");
    expect(dayOf("lixo")).toBe("—");
    // mesmo instante em fusos diferentes: o texto engana, o instante não
    expect(isBefore("2026-11-25T01:00:00+00:00", "2026-11-24T23:30:00-03:00")).toBe(true);
    expect("2026-11-25T01:00:00+00:00" < "2026-11-24T23:30:00-03:00").toBe(false);
    expect(isBefore(null, "2026-01-01")).toBe(false);
  });
});
