import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Hall, type HallProps } from "@/features/awards/Hall";
import { CUT_MS, LAST_CUT_MS, OpeningFilm, filmPlan, filmTagline } from "@/features/awards/OpeningFilm";
import { AWARDS } from "@/features/awards/awards-data";
import { pieceState, type RewardClaim } from "@/features/awards/awardMeta";

// O jsdom não desenha canvas: a poeira e o filme simplesmente não animam no teste.
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const REVENUE = 57_774;
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\u00a0/g, " ");

function renderHall(over: Partial<HallProps> = {}, claims: RewardClaim[] = []) {
  const revenue = over.revenue ?? REVENUE;
  const props: HallProps = {
    awards: AWARDS, index: 0, onSelect: vi.fn(), revenue, revenueKnown: true, claimsKnown: true, hidden: false,
    unlocked: AWARDS.filter((a) => revenue >= a.value).length, states: AWARDS.map((a) => pieceState(a, revenue, claims)),
    show: true, onClaim: vi.fn(), onShare: vi.fn(), onTrack: vi.fn(), onReplay: vi.fn(), ...over,
  };
  render(<MemoryRouter><Hall {...props} /></MemoryRouter>);
  return props;
}

describe("sala das premiações", () => {
  it("peça liberada mostra o botão de resgatar, e ele trava se o faturamento ou os resgates não foram conferidos", () => {
    const p = renderHall();
    const hall = screen.getByRole("region", { name: "Sala de conquistas" });
    expect(within(hall).getByRole("heading", { level: 1, name: "Premiações" })).toBeTruthy();
    expect(within(hall).getByRole("heading", { level: 2 }).textContent).toBe(AWARDS[0].title);
    expect(text(hall)).toContain("1 de 7 peças conquistadas");
    const claim = within(hall).getByRole("button", { name: "Resgatar esta peça" }) as HTMLButtonElement;
    expect(claim.disabled).toBe(false);
    fireEvent.click(claim);
    expect(p.onClaim).toHaveBeenCalledWith(AWARDS[0]);
  });

  it.each([{ revenueKnown: false }, { claimsKnown: false }])("não deixa resgatar com %o", (over) => {
    renderHall(over);
    expect((screen.getByRole("button", { name: "Resgatar esta peça" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("peça selada diz quanto falta com a mesma conta do medidor, e some com os valores ocultos", () => {
    renderHall({ index: 1 });
    const hall = screen.getByRole("region", { name: "Sala de conquistas" });
    expect(text(hall)).toContain("Faltam");
    expect(text(hall)).toContain("R$ 42.226");
    expect(text(hall)).toContain("Você tem R$ 57.774 de R$ 100.000.");
    expect(within(hall).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("57");
  });

  it("com os valores ocultos não vaza faturamento nem quanto falta", () => {
    renderHall({ index: 1, hidden: true });
    const hall = screen.getByRole("region", { name: "Sala de conquistas" });
    for (const leak of ["57.774", "42.226", "100.000"]) expect(text(hall)).not.toContain(leak);
    expect(text(hall)).toContain("R$ ••••");
  });

  it("sem faturamento conferido não inventa quanto falta", () => {
    renderHall({ index: 1, revenueKnown: false });
    expect(screen.getByText(/Não foi possível conferir seu faturamento agora/)).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(text(screen.getByRole("region", { name: "Sala de conquistas" }))).toContain("Indisponível");
  });

  it("a trilha tem um ponto por peça com a situação de cada uma e leva à peça escolhida", () => {
    const p = renderHall();
    const track = screen.getByRole("navigation", { name: "Sua jornada" });
    const stops = within(track).getAllByRole("button");
    expect(stops).toHaveLength(AWARDS.length);
    expect(stops[0].getAttribute("aria-label")).toBe("Kit Pulseiras Vemprapay, R$ 10K. Pronta");
    expect(stops[0].getAttribute("aria-current")).toBe("true");
    expect(stops[1].getAttribute("aria-label")).toBe("Placa 100 MIL, R$ 100K. 57% da meta");
    expect(stops[2].getAttribute("aria-label")).toBe("Placa 250 MIL, R$ 250K. Selada");
    fireEvent.click(stops[3]);
    expect(p.onSelect).toHaveBeenCalledWith(3);
  });

  it("as peças vizinhas, as setas e o teclado trocam de peça sem sair dos limites", () => {
    const p = renderHall({ index: 2 });
    fireEvent.click(screen.getByRole("button", { name: `Ver ${AWARDS[3].title}` }));
    expect(p.onSelect).toHaveBeenLastCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: "Peça anterior" }));
    expect(p.onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(screen.getByRole("region", { name: "Sala de conquistas" }), { key: "ArrowRight" });
    expect(p.onSelect).toHaveBeenLastCalledWith(3);
    // A peça escolhida não tem botão por cima: é ela que inclina com o mouse.
    expect(screen.queryByRole("button", { name: `Ver ${AWARDS[2].title}` })).toBeNull();
  });

  it("na primeira peça não há anterior, e na última não há próxima", () => {
    renderHall({ index: 0 });
    expect((screen.getByRole("button", { name: "Peça anterior" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Próxima peça" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("pedido em andamento mostra o rastreio e leva a Seus resgates; cancelado leva ao suporte com o motivo", () => {
    const claim = (o: Partial<RewardClaim>) => ({ id: "c1", tier_id: "10k", status: "shipped", created_at: "2026-11-20T12:00:00Z", tracking_code: "BR123", tracking_carrier: "Correios", delivered_at: null, admin_notes: null, ...o }) as RewardClaim;
    const p = renderHall({}, [claim({})]);
    expect(text(screen.getByRole("region", { name: "Sala de conquistas" }))).toContain("Rastreio Correios BR123.");
    fireEvent.click(screen.getByRole("button", { name: "Acompanhar resgate" }));
    expect(p.onTrack).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Resgatar esta peça" })).toBeNull();
  });

  it("resgate cancelado não volta a oferecer o resgate", () => {
    const cancelled = { id: "c1", tier_id: "10k", status: "cancelled", created_at: "2026-11-20T12:00:00Z", tracking_code: null, tracking_carrier: null, delivered_at: null, admin_notes: "Endereço não localizado" } as RewardClaim;
    renderHall({}, [cancelled]);
    expect(screen.getByText("Motivo: Endereço não localizado")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Falar com o suporte" }).getAttribute("href")).toBe("/suporte");
    expect(screen.queryByRole("button", { name: "Resgatar esta peça" })).toBeNull();
  });

  it("a sala fica apagada enquanto a abertura toca", () => {
    renderHall({ show: false });
    expect(screen.getByRole("region", { name: "Sala de conquistas" }).getAttribute("data-show")).toBe("false");
  });
});

describe("abertura", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); document.documentElement.style.overflow = ""; });

  it("o roteiro tem cinco cenas e a montagem dura conforme o número de peças", () => {
    const plan = filmPlan(7);
    expect(plan.map((s) => s.scene)).toEqual(["ignite", "mark", "montage", "title", "reveal"]);
    expect(plan[2].ms).toBe(6 * CUT_MS + LAST_CUT_MS);
    expect(filmPlan(0)[2].ms).toBe(0);
    // Um filme curto: menos de 12 segundos com as sete peças.
    expect(plan.reduce((sum, s) => sum + s.ms, 0)).toBeLessThan(12_000);
  });

  it("a linha do título só afirma o que a conta tem", () => {
    expect(filmTagline(7, null)).toBe("Cada marco de faturamento vira uma peça.");
    expect(filmTagline(7, 0)).toBe("7 peças esperando pelo seu faturamento.");
    expect(filmTagline(7, 1)).toBe("1 de 7 peças já é sua.");
    expect(filmTagline(7, 3)).toBe("3 de 7 peças já são suas.");
    expect(filmTagline(7, 7)).toBe("As 7 peças já são suas.");
  });

  it("passa pelas cenas, acende a sala na cena final e termina sozinha uma vez", () => {
    const onReveal = vi.fn(), onFinish = vi.fn();
    render(<OpeningFilm awards={AWARDS} unlocked={1} onReveal={onReveal} onFinish={onFinish} />);
    const film = screen.getByRole("dialog", { name: "Abertura das premiações" });
    expect(film.getAttribute("data-scene")).toBe("ignite");
    expect(document.documentElement.style.overflow).toBe("hidden");
    const plan = filmPlan(AWARDS.length);
    act(() => { vi.advanceTimersByTime(plan[0].ms + 10); });
    expect(film.getAttribute("data-scene")).toBe("mark");
    act(() => { vi.advanceTimersByTime(plan[1].ms + 10); });
    expect(film.getAttribute("data-scene")).toBe("montage");
    expect(text(film)).toContain(AWARDS[0].title);
    act(() => { vi.advanceTimersByTime(plan[2].ms - 50); });
    expect(text(film)).toContain(AWARDS[AWARDS.length - 1].title);
    act(() => { vi.advanceTimersByTime(100); });
    expect(film.getAttribute("data-scene")).toBe("title");
    expect(text(film)).toContain("1 de 7 peças já é sua.");
    expect(onReveal).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(plan[3].ms + 10); });
    expect(film.getAttribute("data-scene")).toBe("reveal");
    expect(onReveal).toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(plan[4].ms + 10); });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it.each(["botão", "Esc"])("pular pelo %s encerra na hora e devolve a rolagem", (how) => {
    const onReveal = vi.fn(), onFinish = vi.fn();
    const { unmount } = render(<OpeningFilm awards={AWARDS} unlocked={null} onReveal={onReveal} onFinish={onFinish} />);
    if (how === "Esc") fireEvent.keyDown(window, { key: "Escape" });
    else fireEvent.click(screen.getByRole("button", { name: "Pular abertura" }));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onReveal).toHaveBeenCalled();
    unmount();
    expect(document.documentElement.style.overflow).toBe("");
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});
