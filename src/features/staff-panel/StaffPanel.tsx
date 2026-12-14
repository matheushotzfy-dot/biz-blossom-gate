import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { endOfDay, startOfDay, subDays } from "date-fns";
import { AlertTriangle, Coins, CreditCard, Gauge, LifeBuoy, LogOut, Moon, PanelLeft, RefreshCw, Send, Shield, Sun, Users, X, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTheme } from "@/hooks/useTheme";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { useIdleLogout } from "@/hooks/useIdleLogout";
import { useMinWidth } from "@/hooks/useMinWidth";
import { cn } from "@/lib/utils";
import AdminDateBar from "@/pages/admin/AdminDateBar";
import { ROLE_LABEL, firstName, parsePortfolio, staffError, type Portfolio, type SectionId } from "./staffPanelModel";
import { useAuth } from "@/hooks/useAuth";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { PlatformScopeProvider } from "./scope";
import { PortfolioSection } from "./PortfolioSection";
import { SellersSection } from "./SellersSection";
import { SellerSheet } from "./SellerSheet";

const TransactionsSection = lazy(() => import("./TransactionsSection"));
const CommissionSection = lazy(() => import("./CommissionSection"));
const RequestsSection = lazy(() => import("./RequestsSection"));
const SupportCenter = lazy(() => import("@/features/admin-support/SupportCenter"));

interface NavEntry { id: SectionId; label: string; icon: LucideIcon; hint: string }

/** Seções que a conta pode abrir: depende do papel (gerente tem comissão e pedidos) e das permissões. */
export function sectionsFor(p: Pick<Portfolio, "role" | "flags"> | null): NavEntry[] {
  const platform = p?.role === "employee";
  const all: (NavEntry & { show: boolean })[] = [
    { id: "carteira", label: platform ? "Visão geral" : "Carteira", icon: Gauge, hint: platform ? "A plataforma no período" : "Sua carteira no período", show: true },
    { id: "sellers", label: "Sellers", icon: Users, hint: platform ? "Todos os sellers da plataforma" : "Sellers da sua carteira", show: true },
    { id: "vendas", label: "Vendas", icon: CreditCard, hint: platform ? "Vendas da plataforma" : "Vendas da carteira", show: !!p?.flags.viewTransactions },
    { id: "suporte", label: "Suporte", icon: LifeBuoy, hint: "Chamados dos sellers", show: !!p?.flags.viewSupport },
    { id: "comissao", label: "Comissão", icon: Coins, hint: "Seu saldo e pagamentos", show: p?.role === "manager" },
    { id: "pedidos", label: "Pedidos ao dono", icon: Send, hint: "Pedidos que só o dono aprova", show: p?.role === "manager" },
  ];
  return all.filter((s) => s.show).map(({ show: _show, ...s }) => s);
}

const PERIOD_SECTIONS = new Set<SectionId>(["carteira", "sellers", "vendas", "comissao"]);

/**
 * Painel da equipe. Gerente: só a carteira dele, desde o vínculo, com comissão e pedidos ao dono. Funcionário:
 * todos os sellers da plataforma, cada coisa com a permissão que o dono marcou. Quem decide o alcance é o servidor
 * (`app_private.staff_reach`); cada ação é conferida de novo lá (permissão + alcance).
 */
