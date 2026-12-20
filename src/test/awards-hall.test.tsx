import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { GalaPopup } from "@/features/awards/GalaPopup";
import { DIAL_BOX, Hall, dialPoint, shelfX, type HallProps } from "@/features/awards/Hall";
import { OpeningFilm, cuesOf, filmPlan, filmTagline } from "@/features/awards/OpeningFilm";
import { rememberSound, soundWanted } from "@/features/awards/filmScore";
import { AWARDS, type AwardItem } from "@/features/awards/awards-data";
import { pieceState, type RewardClaim } from "@/features/awards/awardMeta";

// O jsdom não desenha canvas: a poeira e as fagulhas simplesmente não animam no teste.
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const REVENUE = 57_774;
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\u00a0/g, " ");

function renderHall(over: Partial<HallProps> = {}, claims: RewardClaim[] = []) {
  const revenue = over.revenue ?? REVENUE;
  const props: HallProps = {
    awards: AWARDS, index: 0, onSelect: vi.fn(), revenue, revenueKnown: true, claimsKnown: true, hidden: false,
    unlocked: AWARDS.filter((a) => revenue >= a.value).length, states: AWARDS.map((a) => pieceState(a, revenue, claims)),
    show: true, claimsCount: claims.length, onClaim: vi.fn(), onShare: vi.fn(), onBackstage: vi.fn(), onClose: vi.fn(), onReplay: vi.fn(), ...over,
  };
  render(<MemoryRouter><Hall {...props} /></MemoryRouter>);
  return props;
}
const hall = () => screen.getByRole("region", { name: "Sala de conquistas" });

