import { lazy, Suspense, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { uniqueChannelName } from "@/lib/realtime";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTheme } from "@/hooks/useTheme";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { useTableCards } from "@/hooks/useTableCards";
import { useHtmlClass } from "@/lib/htmlSkin";
import { useReason } from "@/components/seller-ui/confirm";
import { useIdleLogout } from "@/hooks/useIdleLogout";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";
import { logAdminAction } from "@/lib/auditLog";
import { useQueryClient } from "@tanstack/react-query";
import { startOfDay, endOfDay } from "date-fns";
import { LayoutDashboard } from "lucide-react";
import { todayInSaoPaulo } from "@/components/period/periodMeta";
import { AdminButton, AdminShell, AdminShellContext, Notice, ShellGate, SkeletonRows, type AdminShellInfo, type ShellNavItem, type ShellQueue } from "@/features/admin-ui";
import { useAdminQueues } from "@/features/admin-ui/adminQueues";
import { canOpenTab, canonicalTab, resolveActiveTab, searchTabs, sectionsFor, tabPlace, PERIOD_TABS, SECTION_ICONS, TABBAR_IDS, TABBAR_LABEL } from "./adminNav";
import { typeForTab } from "@/features/admin-disputes/disputesModel";

/**
 * Telas já refeitas no kit novo (`src/features/admin-ui`). As outras são embrulhadas em `.admin-shell`, que aproxima
 * do desenho novo o que elas escreveram à mão. Ao migrar uma aba, ponha o id aqui.
 */
export const MIGRATED_TABS: ReadonlySet<string> = new Set(["god-mode", "transactions", "withdrawals", "refund-approvals", "sellers", "top-sellers", "inactive-sellers", "employees", "managers", "staff-commissions", "staff-requests", "command-center", "analytics", "kyc", "products", "top-products", "courses", "coupons", "risk-compliance", "abuse-metrics", "settings", "acquirers-panel", "fin-metrics", "disputes", "medpix", "chargeback", "refunds", "premed", "payment-links", "checkout-deliveries", "financial-audit", "affiliates", "subscriptions", "referrals", "support", "rewards", "corridas", "goals", "error-logs", "notifications", "tools", "audit"]);

const AdminOverviewTab = lazy(() => import("./tabs/AdminOverviewTab"));
const AdminSellersTab = lazy(() => import("./tabs/AdminSellersTab"));
const KycCenter = lazy(() => import("@/features/admin-kyc/KycCenter"));
const ProductsCenter = lazy(() => import("@/features/admin-products/ProductsCenter"));
const FinancialAuditTab = lazy(() => import("@/features/admin-finance/FinancialAuditTab"));
const DisputesCenter = lazy(() => import("@/features/admin-disputes/DisputesCenter"));
const RefundApprovalsTab = lazy(() => import("@/features/admin-finance/RefundApprovalsTab"));
const StaffRequestsTab = lazy(() => import("@/features/admin-finance/StaffRequestsTab"));
const AcquirersPanel = lazy(() => import("@/features/admin-finance/AcquirersPanel"));
const FinancialMetricsTab = lazy(() => import("@/features/admin-finance/FinancialMetricsPanel"));
const AdminTransactionsTab = lazy(() => import("./tabs/AdminTransactionsTab"));
const AdminWithdrawalsTab = lazy(() => import("./tabs/AdminWithdrawalsTab"));
const CouponsCenter = lazy(() => import("@/features/admin-coupons/CouponsCenter"));
const CoursesCenter = lazy(() => import("@/features/admin-courses/CoursesCenter"));
const AuditCenter = lazy(() => import("@/features/admin-audit/AuditCenter"));
const SettingsCenter = lazy(() => import("@/features/admin-settings/SettingsCenter"));
const AdminEmployeesTab = lazy(() => import("./tabs/AdminEmployeesTab"));
const AdminTopSellersTab = lazy(() => import("./tabs/AdminTopSellersTab"));
const TopProductsCenter = lazy(() => import("@/features/admin-top-products/TopProductsCenter"));
const ErrorsCenter = lazy(() => import("@/features/admin-errors/ErrorsCenter"));
const AdminInactiveSellersTab = lazy(() => import("./tabs/AdminInactiveSellersTab"));
const AdminRiskComplianceTab = lazy(() => import("./tabs/AdminRiskComplianceTab"));
const AdminAbuseMetricsTab = lazy(() => import("./tabs/AdminAbuseMetricsTab"));
const AdminAnalyticsTab = lazy(() => import("./tabs/AdminAnalyticsTab"));
const AdminManagersTab = lazy(() => import("./tabs/AdminManagersTab"));
const AdminStaffCommissionsTab = lazy(() => import("./tabs/AdminStaffCommissionsTab"));
const NotificationsCenter = lazy(() => import("@/features/admin-notifications/NotificationsCenter"));
const AffiliatesCenter = lazy(() => import("@/features/admin-affiliates/AffiliatesCenter"));
const SupportCenter = lazy(() => import("@/features/admin-support/SupportCenter"));
const SubscriptionsCenter = lazy(() => import("@/features/admin-subscriptions/SubscriptionsCenter"));
const ReferralsCenter = lazy(() => import("@/features/admin-referrals/ReferralsCenter"));
const RewardsCenter = lazy(() => import("@/features/admin-rewards/RewardsCenter"));
const RaceCenter = lazy(() => import("@/features/admin-race/RaceCenter"));
const GoalsCenter = lazy(() => import("@/features/admin-goals/GoalsCenter"));
const AdminCommandCenterTab = lazy(() => import("./tabs/AdminCommandCenterTab"));
const ToolsCenter = lazy(() => import("@/features/admin-tools/ToolsCenter"));
const AdminPaymentLinksTab = lazy(() => import("./tabs/AdminPaymentLinksTab"));
const AdminCheckoutDeliveriesTab = lazy(() => import("./tabs/AdminCheckoutDeliveriesTab"));

