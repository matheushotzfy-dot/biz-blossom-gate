import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";

const signOut = vi.fn(async () => ({ error: null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: true, error: null })),
    auth: { signOut: (...a: unknown[]) => signOut(...(a as [])) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  },
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), dismiss: vi.fn(), error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/features/admin-finance/useSensitiveConfirm", () => ({
  useSensitiveConfirm: () => ({ confirm: (_d: string, a: () => Promise<void>) => { void a(); }, dialog: null }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "p1", email: "socio@exemplo.com" }, loading: false }) }));
vi.mock("@/hooks/useTheme", () => ({ useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }) }));
vi.mock("@/hooks/useSellerSkin", () => ({ useSellerSkin: vi.fn() }));
vi.mock("@/features/admin-finance/FinancialMetricsPanel", () => ({ FinancialMetricsPanel: () => <p>Corpo das métricas</p> }));
vi.mock("@/features/staff/StaffRequestForm", () => ({ StaffRequestForm: () => <p>Formulário de pedido</p> }));

import { toast } from "sonner";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { PermissionsEditor } from "@/features/staff/StaffFields";
import { IDLE_WARNING_MS, useIdleLogout } from "@/hooks/useIdleLogout";
import PartnerPanel from "@/pages/partner/PartnerPanel";

/* ───────── 1. ReasonDialog com limite ───────── */