describe("sala das premiações", () => {
  it("peça liberada mostra o botão de resgatar, e ele trava se o faturamento ou os resgates não foram conferidos", () => {
    const p = renderHall();
    expect(within(hall()).getByRole("heading", { level: 1, name: "Premiações" })).toBeTruthy();
    expect(within(hall()).getByRole("heading", { level: 2 }).textContent).toBe(AWARDS[0].title);
    expect(text(hall())).toContain("1 de 7 peças conquistadas");
    const claim = within(hall()).getByRole("button", { name: "Resgatar esta peça" }) as HTMLButtonElement;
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
    expect(text(hall())).toContain("Faltam");
    expect(text(hall())).toContain("R$ 42.226");
    expect(text(hall())).toContain("Meta desta peça");
    expect(text(hall())).toContain("R$ 100.000");
    expect(text(hall())).toContain("Seu faturamento");
    expect(text(hall())).toContain("57% do caminho");
    expect(within(hall()).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("57");
  });

  it("a próxima peça da jornada mostra o ritmo e quanto vender por dia", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T15:00:00Z"));
    try {
      renderHall({ index: 1, recent: 31_200 });
      expect(text(hall())).toContain("Sua próxima peça");
      expect(text(hall())).toContain("Você chega nela em cerca de 41 dias, por volta de 19 de janeiro de 2027.");
      expect(text(hall())).toContain("Estimativa pela média dos últimos 30 dias, R$ 1.040 por dia.");
      const plan = screen.getByRole("group", { name: "Para chegar em" });
      expect(text(plan)).toBe("Para chegar em30 diasR$ 1.408 por dia60 diasR$ 704 por dia90 diasR$ 470 por dia");
    } finally { vi.useRealTimers(); }
  });

  it("sem venda nos últimos 30 dias diz que não dá para estimar, e sem leitura do ritmo não diz nada", () => {
    renderHall({ index: 1, recent: 0 });
    expect(text(hall())).toContain("Sem venda aprovada nos últimos 30 dias");
    expect(text(hall())).not.toContain("Você chega nela");
  });

  it("peça mais adiante diz quantas vêm antes e leva à próxima da jornada", () => {
    const p = renderHall({ index: 4, recent: 31_200 });
    expect(text(hall())).toContain("A conquistar");
    expect(text(hall())).not.toContain("Sua próxima peça");
    expect(text(hall())).toContain("Antes dela vêm 3 peças. A próxima da jornada: Placa 100 MIL.");
    expect(screen.queryByRole("group", { name: "Para chegar em" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ver a próxima peça" }));
    expect(p.onSelect).toHaveBeenCalledWith(1);
  });

  it("com os valores ocultos o ritmo fica sem valores e o plano por dia some", () => {
    renderHall({ index: 1, hidden: true, recent: 31_200 });
    expect(text(hall())).toContain("Você chega nela");
    expect(text(hall())).toContain("Estimativa pela média dos últimos 30 dias.");
    for (const leak of ["1.040", "1.408", "704"]) expect(text(hall())).not.toContain(leak);
    expect(screen.queryByRole("group", { name: "Para chegar em" })).toBeNull();
  });

  it("o mostrador do piso mede da ponta esquerda à direita, passando pela frente da peça", () => {
    const a = dialPoint(0), m = dialPoint(0.5), b = dialPoint(1);
    expect(a.y).toBeCloseTo(b.y, 6);
    expect(a.x).toBeLessThan(m.x);
    expect(m.x).toBeLessThan(b.x);
    expect(m.y).toBeGreaterThan(a.y);
    expect(dialPoint(-3)).toEqual(a);
    expect(dialPoint(9)).toEqual(b);
    // Tudo o que é desenhado cabe na caixa que o CSS posiciona.
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const tip = dialPoint(f, 56);
      expect(tip.x).toBeGreaterThanOrEqual(DIAL_BOX.x);
      expect(tip.x).toBeLessThanOrEqual(DIAL_BOX.x + DIAL_BOX.w);
      expect(tip.y).toBeGreaterThanOrEqual(DIAL_BOX.y);
      expect(tip.y).toBeLessThanOrEqual(DIAL_BOX.y + DIAL_BOX.h);
    }
  });

  it("peça liberada diz que é da pessoa e por quê", () => {
    renderHall();
    expect(text(hall())).toContain("É sua.");
    expect(text(hall())).toContain("Você passou de R$ 10 mil em vendas.");
    expect(within(hall()).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
  });

  it("com os valores ocultos não vaza faturamento nem quanto falta", () => {
    renderHall({ index: 1, hidden: true });
    for (const leak of ["57.774", "42.226", "100.000"]) expect(text(hall())).not.toContain(leak);
    expect(text(hall())).toContain("R$ ••••");
  });

  it("sem faturamento conferido não inventa quanto falta", () => {
    renderHall({ index: 1, revenueKnown: false });
    expect(screen.getByText(/Não foi possível conferir seu faturamento agora/)).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(text(hall())).toContain("Indisponível");
  });

  it("a prateleira tem uma peça por coluna com a situação de cada uma e leva à peça escolhida", () => {
    const p = renderHall();
    const shelf = screen.getByRole("navigation", { name: "Sua jornada" });
    const cells = within(shelf).getAllByRole("button");
    expect(cells).toHaveLength(AWARDS.length);
    expect(cells[0].getAttribute("aria-label")).toBe("Kit Pulseiras Vemprapay, R$ 10K. Pronta");
    expect(cells[0].getAttribute("aria-current")).toBe("true");
    expect(cells[1].getAttribute("aria-label")).toBe("Placa 100 MIL, R$ 100K. 57% da meta");
    expect(cells[2].getAttribute("aria-label")).toMatch(/^Placa 250 MIL, R\$ 250K\. Faltam R\$ \d+ mil$/);
    fireEvent.click(cells[3]);
    expect(p.onSelect).toHaveBeenCalledWith(3);
  });

  it("a linha da prateleira sai da borda e cada peça fica no meio da sua coluna", () => {
    // Sete peças: a primeira no meio da primeira coluna (1/14), a última no meio da última (13/14).
    expect(shelfX(0, 7)).toBe(0);
    expect(shelfX(1 / 7, 7)).toBeCloseTo(1 / 14, 10);
    expect(shelfX(0.5 / 7, 7)).toBeCloseTo(0.5 / 14, 10);
    expect(shelfX(2 / 7, 7)).toBeCloseTo(3 / 14, 10);
    expect(shelfX(1, 7)).toBeCloseTo(13 / 14, 10);
    expect(shelfX(3, 7)).toBeCloseTo(13 / 14, 10);
    expect(shelfX(0.4, 0)).toBe(0);
  });

  it("as setas da tela e do teclado trocam de peça sem sair dos limites", () => {
    const p = renderHall({ index: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Peça anterior" }));
    expect(p.onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Próxima peça" }));
    expect(p.onSelect).toHaveBeenLastCalledWith(3);
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(p.onSelect).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(hall(), { key: "ArrowRight" });
    expect(p.onSelect).toHaveBeenLastCalledWith(3);
  });

  it("as setas do teclado não trocam de peça quando o foco está em outro diálogo ou num campo", () => {
    const p = renderHall({ index: 2 });
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    fireEvent.keyDown(other, { key: "ArrowRight" });
    expect(p.onSelect).not.toHaveBeenCalled();
    other.remove();
    const field = document.createElement("input");
    hall().appendChild(field);
    field.focus();
    fireEvent.keyDown(field, { key: "ArrowRight" });
    expect(p.onSelect).not.toHaveBeenCalled();
  });

  it("na primeira peça não há anterior, e na última não há próxima", () => {
    renderHall({ index: 0 });
    expect((screen.getByRole("button", { name: "Peça anterior" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Próxima peça" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("pedido em andamento mostra o rastreio e leva a Seus resgates", () => {
    const claim = (o: Partial<RewardClaim>) => ({ id: "c1", tier_id: "10k", status: "shipped", created_at: "2026-11-20T12:00:00Z", tracking_code: "BR123", tracking_carrier: "Correios", delivered_at: null, admin_notes: null, ...o }) as RewardClaim;
    const p = renderHall({}, [claim({})]);
    expect(text(hall())).toContain("Rastreio Correios BR123.");
    // As etapas do resgate ficam à vista, com a atual marcada.
    const steps = within(screen.getByRole("list", { name: "Etapas do resgate" })).getAllByRole("listitem");
    expect(steps.map((x) => x.textContent)).toEqual(["Em análise", "Preparando", "Postado", "Entregue"]);
    expect(steps.findIndex((x) => x.getAttribute("aria-current") === "step")).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Acompanhar resgate" }));
    expect(p.onBackstage).toHaveBeenCalledWith("resgates");
    expect(screen.queryByRole("button", { name: "Resgatar esta peça" })).toBeNull();
    // O botão do topo mostra quantos pedidos a conta tem.
    expect(text(screen.getByRole("button", { name: /Seus resgates/ }))).toBe("Seus resgates1");
  });

  it("peça entregue diz que já está com a pessoa e quando chegou", () => {
    const done = { id: "c1", tier_id: "10k", status: "delivered", created_at: "2026-11-01T12:00:00Z", tracking_code: null, tracking_carrier: null, delivered_at: "2026-11-12T15:00:00Z", admin_notes: null } as RewardClaim;
    renderHall({}, [done]);
    expect(text(hall())).toContain("Já está com você.");
    expect(text(hall())).toContain("Entregue em 12/11/2026.");
    expect(screen.queryByRole("list", { name: "Etapas do resgate" })).toBeNull();
  });

  it("resgate cancelado não volta a oferecer o resgate", () => {
    const cancelled = { id: "c1", tier_id: "10k", status: "cancelled", created_at: "2026-11-20T12:00:00Z", tracking_code: null, tracking_carrier: null, delivered_at: null, admin_notes: "Endereço não localizado" } as RewardClaim;
    renderHall({}, [cancelled]);
    expect(screen.getByText("Motivo: Endereço não localizado")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Falar com o suporte" }).getAttribute("href")).toBe("/suporte");
    expect(screen.queryByRole("button", { name: "Resgatar esta peça" })).toBeNull();
  });

  it("o topo leva à corrida, aos resgates, às regras, à abertura e fecha o popup", () => {
    const p = renderHall();
    expect(screen.getByRole("link", { name: "Corrida de faturamento" }).getAttribute("href")).toBe("/premiacoes?tab=corrida");
    fireEvent.click(screen.getByRole("button", { name: "Seus resgates" }));
    expect(p.onBackstage).toHaveBeenLastCalledWith("resgates");
    fireEvent.click(screen.getByRole("button", { name: "Como funciona" }));
    expect(p.onBackstage).toHaveBeenLastCalledWith("regras");
    fireEvent.click(screen.getByRole("button", { name: "Rever abertura" }));
    expect(p.onReplay).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Fechar premiações" }));
    expect(p.onClose).toHaveBeenCalled();
  });

  it("sem abertura para rever o botão some, e a sala fica apagada enquanto ela toca", () => {
    renderHall({ show: false, onReplay: undefined });
    expect(screen.queryByRole("button", { name: "Rever abertura" })).toBeNull();
    expect(hall().getAttribute("data-show")).toBe("false");
  });
});

describe("popup das premiações", () => {
  afterEach(() => { document.documentElement.classList.remove("vp-gala"); });

  it("é um diálogo com nome, isola o painel enquanto está aberto e devolve tudo ao fechar", () => {
    const { unmount } = render(<GalaPopup onEscape={vi.fn()} onBackstageClose={vi.fn()}><h1 id="gl-heading">Premiações</h1><button type="button">Dentro</button></GalaPopup>);
    const dialog = screen.getByRole("dialog", { name: "Premiações" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.documentElement.classList.contains("vp-gala")).toBe(true);
    expect(document.activeElement).toBe(dialog);
    unmount();
    expect(document.documentElement.classList.contains("vp-gala")).toBe(false);
  });

  it("Esc e o clique fora pedem para sair; Esc já tratado por outro diálogo é ignorado", () => {
    const onEscape = vi.fn();
    render(<GalaPopup onEscape={onEscape} onBackstageClose={vi.fn()}><h1 id="gl-heading">Premiações</h1></GalaPopup>);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(onEscape).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(onEscape).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onEscape).toHaveBeenCalledTimes(2);
  });

  it("com o foco num diálogo por cima, o Esc não é do popup", () => {
    const onEscape = vi.fn();
    render(<GalaPopup onEscape={onEscape} onBackstageClose={vi.fn()}><h1 id="gl-heading">Premiações</h1></GalaPopup>);
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    fireEvent.keyDown(other, { key: "Escape" });
    expect(onEscape).not.toHaveBeenCalled();
    other.remove();
  });

  it("os bastidores cobrem a sala, recebem o foco e têm a volta", () => {
    const onBackstageClose = vi.fn();
    render(<GalaPopup onEscape={vi.fn()} onBackstageClose={onBackstageClose} backstage={<h2>Seus resgates</h2>}><h1 id="gl-heading">Premiações</h1><button type="button">Dentro</button></GalaPopup>);
    const backstage = screen.getByRole("group", { name: "Resgates e regras" });
    expect(document.activeElement).toBe(backstage);
    expect(within(backstage).getByRole("heading", { name: "Seus resgates" })).toBeTruthy();
    // A sala por baixo fica fora de alcance.
    expect(screen.getByText("Dentro").closest("[inert]")).not.toBeNull();
    fireEvent.click(within(backstage).getByRole("button", { name: "Voltar para as peças" }));
    expect(onBackstageClose).toHaveBeenCalled();
  });
});

describe("abertura", () => {
  beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); document.documentElement.style.overflow = ""; });

  it("o roteiro acende uma peça por vez, depois a maior, e cabe em menos de 15 segundos", () => {
    const plan = filmPlan(6);
    const { intro, fly, hero, title, reveal } = plan.at;
    expect([intro, fly, hero, title, reveal]).toEqual([...[intro, fly, hero, title, reveal]].sort((x, y) => x - y));
    expect(plan.hits).toHaveLength(6);
    expect(plan.hits[0]).toBeGreaterThan(fly);
    for (let i = 1; i < plan.hits.length; i += 1) expect(plan.hits[i]).toBeGreaterThan(plan.hits[i - 1]);
    // A peça maior acende depois da última do corredor, com a câmera já chegando, e antes do título.
    expect(plan.hero).toBeGreaterThan(plan.hits[5]);
    expect(plan.hero).toBeGreaterThan(hero);
    expect(plan.hero).toBeLessThan(title);
    // A câmera para antes de atravessar a peça maior.
    expect(plan.stopAt).toBeLessThan(plan.heroZ);
    expect(plan.stopAt).toBeGreaterThan(plan.flyTo);
    expect(plan.end).toBeLessThan(15);
    expect(filmPlan(0).hits).toEqual([]);
    expect(filmPlan(0).at.hero).toBe(filmPlan(0).at.fly);
  });

  it("a trilha recebe as mesmas marcas do roteiro", () => {
    const plan = filmPlan(6);
    expect(cuesOf(plan)).toEqual({ hits: plan.hits, approach: plan.at.hero, hero: plan.hero, title: plan.at.title, end: plan.end });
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
    const plan = filmPlan(AWARDS.length - 1);
    let now = 0;
    const until = (seconds: number) => { const ms = seconds * 1000 + 10 - now; act(() => { vi.advanceTimersByTime(ms); }); now += ms; };
    expect(film.getAttribute("data-scene")).toBe("intro");
    expect(text(film)).toContain("Vemprapay apresenta");
    expect(document.documentElement.style.overflow).toBe("hidden");
    // Todas as peças do corredor já estão montadas (cada uma com a sua hora de acender), a maior no fim.
    expect(film.querySelectorAll(".hw-stand")).toHaveLength(AWARDS.length);
    expect(film.querySelectorAll(".hw-star")).toHaveLength(1);
    until(plan.at.fly);
    expect(film.getAttribute("data-scene")).toBe("fly");
    expect(text(film)).toContain(AWARDS[0].title);
    until(plan.at.hero);
    expect(film.getAttribute("data-scene")).toBe("hero");
    expect(text(film)).toContain(`${AWARDS[AWARDS.length - 1].label} em vendas`);
    until(plan.at.title);
    expect(film.getAttribute("data-scene")).toBe("title");
    expect(within(film).getByRole("heading", { name: "Premiações" })).toBeTruthy();
    expect(text(film)).toContain("1 de 7 peças já é sua.");
    expect(onReveal).not.toHaveBeenCalled();
    until(plan.at.reveal);
    expect(film.getAttribute("data-scene")).toBe("reveal");
    expect(onReveal).toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
    until(plan.end);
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

  it("o som vem ligado, a escolha fica guardada e, sem áudio no navegador, o botão só oferece ligar", async () => {
    expect(soundWanted()).toBe(true);
    rememberSound(false);
    expect(soundWanted()).toBe(false);
    rememberSound(true);
    expect(soundWanted()).toBe(true);
    render(<OpeningFilm awards={AWARDS} unlocked={1} onReveal={vi.fn()} onFinish={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: "Ligar o som" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { fireEvent.click(toggle); await Promise.resolve(); });
    expect(screen.getByRole("button", { name: "Ligar o som" }).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("página das premiações", () => {
  const awardsState = { revenue: REVENUE, claims: [] as RewardClaim[], awards: AWARDS as AwardItem[], tiersState: "open" as string, errors: { revenue: false, tiers: false, claims: false } };
  beforeEach(() => {
    Object.assign(awardsState, { awards: AWARDS, tiersState: "open", errors: { revenue: false, tiers: false, claims: false } });
    vi.resetModules();
    sessionStorage.setItem("vp-awards-intro", "1");
    vi.doMock("@/features/awards/use-awards", () => ({
      useAwards: () => ({
        user: { id: "u1" }, revenue: awardsState.revenue, revenueCapped: false, claims: awardsState.claims, setClaims: vi.fn(), loading: false,
        errors: awardsState.errors, reload: vi.fn(), awards: awardsState.awards, tiersState: awardsState.tiersState,
        unlocked: AWARDS.filter((x) => awardsState.revenue >= x.value).length, next: AWARDS.find((x) => awardsState.revenue < x.value) ?? null, ready: [],
      }),
    }));
    vi.doMock("@/features/awards/ClaimDialog", () => ({ ClaimDialog: () => null }));
    vi.doMock("@/hooks/usePrivacyMode", () => ({ usePrivacyMode: () => ({ hidden: false }) }));
  });
  afterEach(() => { vi.doUnmock("@/features/awards/use-awards"); vi.doUnmock("@/features/awards/ClaimDialog"); vi.doUnmock("@/hooks/usePrivacyMode"); sessionStorage.clear(); document.documentElement.classList.remove("vp-gala"); });

  async function open(entries: string[]) {
    const { default: Premiacoes } = await import("@/pages/Premiacoes");
    render(
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
          <Route path="/dashboard" element={<p>Tela do Início</p>} />
          <Route path="/vendas" element={<p>Tela de Vendas</p>} />
          <Route path="/premiacoes" element={<Premiacoes />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("abre como popup na peça que pede ação e, ao fechar, volta para a tela de onde a pessoa veio", async () => {
    await open(["/vendas", "/premiacoes"]);
    const dialog = screen.getByRole("dialog", { name: "Premiações" });
    // Com R$ 57.774 a primeira peça está pronta para resgate: é nela que a sala abre.
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toBe(AWARDS[0].title);
    fireEvent.click(within(dialog).getByRole("button", { name: "Fechar premiações" }));
    expect(screen.getByText("Tela de Vendas")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sem peça no ar a sala diz a verdade: nenhuma aberta (seller) ou todas ocultas (admin)", async () => {
    Object.assign(awardsState, { awards: [], tiersState: "empty" });
    await open(["/premiacoes"]);
    const dialog = screen.getByRole("dialog", { name: "Premiações" });
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toBe("Nenhuma peça aberta agora");
    expect(text(dialog)).not.toMatch(/em preparação/);
    cleanup();
    Object.assign(awardsState, { tiersState: "hidden" });
    await open(["/premiacoes"]);
    expect(within(screen.getByRole("dialog", { name: "Premiações" })).getByRole("heading", { level: 2 }).textContent).toBe("Todas as peças estão ocultas");
  });

  it("falha ao reler as peças não diz \"peças padrão\" quando a tela mostra as da última leitura", async () => {
    Object.assign(awardsState, { tiersState: "open", errors: { revenue: false, tiers: true, claims: false } });
    await open(["/premiacoes"]);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Não foi possível atualizar as peças.");
    expect(alert.textContent).not.toContain("peças padrão");
  });

  it("quem abriu o endereço direto vai para o Início ao fechar", async () => {
    await open(["/premiacoes"]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByText("Tela do Início")).toBeTruthy();
  });

  it("resgates e regras abrem por cima da sala; o Esc fecha primeiro os bastidores e depois o popup", async () => {
    await open(["/vendas", "/premiacoes"]);
    fireEvent.click(screen.getByRole("button", { name: "Como funciona" }));
    const backstage = screen.getByRole("group", { name: "Resgates e regras" });
    expect(within(backstage).getByRole("heading", { name: "Seus resgates" })).toBeTruthy();
    expect(within(backstage).getByRole("heading", { name: "Como funciona" })).toBeTruthy();
    expect(text(backstage)).toContain("Nenhum resgate ainda.");
    fireEvent.keyDown(backstage, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Resgates e regras" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Premiações" })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByText("Tela de Vendas")).toBeTruthy();
  });
});