export default function StaffPanel() {
  useSellerSkin();
  useIdleLogout(30, "/gerentes");
  useEffect(() => {
    document.documentElement.classList.add("vp-admin");
    return () => document.documentElement.classList.remove("vp-admin");
  }, []);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { theme, toggleTheme } = useTheme();
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState(() => ({ from: startOfDay(subDays(new Date(), 29)), to: endOfDay(new Date()) }));
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [openSeller, setOpenSeller] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const openMenuRef = useRef<HTMLButtonElement>(null);
  // No desktop o menu está sempre à vista; no celular ele é uma gaveta e fica `inert` enquanto fechada.
  const desktop = useMinWidth(1280);
  const roomyTop = useMinWidth(1760);

  const q = useQuery({
    queryKey: ["staff-portfolio", range.from.toISOString(), range.to.toISOString(), page, search],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_staff_portfolio_dashboard", { _from: range.from.toISOString(), _to: range.to.toISOString(), _page: page, _search: search });
      if (error) throw error;
      return parsePortfolio(data);
    },
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  // O nome de quem entrou, para a saudação. A chave leva o id da conta: o nome de um nunca aparece para outro.
  const { user } = useAuth();
  const me = useQuery({
    queryKey: ["staff-me", user?.id ?? null],
    enabled: !!user?.id,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      try {
        const { data: row } = await supabase.from("profiles").select("full_name").eq("user_id", user!.id).maybeSingle();
        return firstName((row as { full_name?: string | null } | null)?.full_name) || null;
      } catch { return null; }
    },
  });

  const data = q.data ?? null;
  const sections = useMemo(() => sectionsFor(data), [data]);
  const requested = (params.get("s") ?? "carteira") as SectionId;
  const active: SectionId = sections.some((s) => s.id === requested) ? requested : "carteira";
  const current = sections.find((s) => s.id === active);

  const go = (id: SectionId) => {
    setMenuOpen(false);
    setParams((p) => { const n = new URLSearchParams(p); if (id === "carteira") n.delete("s"); else n.set("s", id); return n; }, { replace: true });
  };

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenuOpen(false); openMenuRef.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const logout = async () => {
    await supabase.auth.signOut();
    qc.clear();
    navigate("/gerentes", { replace: true });
  };

  const refreshAll = () => { void qc.invalidateQueries({ queryKey: ["staff-portfolio"] }); void qc.invalidateQueries({ queryKey: ["staff-seller"] }); void qc.invalidateQueries({ queryKey: ["staff-tx"] }); void qc.invalidateQueries({ queryKey: ["staff-commission"] }); };
  const themeLabel = theme === "dark" ? "Tema claro" : "Tema escuro";

  const platform = data?.role === "employee";
  const kyc = data?.metrics.kycPending ?? 0;
  const canReview = !!data && (data.flags.approveKyc || data.flags.rejectKyc);

  return (
    <PlatformScopeProvider value={platform}>
    <div className="admin-frame adm-frame flex h-screen overflow-hidden af-text">
      {menuOpen && <div className="fixed inset-0 z-[60] bg-background/80 xl:hidden" onClick={() => setMenuOpen(false)} role="presentation" />}

      {/* Menu lateral no desenho do painel do seller; abaixo de 1280px vira gaveta. */}
      <aside
        aria-label="Menu do painel da equipe"
        {...(!desktop && !menuOpen ? ({ inert: "" } as object) : {})}
        className={cn(
          "vp-seller-shell adm-rail flex max-xl:fixed max-xl:left-0 max-xl:top-0 max-xl:z-[70] max-xl:max-w-[86vw] max-xl:transition-transform max-xl:duration-200",
          menuOpen ? "max-xl:translate-x-0" : "max-xl:-translate-x-full",
        )}
      >
        <div className="flex h-[84px] shrink-0 items-center gap-3 pl-5 pr-4">
          <VenxpayLogo size={36} />
          <span className="font-heading text-[21px] font-extrabold tracking-[-0.04em] text-foreground">vempra<span className="text-primary">pay</span></span>
          <span className="adm-rail-tag max-xl:hidden">equipe</span>
          <button onClick={() => setMenuOpen(false)} aria-label="Fechar menu" className="vp-orb ml-auto !h-9 !w-9 xl:!hidden"><X className="h-4 w-4" /></button>
        </div>
        <nav aria-label="Seções do painel" className="flex-1 overflow-y-auto px-3.5 pb-4 [scrollbar-width:none]">
          <div className="space-y-1">
            {sections.map((s) => (
              <button key={s.id} type="button" onClick={() => go(s.id)} aria-current={active === s.id ? "page" : undefined} data-active={active === s.id} className="vp-nav w-full text-left">
                <span className="vp-nav-chip"><s.icon className="h-[18px] w-[18px]" strokeWidth={2.1} /></span>
                <span className="flex-1 truncate">{s.label}</span>
                {s.id === "sellers" && kyc > 0 && (
                  <span className="adm-rail-count" aria-label={kyc === 1 ? "1 verificação para analisar" : `${kyc} verificações para analisar`}>{kyc}</span>
                )}
              </button>
            ))}
          </div>
          {data && !data.flags.viewTransactions && !data.flags.viewSupport && data.role === "employee" && (
            <p className="mx-3 mt-6 text-[12.5px] leading-relaxed text-muted-foreground">Vendas e suporte aparecem aqui quando o dono liberar essas permissões para você.</p>
          )}
        </nav>
        {canReview && kyc > 0 && (
          <div className="shrink-0 p-3.5 pt-0 [@media(max-height:720px)]:hidden">
            <button type="button" onClick={() => go("sellers")} className="vp-promo group block w-full p-5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card">
              <span className="block font-heading text-[18px] font-extrabold leading-[1.15] tracking-[-0.03em]">{kyc === 1 ? "1 verificação esperando." : `${kyc} verificações esperando.`}</span>
              <span className="mt-1.5 block text-[13px] leading-snug text-white/80">Sellers que enviaram os documentos e aguardam a sua análise.</span>
              <span className="mt-4 inline-flex h-9 items-center rounded-full bg-white px-4 text-[13px] font-bold text-[hsl(157_100%_21%)] transition-transform group-hover:-translate-y-0.5">Abrir sellers</span>
            </button>
          </div>
        )}
        <div className="shrink-0 space-y-1 border-t border-border p-3.5 xl:hidden">
          <button onClick={toggleTheme} className="vp-nav w-full text-left sm:!hidden"><span className="vp-nav-chip">{theme === "dark" ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}</span><span>{themeLabel}</span></button>
          <button onClick={() => void logout()} className="vp-nav w-full text-left"><span className="vp-nav-chip"><LogOut className="h-[18px] w-[18px]" /></span><span>Sair</span></button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="vp-seller-shell adm-top">
          <button ref={openMenuRef} onClick={() => setMenuOpen(true)} aria-label="Abrir menu" aria-expanded={menuOpen} className="vp-orb !h-[42px] !w-[42px] xl:!hidden"><PanelLeft className="h-[18px] w-[18px]" /></button>
          <p className="adm-top-title xl:hidden">{current?.label ?? (platform ? "Visão geral" : "Carteira")}</p>
          <div className="ml-auto flex shrink-0 items-center gap-2.5">
            {PERIOD_SECTIONS.has(active) && <div className="adm-period"><AdminDateBar range={range} onChange={(r) => { setRange(r); setPage(1); }} compact={!roomyTop} /></div>}
            <button onClick={refreshAll} disabled={q.isFetching} aria-label="Atualizar" title="Atualizar agora. O painel também atualiza sozinho a cada minuto." className="vp-orb !h-[42px] !w-[42px] xl:!h-[46px] xl:!w-[46px]">
              <RefreshCw className={cn("h-[18px] w-[18px]", q.isFetching && "animate-spin")} />
            </button>
            <button onClick={toggleTheme} aria-label={themeLabel} title={themeLabel} className="vp-orb !hidden !h-[46px] !w-[46px] sm:!grid">{theme === "dark" ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}</button>
            <div className="adm-me hidden xl:flex">
              <span className="adm-me-avatar"><Shield className="h-[18px] w-[18px]" strokeWidth={2.2} /></span>
              <span className="leading-tight">
                <span className="block text-[14px] font-bold text-foreground">{data ? ROLE_LABEL[data.role] : "Equipe"}</span>
                <span className="vp-green-ink block text-[12px] font-medium">{data ? (platform ? "Toda a plataforma" : "Sellers da carteira") : "Painel da equipe"}</span>
              </span>
            </div>
            <button onClick={() => void logout()} aria-label="Sair do painel" title="Sair" className="vp-orb !hidden !h-[46px] !w-[46px] xl:!grid"><LogOut className="h-[18px] w-[18px]" /></button>
          </div>
        </header>

        <main className="admin-shell flex-1 overflow-y-auto af-bg-soft scrollbar-thin" data-admin-content>
          <div className="admin-fluid px-4 pb-8 pt-2 sm:px-6 xl:px-8 xl:pt-1">
            <div className="mx-auto max-w-[1480px]">
              {q.isError && (
                <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-[13.5px] text-destructive">
                  <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{data ? "Não foi possível atualizar. Os números abaixo são da última leitura." : `Não foi possível carregar sua carteira. ${staffError(q.error)}`}</span>
                  <button onClick={() => void q.refetch()} className="shrink-0 rounded-full border border-destructive/40 bg-background px-4 py-1.5 text-[12.5px] font-semibold text-foreground">Tentar de novo</button>
                </div>
              )}
              <Suspense fallback={<div className="min-h-[320px] animate-pulse rounded-2xl bg-card/40" aria-label="Carregando" />}>
                {active === "carteira" && <PortfolioSection data={data} loading={q.isPending} range={range} onOpenSeller={setOpenSeller} onGo={go} name={me.data ?? null} />}
                {active === "sellers" && (
                  <SellersSection data={data} loading={q.isPending} fetching={q.isFetching} search={search} page={page}
                    onSearch={(v) => { setSearch(v); setPage(1); }} onPage={setPage} onOpen={setOpenSeller} />
                )}
                {active === "vendas" && data && <TransactionsSection range={range} />}
                {active === "suporte" && data && <SupportCenter isAdmin={false} hasSupportAccess={data.flags.viewSupport} />}
                {active === "comissao" && data && <CommissionSection data={data} range={range} />}
                {active === "pedidos" && data && <RequestsSection />}
              </Suspense>
            </div>
          </div>
        </main>
      </div>

      <SellerSheet sellerId={openSeller} portfolio={data} onClose={() => setOpenSeller(null)} onChanged={() => void qc.invalidateQueries({ queryKey: ["staff-portfolio"] })} />
    </div>
    </PlatformScopeProvider>
  );
}