describe("ReasonDialog: limite do motivo", () => {
  const open = (extra: Partial<React.ComponentProps<typeof ReasonDialog>> = {}) => {
    const onSubmit = vi.fn(async () => {});
    render(<ReasonDialog open onClose={vi.fn()} icon={null} title="Pausar" confirmLabel="Pausar agora" reason="required" confirmText="Pausar" onSubmit={onSubmit} {...extra} />);
    return { onSubmit, field: screen.getByLabelText(/Motivo/) as HTMLTextAreaElement };
  };

  it("sem maxLength continua 1000 e o contador só aparece perto do limite", () => {
    const { field } = open();
    expect(field.maxLength).toBe(1000);
    fireEvent.change(field, { target: { value: "Motivo curto" } });
    expect(screen.queryByText(/de 1000/)).toBeNull();
    fireEvent.change(field, { target: { value: "a".repeat(800) } });
    expect(screen.getByText("800 de 1000")).toBeTruthy();
  });

  it("com maxLength 300 o campo, o contador e o envio seguem o limite", async () => {
    const { field, onSubmit } = open({ maxLength: 300 });
    expect(field.maxLength).toBe(300);
    fireEvent.change(field, { target: { value: "b".repeat(240) } });
    expect(screen.getByText("240 de 300")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pausar agora" }));
    await act(async () => { await Promise.resolve(); });
    expect(onSubmit).toHaveBeenCalledWith("b".repeat(240));
  });

  it("motivo pronto maior que o limite não é enviado e a tela diz o que fazer", async () => {
    const long = "Motivo pronto bem comprido ".repeat(3).trim();
    const { onSubmit } = open({ maxLength: 40, presets: [long] });
    fireEvent.click(screen.getByRole("button", { name: long }));
    fireEvent.click(screen.getByRole("button", { name: "Pausar agora" }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toBe("Encurte o motivo para até 40 caracteres.");
    expect(screen.getByText(`${long.length} de 40`)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/* ───────── 3. Responder exige ver ───────── */

describe("permissões de suporte na tela", () => {
  function Editor({ start }: { start: string[] }) {
    const [value, setValue] = useState(start);
    return <><PermissionsEditor role="employee" value={value} onChange={setValue} /><output data-testid="perms">{[...value].sort().join(",")}</output></>;
  }
  const perms = () => screen.getByTestId("perms").textContent;

  it("ligar Responder liga Ver; desligar Ver desliga Responder", () => {
    render(<Editor start={[]} />);
    fireEvent.click(screen.getByRole("switch", { name: "Responder chamados" }));
    expect(perms()).toBe("respond_support,view_support");
    fireEvent.click(screen.getByRole("switch", { name: "Ver chamados de suporte" }));
    expect(perms()).toBe("");
  });

  it("conta salva com Responder sem Ver mostra que não vale", () => {
    render(<Editor start={["respond_support"]} />);
    expect(screen.getByText(/Não vale sem "Ver chamados de suporte"/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Ver chamados de suporte" }));
    expect(perms()).toBe("respond_support,view_support");
    expect(screen.queryByText(/Não vale sem/)).toBeNull();
  });
});

/* ───────── 5. Aviso antes de sair por inatividade ───────── */

describe("useIdleLogout", () => {
  const replace = vi.fn();
  const realLocation = window.location;
  beforeEach(() => {
    vi.useFakeTimers();
    signOut.mockClear(); replace.mockClear();
    vi.mocked(toast.warning).mockClear(); vi.mocked(toast.dismiss).mockClear();
    Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, replace } });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  });
  const warningCall = () => vi.mocked(toast.warning).mock.calls.find((c) => c[0] === "Você vai sair do painel em 1 minuto");

  it("avisa 60 s antes e sai na hora marcada se ninguém responder", async () => {
    renderHook(() => useIdleLogout(2, "/gerentes"));
    act(() => { vi.advanceTimersByTime(2 * 60_000 - IDLE_WARNING_MS - 1); });
    expect(warningCall()).toBeUndefined();
    act(() => { vi.advanceTimersByTime(1); });
    expect(warningCall()?.[1]).toMatchObject({ duration: Infinity, action: { label: "Continuar conectado" } });
    expect(signOut).not.toHaveBeenCalled();
    // Mexer o mouse com o aviso na tela não conta como resposta.
    act(() => { window.dispatchEvent(new Event("mousemove")); });
    await act(async () => { vi.advanceTimersByTime(IDLE_WARNING_MS); });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/gerentes");
  });

  it("\"Continuar conectado\" fecha o aviso e recomeça a contagem", async () => {
    renderHook(() => useIdleLogout(2, "/gerentes"));
    act(() => { vi.advanceTimersByTime(60_000); });
    const opts = warningCall()![1] as unknown as { action: { onClick: () => void }; id: string };
    act(() => { opts.action.onClick(); });
    expect(toast.dismiss).toHaveBeenCalledWith(opts.id);
    await act(async () => { vi.advanceTimersByTime(IDLE_WARNING_MS + 1000); });
    expect(signOut).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("uma tecla durante o aviso também segura a sessão", async () => {
    renderHook(() => useIdleLogout(2));
    act(() => { vi.advanceTimersByTime(60_000); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
    await act(async () => { vi.advanceTimersByTime(IDLE_WARNING_MS + 1000); });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("ao desmontar não sai nem deixa aviso aberto", async () => {
    const { unmount } = renderHook(() => useIdleLogout(2));
    act(() => { vi.advanceTimersByTime(60_000); });
    unmount();
    expect(toast.dismiss).toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(5 * 60_000); });
    expect(signOut).not.toHaveBeenCalled();
  });
});

/* ───────── 4. Sócio na casca do kit ───────── */

describe("painel do sócio", () => {
  it("abre na casca do admin com o cabeçalho da página e troca de tela pelo menu", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<HelmetProvider><QueryClientProvider client={client}><MemoryRouter><PartnerPanel /></MemoryRouter></QueryClientProvider></HelmetProvider>);
    expect(await screen.findByRole("heading", { level: 1, name: "Métricas financeiras" })).toBeTruthy();
    expect(screen.getByText("Corpo das métricas")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Telas do painel" });
    fireEvent.click(within(nav).getByRole("button", { name: "Pedidos ao dono" }));
    expect(screen.getByRole("heading", { level: 1, name: "Pedidos ao dono" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});