type TabId = string;

const hhmm = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export default function AdminDashboard() {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  useIdleLogout(15);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { theme, toggleTheme } = useTheme();
  // Os diálogos do admin (portais fora da casca) usam o kit seller-ui, que depende destas classes no <html>.
  useSellerSkin();
  useTableCards();
  // Marca o <html> enquanto o admin está aberto: os tokens do kit e os popups dependem dela.
  useHtmlClass("vp-admin");
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const queryClient = useQueryClient();
  const [transactions, setTransactions] = useState<Tables<"transactions">[]>([]);
  const [profiles, setProfiles] = useState<Tables<"profiles">[]>([]);
  const [products, setProducts] = useState<Tables<"products">[]>([]);
  const [withdrawals, setWithdrawals] = useState<Tables<"withdrawals">[]>([]);
  const lastLoadAtRef = useRef<number>(0);
  const loadRequestRef = useRef(0);
  const loadInFlightRef = useRef(false);
  const reloadQueuedRef = useRef(false);
  const latestLoadRef = useRef<() => Promise<void>>(async () => {});
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isEmployee, setIsEmployee] = useState(false);
  const [hasSupportPerm, setHasSupportPerm] = useState(false);
  const [roleChecked, setRoleChecked] = useState(false);
  const [roleFailed, setRoleFailed] = useState(false);
  const [roleAttempt, setRoleAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  // Falha ao carregar/atualizar os dados do painel: fica na tela até a próxima carga dar certo.
  const [loadError, setLoadError] = useState(false);
  // A aba ativa vive na URL (?tab=...) para sobreviver a refresh e voltar/avançar.
  const urlTab = searchParams.get("tab") ?? "";
  const access = useMemo(() => ({ isEmployee, hasSupportPerm }), [isEmployee, hasSupportPerm]);
  const activeTab: TabId = resolveActiveTab(urlTab, access);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [dateRange, setDateRange] = useState<{ from: Date; to: Date }>(() => {
    const today = todayInSaoPaulo();
    return { from: startOfDay(today), to: endOfDay(today) };
  });
  const latestRangeRef = useRef(dateRange);
  latestRangeRef.current = dateRange;

  const loadData = useCallback(async () => {
    if (loadInFlightRef.current) {
      reloadQueuedRef.current = true;
      return;
    }
    loadInFlightRef.current = true;
    const requestId = ++loadRequestRef.current;
    setSyncing(true);
    try {
      const { data, error } = await supabase.rpc("get_admin_dashboard_data" as never, {
        _from: dateRange.from.toISOString(), _to: dateRange.to.toISOString(),
        _tx_limit: 5000, _profile_limit: 2000, _product_limit: 2000, _withdrawal_limit: 5000,
      } as never);
      if (error) throw error;
      const payload = (data ?? {}) as {
        transactions?: Tables<"transactions">[];
        profiles?: Tables<"profiles">[];
        products?: Tables<"products">[];
        withdrawals?: Tables<"withdrawals">[];
      };
      if (requestId !== loadRequestRef.current || latestRangeRef.current !== dateRange) return;
      setTransactions(payload.transactions ?? []);
      setProfiles(payload.profiles ?? []);
      setProducts(payload.products ?? []);
      setWithdrawals(payload.withdrawals ?? []);
      setLastSync(new Date());
      setLoadError(false);
      lastLoadAtRef.current = Date.now();
    } catch {
      // Sem toast: a atualização automática roda a cada minuto e empilharia avisos. O aviso fixo da casca basta.
      if (requestId === loadRequestRef.current) setLoadError(true);
    } finally {
      loadInFlightRef.current = false;
      if (requestId === loadRequestRef.current) setSyncing(false);
      if (reloadQueuedRef.current) {
        reloadQueuedRef.current = false;
        void latestLoadRef.current();
      }
    }
  }, [dateRange.from, dateRange.to]); // eslint-disable-line react-hooks/exhaustive-deps

  latestLoadRef.current = loadData;

  // ── Papel: confere uma vez por CONTA (user.id). O objeto `user` muda a cada evento de sessão (voltar à aba,
  // renovar o token, confirmar a senha); depender dele refazia a conferência à toa. ──
  useEffect(() => {
    if (authLoading) return;
    if (!userId) { navigate("/admin-matheus", { replace: true }); return; }
    let cancelled = false;
    setRoleFailed(false);
    (async () => {
      try {
        const [adminRes, employeeRes, permRes] = await Promise.all([
          supabase.rpc("current_user_has_role", { _role: "admin" }),
          supabase.rpc("current_user_has_role", { _role: "employee" }),
          supabase.from("staff_permissions").select("permission_key").eq("user_id", userId).eq("permission_key", "view_support"),
        ]);
        if (cancelled) return;
        // Erro de rede/servidor não é "sem permissão": não manda para o login, deixa tentar de novo.
        if (adminRes.error || employeeRes.error) throw adminRes.error ?? employeeRes.error;
        const hasAdmin = adminRes.data === true;
        const hasEmployee = employeeRes.data === true;
        const hasSupport = (permRes.data?.length ?? 0) > 0;
        if (!hasAdmin && !hasEmployee) { navigate("/admin-matheus"); return; }
        if (hasAdmin) setIsAdmin(true);
        else if (hasEmployee) setIsEmployee(true);
        setHasSupportPerm(hasSupport);
        setRoleChecked(true);
      } catch {
        if (!cancelled) setRoleFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, authLoading, navigate, roleAttempt]);

  // ── Carga da casca (muda com o período, sem reconferir o papel) ──
  useEffect(() => {
    if (!roleChecked) return;
    let cancelled = false;
    (async () => {
      await loadData();
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [roleChecked, loadData]);

  useEffect(() => {
    if (!roleChecked) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reconcile = () => {
      if (timer) return;
      const elapsed = Date.now() - lastLoadAtRef.current;
      const wait = Math.max(500, 10_000 - elapsed);
      timer = setTimeout(() => { timer = null; void loadData(); }, wait);
    };
    const channel = supabase.channel(uniqueChannelName("admin-financial-sync"))
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, reconcile)
      .on("postgres_changes", { event: "*", schema: "public", table: "withdrawals" }, reconcile)
      .on("postgres_changes", { event: "*", schema: "public", table: "disputes" }, reconcile)
      .on("postgres_changes", { event: "*", schema: "public", table: "financial_ledger" }, reconcile)
      .on("postgres_changes", { event: "*", schema: "public", table: "balance_adjustments" }, reconcile)
      .subscribe((status) => { if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reconcile(); });
    const onFocus = () => { if (document.visibilityState === "visible") void loadData(); };
    window.addEventListener("focus", onFocus);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      void supabase.removeChannel(channel);
    };
  }, [roleChecked, loadData]);

  // ── Atualização silenciosa a cada 60 s (só com a aba do navegador visível) ──
  useEffect(() => {
    if (!roleChecked) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") loadData();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [roleChecked, loadData]);

  const queues = useAdminQueues(roleChecked && isAdmin);

  const handleWithdrawalAction = async (id: string, action: "approved" | "rejected") => {
    if (!isAdmin) { toast.error("Sem permissão"); return; }
    if (action === "approved") {
      toast.error("Saques estão indisponíveis sem uma adquirente configurada.");
      return;
    }
    const reason = await askReason({
      title: "Recusar este saque",
      description: "O valor reservado volta para o saldo do seller. O seller recebe o aviso de saque recusado com o motivo que você escrever.",
      label: "Motivo da recusa",
      minLength: 5,
      confirmLabel: "Recusar saque",
      tone: "danger",
    });
    if (!reason) return;
    // O servidor recusa, devolve o saldo e audita (`admin_reject_withdrawal`); a escrita direta foi fechada na fase 2.
    const { error } = await supabase.rpc("admin_reject_withdrawal" as never, { _id: id, _reason: reason.slice(0, 500) } as never);
    if (error) {
      const msg = String((error as { message?: unknown }).message ?? "");
      if (/já foi decidido/i.test(msg)) { toast.error("Este saque já foi decidido."); void loadData(); return; }
      const human = /^[a-záéíóúâêôãõç ]/i.test(msg) && msg.length <= 200 && !/relation|column|function|PGRST|schema/i.test(msg);
      toast.error("Não foi possível recusar o saque.", { description: human ? `${msg.charAt(0).toUpperCase()}${msg.slice(1)}` : "Tente de novo em instantes." });
      return;
    }
    toast.success("Saque recusado");
    void loadData();
    void queryClient.invalidateQueries({ queryKey: ["admin-queues"] });
  };

  const handleLogout = async () => {
    await logAdminAction("admin_logout", "session", userId ?? "unknown");
    try { await supabase.auth.signOut(); } catch { /* sem rede: a sessão local é descartada do mesmo jeito */ }
    queryClient.clear();
    navigate("/admin-matheus", { replace: true });
  };

  const fmtCurrency = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const pendingWd = withdrawals.filter((w) => w.status === "pending");

  const go = useCallback((tabId: TabId, params?: Record<string, string>) => {
    if (!canOpenTab(tabId, access)) {
      toast.error("Sem permissão para acessar esta área");
      return;
    }
    // Clicar na aba que já está aberta não empilha outra entrada no histórico do navegador.
    // `params` abre a tela já numa visão (ex.: Antifraude com `visao=trilha`).
    if (tabId !== activeTab || params) setSearchParams({ ...(params ?? {}), tab: tabId });
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [access, activeTab, setSearchParams]);

  const allSections = useMemo(() => sectionsFor(access), [access]);
  const shellSections = useMemo(() => allSections.map((s) => ({ id: s.id, label: s.label, icon: SECTION_ICONS[s.id] ?? LayoutDashboard, items: s.items.map((i) => ({ id: i.id, label: i.label, icon: i.icon })) })), [allSections]);
  const tabbar = useMemo<ShellNavItem[]>(() => (isAdmin ? TABBAR_IDS.flatMap((id) => {
    const item = allSections.flatMap((s) => s.items).find((i) => i.id === id);
    return item ? [{ id, label: TABBAR_LABEL[id] ?? item.label, icon: item.icon }] : [];
  }) : []), [allSections, isAdmin]);

  // Contagens do menu e do sino: as do servidor; se a leitura falhar, vale ao menos a de saques da carga da casca.
  const shellQueues = useMemo<ShellQueue[]>(() => {
    if (queues.data) return queues.data.map((q) => ({ tabId: q.tabId, label: q.label, count: q.count, detail: q.amount ? fmtCurrency(q.amount) : undefined }));
    if (!isAdmin) return [];
    return [{ tabId: "withdrawals", label: "Saques na fila", count: pendingWd.length, detail: pendingWd.length ? fmtCurrency(pendingWd.reduce((n, w) => n + Number(w.amount), 0)) : undefined }];
  }, [queues.data, isAdmin, pendingWd]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAll = useCallback(() => {
    void loadData();
    // "Atualizar" vale para o que está na tela: refaz também as consultas abertas da aba.
    void queryClient.refetchQueries({ type: "active" });
  }, [loadData, queryClient]);

  const place = tabPlace(activeTab);
  const shellInfo = useMemo<AdminShellInfo>(() => ({
    crumb: place ?? undefined,
    period: PERIOD_TABS.has(activeTab) ? { range: dateRange, onChange: setDateRange } : null,
    refresh: { run: refreshAll, busy: syncing, lastSync, failed: loadError },
    navigate: go,
  }), [place?.section, place?.label, activeTab, dateRange, refreshAll, syncing, lastSync, loadError, go]); // eslint-disable-line react-hooks/exhaustive-deps

  if (roleFailed) {
    return (
      <ShellGate title="Não deu para confirmar seu acesso" text="Costuma ser a conexão. Nenhuma permissão foi alterada. Tente de novo; se continuar, saia e entre outra vez."
        actions={<>
          <AdminButton variant="primary" onClick={() => setRoleAttempt((n) => n + 1)}>Tentar de novo</AdminButton>
          <AdminButton onClick={() => void handleLogout()}>Sair</AdminButton>
        </>} />
    );
  }

  if (loading) return <ShellGate busy text="Carregando o painel" />;

  const me = profiles.find((p) => p.user_id === userId);
  const notice = loadError ? (
    <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void loadData(), busy: syncing }}>
      {lastSync ? `Não foi possível atualizar o painel. Vendas, sellers e saques são de ${hhmm(lastSync)}.` : "Não foi possível carregar os dados do painel (vendas, sellers, produtos e saques do período)."}
    </Notice>
  ) : null;

  const legacy = !MIGRATED_TABS.has(activeTab);

  return (
    <AdminShellContext.Provider value={shellInfo}>
      <AdminShell
        tag={isEmployee ? "equipe" : "admin"}
        sections={shellSections}
        activeId={canonicalTab(activeTab)}
        onNavigate={go}
        search={(q) => searchTabs(allSections, q)}
        tabbar={tabbar}
        queues={shellQueues}
        queuesKnown={!!queues.data}
        account={{ name: me?.full_name || (isEmployee ? "Equipe" : "Administrador"), email: user?.email ?? me?.email ?? null }}
        theme={theme === "dark" ? "dark" : "light"}
        onToggleTheme={toggleTheme}
        onLogout={() => void handleLogout()}
        notice={notice}
        scrollRef={scrollRef}
      >
        <div key={activeTab} className={legacy ? "admin-shell au-page" : undefined}>
          <Suspense fallback={<div className={legacy ? undefined : "au-page"}><SkeletonRows rows={6} label="Carregando a tela" /></div>}>
              {activeTab === "god-mode" && (
                <AdminOverviewTab
                  transactions={transactions} profiles={profiles} products={products}
                  withdrawals={withdrawals} onWithdrawalAction={handleWithdrawalAction}
                  dateRange={dateRange} loadFailed={loadError && !lastSync}
                  onNavigate={go}
                />
              )}
              {activeTab === "tools" && <ToolsCenter isAdmin={isAdmin} dateRange={dateRange} />}
              {activeTab === "command-center" && isAdmin && (
                <AdminCommandCenterTab
                  dateRange={dateRange}
                  fmtCurrency={fmtCurrency}
                  onNavigate={(id, params) => go(id, params)}
                />
              )}
              {activeTab === "analytics" && isAdmin && (
                <AdminAnalyticsTab dateRange={dateRange} fmtCurrency={fmtCurrency} />
              )}
              {activeTab === "transactions" && (
                <AdminTransactionsTab profiles={profiles} products={products} dateRange={dateRange} onNavigate={isAdmin ? (id) => go(id) : undefined} />
              )}
              {activeTab === "sellers" && isAdmin && (
                <AdminSellersTab profiles={profiles} transactions={transactions} withdrawals={withdrawals} onReload={loadData} fmtCurrency={fmtCurrency} isAdmin={isAdmin} dateRange={dateRange} />
              )}
              {activeTab === "kyc" && isAdmin && <KycCenter isAdmin={isAdmin} />}
              {activeTab === "products" && <ProductsCenter isAdmin={isAdmin} />}
              {activeTab === "top-sellers" && isAdmin && (
                <AdminTopSellersTab dateRange={dateRange} fmtCurrency={fmtCurrency} />
              )}
              {activeTab === "top-products" && isAdmin && (
                <TopProductsCenter dateRange={dateRange} fmtCurrency={fmtCurrency} />
              )}
              {activeTab === "withdrawals" && isAdmin && (
                <AdminWithdrawalsTab withdrawals={withdrawals} profiles={profiles} onReload={loadData} />
              )}
              {activeTab === "risk-compliance" && isAdmin && (
                <AdminRiskComplianceTab />
              )}
              {activeTab === "abuse-metrics" && isAdmin && <AdminAbuseMetricsTab />}
              {activeTab === "financial-audit" && isAdmin && <FinancialAuditTab profiles={profiles} />}
              {activeTab === "refund-approvals" && isAdmin && <RefundApprovalsTab />}
              {activeTab === "staff-requests" && isAdmin && <StaffRequestsTab profiles={profiles} />}
              {activeTab === "acquirers-panel" && isAdmin && <AcquirersPanel profiles={profiles} />}
              {activeTab === "fin-metrics" && isAdmin && <FinancialMetricsTab profiles={profiles} />}
              {["disputes", "medpix", "refunds", "chargeback", "premed"].includes(activeTab) && isAdmin && (
                <DisputesCenter
                  onNavigate={(id) => go(id)}
                  initialType={typeForTab(activeTab)}
                />
              )}
              {activeTab === "employees" && isAdmin && <AdminEmployeesTab profiles={profiles} onReload={loadData} />}
              {activeTab === "managers" && isAdmin && <AdminManagersTab profiles={profiles} onReload={loadData} />}
              {activeTab === "staff-commissions" && isAdmin && <AdminStaffCommissionsTab profiles={profiles} />}
              {activeTab === "notifications" && isAdmin && <NotificationsCenter isAdmin={isAdmin} />}
              {activeTab === "coupons" && isAdmin && <CouponsCenter isAdmin={isAdmin} />}
              {activeTab === "courses" && isAdmin && <CoursesCenter isAdmin={isAdmin} />}
              {activeTab === "affiliates" && isAdmin && <AffiliatesCenter isAdmin={isAdmin} />}
              {activeTab === "subscriptions" && isAdmin && <SubscriptionsCenter isAdmin={isAdmin} />}
              {activeTab === "referrals" && isAdmin && <ReferralsCenter isAdmin={isAdmin} />}
              {activeTab === "payment-links" && isAdmin && <AdminPaymentLinksTab />}
              {activeTab === "checkout-deliveries" && isAdmin && <AdminCheckoutDeliveriesTab />}
              {activeTab === "support" && (isAdmin || hasSupportPerm) && <SupportCenter isAdmin={isAdmin} hasSupportAccess={hasSupportPerm} />}
              {activeTab === "rewards" && <RewardsCenter isAdmin={isAdmin} />}
              {activeTab === "corridas" && <RaceCenter isAdmin={isAdmin} />}
              {activeTab === "goals" && <GoalsCenter isAdmin={isAdmin} />}
              {activeTab === "audit" && isAdmin && <AuditCenter isAdmin={isAdmin} />}
              {activeTab === "error-logs" && isAdmin && <ErrorsCenter isAdmin={isAdmin} />}
              {activeTab === "inactive-sellers" && isAdmin && (
                <AdminInactiveSellersTab fmtCurrency={fmtCurrency} />
              )}
              {activeTab === "settings" && isAdmin && <SettingsCenter isAdmin={isAdmin} onNavigate={(id) => go(id)} />}
          </Suspense>
        </div>
      </AdminShell>
      {reasonDialog}
    </AdminShellContext.Provider>
  );
}
