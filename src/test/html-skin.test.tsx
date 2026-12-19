import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";

let theme: "light" | "dark" = "dark";
vi.mock("@/hooks/useTheme", () => ({ useTheme: () => ({ theme, toggleTheme: vi.fn() }) }));

import { useSellerSkin } from "@/hooks/useSellerSkin";
import { useMemberSkin } from "@/hooks/useMemberSkin";
import { holdHtmlClass, useHtmlClass } from "@/lib/htmlSkin";

const Skin = () => { useSellerSkin(); return null; };
const Member = () => { useMemberSkin(); return null; };
const Admin = () => { useHtmlClass("vp-admin"); return null; };
const root = () => document.documentElement.classList;

afterEach(() => { theme = "dark"; });

describe("identidade no <html> não some quando uma tela por cima fecha", () => {
  it("o editor de produto fecha por cima do painel e o painel continua com vp-seller e vp-noir", () => {
    const layout = render(<Skin />);   // DashboardLayout
    const editor = render(<Skin />);   // ProductEditor aberto por cima da lista
    expect(root().contains("vp-seller")).toBe(true);
    expect(root().contains("vp-noir")).toBe(true);
    editor.unmount();
    // Era aqui que quebrava: a limpeza do editor tirava as classes com o painel ainda aberto.
    expect(root().contains("vp-seller")).toBe(true);
    expect(root().contains("vp-noir")).toBe(true);
    layout.unmount();
    expect(root().contains("vp-seller")).toBe(false);
    expect(root().contains("vp-noir")).toBe(false);
  });

  it("trocar o tema para claro tira só o escuro; voltar para escuro põe de novo", () => {
    const layout = render(<Skin />);
    theme = "light"; layout.rerender(<Skin />);
    expect(root().contains("vp-seller")).toBe(true);
    expect(root().contains("vp-noir")).toBe(false);
    theme = "dark"; layout.rerender(<Skin />);
    expect(root().contains("vp-noir")).toBe(true);
    layout.unmount();
    expect(root().contains("vp-seller")).toBe(false);
  });

  it("área do aluno e painel escuro dividem o vp-noir sem um tirar o do outro", () => {
    const layout = render(<Skin />);
    const member = render(<Member />);
    member.unmount();
    expect(root().contains("vp-noir")).toBe(true);
    layout.unmount();
    expect(root().contains("vp-noir")).toBe(false);
  });

  it("vp-admin segue a mesma contagem e soltar duas vezes não desconta dobrado", () => {
    const a = render(<Admin />); const b = render(<Admin />);
    const off = holdHtmlClass("vp-admin");
    off(); off();
    a.unmount();
    expect(root().contains("vp-admin")).toBe(true);
    b.unmount();
    expect(root().contains("vp-admin")).toBe(false);
  });

  it("ninguém mais mexe nessas classes por conta própria", () => {
    for (const file of ["src/components/layout/DashboardLayout.tsx", "src/pages/admin/AdminDashboard.tsx", "src/features/staff-panel/StaffPanel.tsx", "src/pages/partner/PartnerPanel.tsx", "src/hooks/useMemberSkin.ts"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/classList\.(add|remove|toggle)\("vp-(seller|noir|admin)"/);
    }
  });
});
