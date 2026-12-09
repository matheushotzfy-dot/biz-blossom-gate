import { SidebarProvider } from "@/components/ui/sidebar";
import { supabase } from "@/integrations/supabase/client";
import { SellerTopbar } from "@/components/seller-shell/SellerTopbar";
import { SellerRail } from "@/components/seller-shell/SellerRail";
import { MobileBottomNav } from "./MobileBottomNav";
import { MobileRevenueBar } from "./MobileRevenueBar";
import { GlobalSearchDialog } from "./GlobalSearchDialog";
import { NotificationPanel, useNotificationCount } from "@/components/NotificationPanel";
import { KycOnboardingPopup } from "@/components/KycOnboardingPopup";
import { PinnedNotices } from "@/features/notifications/PinnedNotices";
import { useNotificationsLive } from "@/features/notifications/useNotificationsLive";
import { Outlet, useNavigate } from "react-router-dom";

import { AlertTriangle, ArrowRight, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { ProfileProvider, useProfile } from "@/hooks/useProfile";
import { usePrefetchDashboardData, useWithdrawals, useLedgerBalance } from "@/hooks/useQueryData";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { useSupportAlerts } from "@/hooks/useSupportUnread";
import { Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useKycStatus } from "@/hooks/useKycStatus";
import { usePrivacyMode } from "@/hooks/usePrivacyMode";
import { prefetchIdleRoutes } from "@/lib/routePrefetch";
import { kycBanner, topbarKyc, type KycKey } from "@/components/account/accountMeta";



/** Enquanto a página do painel carrega, a casca (menu, topo) continua na tela. */
function PageFallback() {
  return (
    <div className="vp-late flex min-h-[50vh] w-full items-center justify-center">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />
    </div>
  );
}

function DashboardLayoutInner() {
 const { user } = useAuth();
 const { theme, toggleTheme } = useTheme();
 const { profile } = useProfile();
 const kyc = useKycStatus();
 const kycLook = kyc.resolved ? topbarKyc(kyc.state as KycKey) : { label: "Verificação pendente", tone: "warn" as const };
 const kycBannerInfo = kyc.resolved ? kycBanner(kyc.state as KycKey) : null;
 usePrefetchDashboardData();
 useRealtimeSync();
 useSupportAlerts();
 // Sino, avisos fixados da equipe e "Venda aprovada" / "Pix gerado" na tela.
 useNotificationsLive();
 // Aquece os chunks das abas mais usadas em segundo plano (evita "só carregando").
 useEffect(() => { prefetchIdleRoutes(); }, []);
 // Identidade do seller: clara (a do cadastro) por padrão; escura só se o perfil escolher "escuro".
 // As classes ficam no <html> para que diálogos e menus em portal herdem os mesmos tokens.
 useEffect(() => {
   const root = document.documentElement;
   root.classList.add("vp-seller");
   root.classList.toggle("vp-noir", theme === "dark");
   return () => root.classList.remove("vp-seller", "vp-noir");
 }, [theme]);
 const navigate = useNavigate();

  const { pathname, search } = useLocation();
  // O Suporte guarda rascunhos e a conversa aberta no estado da página e limpa ?novo=/?chamado= depois de usar:
  // trocar a query ali não pode remontar a tela.
  const routeKey = pathname === "/suporte" ? pathname : pathname + search;
 const scrollRef = useRef<HTMLDivElement>(null);
 const [searchOpen, setSearchOpen] = useState(false);
 const [notifOpen, setNotifOpen] = useState(false);
   const unreadCount = useNotificationCount();
   const { data: withdrawals = [] } = useWithdrawals();
   const { data: ledgerBalance = 0 } = useLedgerBalance();
   const { hidden: privacyHidden, toggle: togglePrivacy } = usePrivacyMode();
   // Single source of truth: ledger RPC (same as Dashboard / Extrato / Saques)
   const balance = ledgerBalance;


  useEffect(() => {
  scrollRef.current?.scrollTo({ top: 0, left: 0 });
   }, [routeKey]);

 // Cmd+K shortcut
 useEffect(() => {
 const handler = (e: KeyboardEvent) => {
 if ((e.metaKey || e.ctrlKey) && e.key === "k") {
 e.preventDefault();
 setSearchOpen(true);
 }
 };
 window.addEventListener("keydown", handler);
 return () => window.removeEventListener("keydown", handler);
 }, []);

 return (
      <SidebarProvider open={false} onOpenChange={() => {}} className="block">
  <div className="vp-seller-shell vp-stage flex h-full w-full">
          <SellerRail />
  <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <SellerTopbar
            unread={unreadCount}
            onOpenNotifications={() => setNotifOpen(!notifOpen)}
            onOpenSearch={() => setSearchOpen(true)}
            avatarUrl={profile?.avatar_url}
            name={profile?.full_name}
            email={profile?.email}
            kyc={kyc.resolved ? (kyc.state as KycKey) : undefined}
            kycApproved={kyc.approved}
            kycLabel={kycLook.label}
            kycTone={kycLook.tone}
            balance={balance}
            hidden={privacyHidden}
            onToggleHidden={togglePrivacy}
          />



{/* ─── VERIFICATION BANNER ─── */}
 {kyc.resolved && kycBannerInfo && (
 <button
 type="button"
 onClick={() => navigate(kycBannerInfo.to)}
 className={cn(
 "seller-clickable relative z-20 mx-3 mt-2 flex cursor-pointer items-center gap-2.5 rounded-2xl border px-4 py-2.5 sm:mx-5 md:mx-8",
 kycBannerInfo.tone === "alert" ? "border-destructive/20 bg-destructive/[0.08] text-destructive hover:bg-destructive/[0.12]" : "border-warning/20 bg-warning/[0.08] text-warning hover:bg-warning/[0.12]",
 )}
 >
 <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
 <p className="flex-1 text-left text-[13px] font-semibold leading-snug">{kycBannerInfo.text}</p>
 <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
 </button>
 )}

 <MobileRevenueBar />

             <div ref={scrollRef} className={cn("dashboard-scroll-field relative z-10 flex-1 min-h-0", pathname === "/suporte" ? "flex flex-col overflow-hidden pb-20 xl:pb-0" : "overflow-y-auto overscroll-contain px-3 sm:px-5 md:px-8 pb-28 xl:pb-12")}>
   <div className={cn("mx-auto w-full", pathname === "/suporte" ? "flex min-h-0 flex-1 flex-col max-w-none" : "py-3 md:pb-8 md:pt-1", pathname !== "/suporte" && (pathname.startsWith("/premiacoes") ? "max-w-none" : "max-w-[1440px]"))}>
  <PinnedNotices className={cn("shrink-0", pathname === "/suporte" ? "px-3 pt-3 sm:px-5 md:px-8" : "mb-4 md:mt-2")} />
  <div key={routeKey} className={cn("page-fluid", pathname === "/suporte" && "flex min-h-0 flex-1 flex-col")}>
  <Suspense fallback={<PageFallback />}><Outlet /></Suspense>
  </div>
  </div>
 </div>
 </div>

 <MobileBottomNav />
 </div>

 <GlobalSearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
 <NotificationPanel open={notifOpen} onClose={() => setNotifOpen(false)} />

 <KycOnboardingPopup />
 </SidebarProvider>
 );
}

export function DashboardLayout() {
 return (
 <ProfileProvider>
 <DashboardLayoutInner />
 </ProfileProvider>
 );
}
