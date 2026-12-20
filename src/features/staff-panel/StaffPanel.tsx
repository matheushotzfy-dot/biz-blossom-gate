import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { endOfDay, startOfDay, subDays } from "date-fns";
import { Coins, CreditCard, Gauge, LifeBuoy, Send, Users, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTheme } from "@/hooks/useTheme";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { useIdleLogout } from "@/hooks/useIdleLogout";
import { useTableCards } from "@/hooks/useTableCards";
import { AdminShell, AdminShellContext, Notice, SkeletonRows, type AdminRange, type AdminShellInfo, type ShellQueue } from "@/features/admin-ui";
import { ROLE_LABEL, firstName, parsePortfolio, staffError, type Portfolio, type SectionId } from "./staffPanelModel";
import { useAuth } from "@/hooks/useAuth";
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
/** Atalhos da barra de baixo no celular (o "Menu" entra sozinho). */
const TABBAR_LABEL: Partial<Record<SectionId, string>> = { "pedidos": "Pedidos" };

/**
 * Painel da equipe. Gerente: só a carteira dele, desde o vínculo, com comissão e pedidos ao dono. Funcionário:
 * todos os sellers da plataforma, cada coisa com a permissão que o dono marcou. Quem decide o alcance é o servidor
 * (`app_private.staff_reach`); cada ação é conferida de novo lá (permissão + alcance).
 *
 * A casca é a mesma do admin (`AdminShell` do kit): menu lateral, gaveta e barra de baixo no celular, e cada seção é
 * uma `AdminPage` (cabeçalho com caminho, período e "Atualizar"). O período e o "Atualizar" vêm do contexto da casca.
 */
export default function StaffPanel() {
  useSellerSkin();
  useIdleLogout(30, "/gerentes");
  useTableCards();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { theme, toggleTheme } = useTheme();
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState<AdminRange>(() => ({ from: startOfDay(subDays(new Date(), 29)), to: endOfDay(new Date()) }));
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [openSeller, setOpenSeller] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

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
        return { full: ((row as { full_name?: string | null } | null)?.full_name ?? "").trim() || null, first: firstName((row as { full_name?: string | null } | null)?.full_name) || null };
      } catch { return { full: null, first: null }; }
    },
  });

  const data = q.data ?? null;
  const sections = useMemo(() => sectionsFor(data), [data]);
  const requested = (params.get("s") ?? "carteira") as SectionId;
  const active: SectionId = sections.some((s) => s.id === requested) ? requested : "carteira";
  const current = sections.find((s) => s.id === active);

  const go = useCallback((id: string) => {
    setParams((p) => { const n = new URLSearchParams(p); if (id === "carteira") n.delete("s"); else n.set("s", id); return n; }, { replace: true });
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [setParams]);

  const logout = async () => {
    await supabase.auth.signOut();
    qc.clear();
    navigate("/gerentes", { replace: true });
  };

  const refreshAll = useCallback(() => { void qc.refetchQueries({ type: "active" }); }, [qc]);

  const platform = data?.role === "employee";
  const kyc = data?.metrics.kycPending ?? 0;
  const canReview = !!data && (data.flags.approveKyc || data.flags.rejectKyc);
  const changeRange = useCallback((r: AdminRange) => { setRange(r); setPage(1); }, []);

  const navSection = "Equipe";
  const shellSections = useMemo(() => [{
    id: "painel", label: navSection, icon: Gauge,
    items: sections.map((s) => ({ id: s.id, label: s.label, icon: s.icon })),
  }], [sections, navSection]);
  const tabbar = useMemo(() => sections.slice(0, 4).map((s) => ({ id: s.id, label: TABBAR_LABEL[s.id] ?? s.label, icon: s.icon })), [sections]);
  // O que espera decisão desta conta: só as verificações, e só para quem pode decidir.
  const queues = useMemo<ShellQueue[]>(() => (canReview && kyc > 0
    ? [{ tabId: "sellers", label: "Verificações para analisar", count: kyc, detail: "Sellers que enviaram os documentos" }] : []), [canReview, kyc]);

  const shellInfo = useMemo<AdminShellInfo>(() => ({
    crumb: { section: navSection, label: current?.label ?? (platform ? "Visão geral" : "Carteira") },
    period: PERIOD_SECTIONS.has(active) ? { range, onChange: changeRange } : null,
    refresh: { run: refreshAll, busy: q.isFetching, lastSync: q.dataUpdatedAt ? new Date(q.dataUpdatedAt) : null, failed: q.isError },
    navigate: go,
  }), [navSection, current?.label, platform, active, range, changeRange, refreshAll, q.isFetching, q.dataUpdatedAt, q.isError, go]);

  const search_ = (text: string) => {
    const t = text.trim().toLowerCase();
    return sections.filter((s) => s.label.toLowerCase().includes(t) || s.hint.toLowerCase().includes(t)).map((s) => ({ id: s.id, label: s.label, section: navSection, icon: s.icon }));
  };

  const notice = q.isError ? (
    <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>
      {data ? "Não foi possível atualizar. Os números abaixo são da última leitura." : `Não foi possível carregar sua carteira. ${staffError(q.error)}`}
    </Notice>
  ) : data && active === "carteira" && data.role === "employee" && !data.flags.viewTransactions && !data.flags.viewSupport ? (
    <Notice tone="info">Vendas e suporte aparecem aqui quando o dono liberar essas permissões para você.</Notice>
  ) : null;

  return (
    <PlatformScopeProvider value={platform}>
      <AdminShellContext.Provider value={shellInfo}>
        <AdminShell
          tag="equipe"
          sections={shellSections}
          activeId={active}
          onNavigate={go}
          search={search_}
          tabbar={tabbar}
          queues={queues}
          queuesKnown={!!data}
          account={{ name: me.data?.full || (data ? ROLE_LABEL[data.role] : "Equipe"), email: user?.email ?? null }}
          theme={theme === "dark" ? "dark" : "light"}
          onToggleTheme={toggleTheme}
          onLogout={() => void logout()}
          notice={notice}
          scrollRef={scrollRef}
        >
          <div key={active}>
            <Suspense fallback={<div className="au-page"><SkeletonRows rows={6} label="Carregando a tela" /></div>}>
              {active === "carteira" && <PortfolioSection data={data} loading={q.isPending} range={range} onOpenSeller={setOpenSeller} onGo={go} name={me.data?.first ?? null} />}
              {active === "sellers" && (
                <SellersSection data={data} loading={q.isPending} fetching={q.isFetching} failed={q.isError} search={search} page={page}
                  onSearch={(v) => { setSearch(v); setPage(1); }} onPage={setPage} onOpen={setOpenSeller} />
              )}
              {active === "vendas" && data && <TransactionsSection range={range} />}
              {active === "suporte" && data && <SupportCenter isAdmin={false} hasSupportAccess={data.flags.viewSupport} />}
              {active === "comissao" && data && <CommissionSection data={data} range={range} />}
              {active === "pedidos" && data && <RequestsSection />}
            </Suspense>
          </div>
        </AdminShell>
      </AdminShellContext.Provider>
      <SellerSheet sellerId={openSeller} portfolio={data} onClose={() => setOpenSeller(null)} onChanged={() => void qc.invalidateQueries({ queryKey: ["staff-portfolio"] })} />
    </PlatformScopeProvider>
  );
}
