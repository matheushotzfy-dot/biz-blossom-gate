import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { defaultShouldDehydrateQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { BrowserRouter, Routes, Route, Navigate, useParams, useLocation } from "react-router-dom";
import { Suspense, lazy } from "react";
import { Loader2 } from "lucide-react";
import Index from "./pages/Index";
import ScrollToTop from "@/components/ScrollToTop";
import { RequireAuth } from "@/hooks/useAuth";
import { RequireAdmin } from "@/hooks/useAdminGuard";
import { RequireManager } from "@/hooks/useManagerGuard";
import { ThemeProvider } from "@/hooks/useTheme";
import ImpersonationBanner from "./components/ImpersonationBanner";
import CookieConsent from "./components/CookieConsent";

/**
 * Route-level code splitting.
 * Only the landing page, auth and the seller dashboard ship in the main bundle;
 * every other route is fetched on demand, which keeps the initial payload small.
 */
// Só a landing (Index) vai no pacote inicial: quem abre o site não baixa o painel, o login nem os gráficos.
const Auth = lazy(() => import("./pages/Auth"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const DashboardLayout = lazy(() => import("@/components/layout/DashboardLayout").then((m) => ({ default: m.DashboardLayout })));
const AuthCallback = lazy(() => import("./pages/AuthCallback"));
const DocumentacaoPublica = lazy(() => import("./pages/DocumentacaoPublica"));
const PerfilHub = lazy(() => import("./pages/PerfilHub"));
const PremiacoesHub = lazy(() => import("./pages/PremiacoesHub"));
const SaquesHub = lazy(() => import("./pages/financeiro/SaquesHub"));
const ConfigFinanceiro = lazy(() => import("./pages/financeiro/ConfigFinanceiro"));
const Vendas = lazy(() => import("./pages/vendas/Vendas"));
const Produtos = lazy(() => import("./pages/vendas/Produtos"));
const Checkout = lazy(() => import("./pages/vendas/Checkout"));
const CheckoutBuilder = lazy(() => import("./pages/vendas/CheckoutBuilder"));
const ProductEditor = lazy(() => import("./pages/vendas/ProductEditor"));
const IntegracoesHub = lazy(() => import("./pages/IntegracoesHub"));
const Conteudo = lazy(() => import("./pages/vendas/Conteudo"));
const CourseBuilder = lazy(() => import("./pages/vendas/CourseBuilder"));
const Afiliados = lazy(() => import("./pages/vendas/Afiliados"));
const Coproducoes = lazy(() => import("./pages/vendas/Coproducoes"));
const Cupons = lazy(() => import("./pages/vendas/Cupons"));
const LinkPagamento = lazy(() => import("./pages/vendas/LinkPagamento"));
const Disputas = lazy(() => import("./pages/vendas/Disputas"));
const ControleGastos = lazy(() => import("./pages/financeiro/ControleGastos"));
const Taxas = lazy(() => import("./pages/financeiro/Taxas"));
const Suporte = lazy(() => import("./pages/Suporte"));
const AdminLogin = lazy(() => import("./pages/admin/AdminLogin"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const PublicCheckout = lazy(() => import("./pages/PublicCheckout"));
const CheckoutPreview = lazy(() => import("./pages/CheckoutPreview"));
const PublicPaymentLink = lazy(() => import("./pages/PublicPaymentLink"));
const ImpersonateReceiver = lazy(() => import("./pages/ImpersonateReceiver"));
const NotFound = lazy(() => import("./pages/NotFound"));
const ManagerLogin = lazy(() => import("./pages/manager/ManagerLogin"));
const ManagerDashboard = lazy(() => import("./pages/manager/ManagerDashboard"));
const PartnerPanel = lazy(() => import("./pages/partner/PartnerPanel"));
const TermosDeUso = lazy(() => import("./pages/TermosDeUso"));
const PoliticaDePrivacidade = lazy(() => import("./pages/PoliticaDePrivacidade"));
const ThankYou = lazy(() => import("./pages/ThankYou"));
const StatusPage = lazy(() => import("./pages/StatusPage"));
const Certificado = lazy(() => import("./pages/Certificado"));
const MemberAuth = lazy(() => import("./pages/membros/MemberAuth"));
const MemberLayout = lazy(() => import("./pages/membros/MemberLayout"));
const MemberHome = lazy(() => import("./pages/membros/MemberHome"));
const MemberCourse = lazy(() => import("./pages/membros/MemberCourse"));
const CourseAnalytics = lazy(() => import("./pages/membros/CourseAnalytics"));

function LegacyMemberCourseRedirect() {
  const { courseId } = useParams();
  return <Navigate to={`/membros-area/curso/${encodeURIComponent(courseId ?? "")}`} replace />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 2 * 60 * 1000,
      gcTime: 24 * 60 * 60 * 1000, // keep cached data 24h so it persists across tab switches
    },
    mutations: {
      retry: 0,
    },
  },
});

/**
 * O que fica guardado no navegador entre recargas.
 *
 * Antes o cache inteiro ia para o `localStorage` por 24 horas, sem filtro: e-mails e CPFs de sellers, chaves Pix,
 * fichas de verificação e tudo mais que o admin abrisse ficava em texto puro no aparelho, inclusive depois de a
 * sessão cair por inatividade. Agora:
 * - guarda no `sessionStorage` (morre com a aba);
 * - nada que foi consultado dentro do admin, do painel da equipe ou do painel do sócio é guardado;
 * - qualquer saída da conta (botão, inatividade, outra aba, sessão vencida) apaga o cache e o que estava guardado.
 */
const PRIVILEGED_PATHS = ["/admin-matheus", "/gerentes", "/socio"];
const isPrivilegedPath = () => typeof window !== "undefined" && PRIVILEGED_PATHS.some((p) => window.location.pathname.startsWith(p));
const privilegedQueries = new Set<string>();
queryClient.getQueryCache().subscribe((event) => {
  if (event.type === "added" && isPrivilegedPath()) privilegedQueries.add(event.query.queryHash);
  if (event.type === "removed") privilegedQueries.delete(event.query.queryHash);
});

const persister = typeof window !== "undefined"
  ? createSyncStoragePersister({
      storage: window.sessionStorage,
      key: "vp-query-cache",
      throttleTime: 1000,
    })
  : undefined;

if (typeof window !== "undefined") {
  // Sobra da versão antiga, que guardava tudo no localStorage.
  try { window.localStorage.removeItem("venxpay-query-cache"); } catch { /* armazenamento bloqueado: nada a limpar */ }
  supabase.auth.onAuthStateChange((event) => {
    if (event !== "SIGNED_OUT") return;
    queryClient.clear();
    privilegedQueries.clear();
    void persister?.removeClient();
  });
}

/** Faixa de impersonação e aviso de cookies. A prévia do construtor de checkout (um iframe dentro do painel) não mostra nenhum dos dois. */
function GlobalChrome() {
  const { pathname } = useLocation();
  if (pathname === "/checkout-preview") return null;
  return (
    <>
      <ImpersonationBanner />
      <CookieConsent />
    </>
  );
}

const RouteFallback = () => (
  <div className="vp-late flex min-h-[60vh] w-full items-center justify-center bg-background">
    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />
  </div>
);

const App = () => (
  <ErrorBoundary>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: persister!,
        maxAge: 24 * 60 * 60 * 1000,
        buster: "v2",
        dehydrateOptions: {
          shouldDehydrateQuery: (query) => defaultShouldDehydrateQuery(query) && !isPrivilegedPath() && !privilegedQueries.has(query.queryHash),
        },
      }}
    >
      <BrowserRouter>
        <ThemeProvider>
          <TooltipProvider>
            <Sonner />
            <GlobalChrome />
            <ScrollToTop />

            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/auth" element={<Auth />} />
                <Route path="/auth/callback" element={<AuthCallback />} />
                <Route path="/impersonate-receiver" element={<ImpersonateReceiver />} />
                <Route path="/pay/:slug" element={<PublicCheckout />} />
                <Route path="/checkout/:slug" element={<PublicCheckout />} />
                <Route path="/checkout-preview" element={<CheckoutPreview />} />
                <Route path="/pl/:slug" element={<PublicPaymentLink />} />
                <Route path="/obrigado" element={<ThankYou />} />
                <Route path="/termos-de-uso" element={<TermosDeUso />} />
                <Route path="/politica-de-privacidade" element={<PoliticaDePrivacidade />} />
                <Route path="/status" element={<StatusPage />} />
               <Route path="/documentacao" element={<DocumentacaoPublica />} />
               <Route path="/docs" element={<Navigate to="/documentacao" replace />} />
                <Route path="/certificado/:code" element={<Certificado />} />
                <Route path="/financeiro/identidade" element={<Navigate to="/perfil?tab=identidade" replace />} />
                <Route path="/" element={<Index />} />

                <Route path="/membros-area/login" element={<MemberAuth />} />
                <Route path="/membros-area" element={<MemberLayout />}>
                  <Route index element={<MemberHome />} />
                  <Route path="curso/:courseId" element={<MemberCourse />} />
                </Route>
                {/* Endereços antigos da área do aluno (links já enviados por e-mail ou salvos). */}
                <Route path="/membros" element={<Navigate to="/membros-area" replace />} />
                <Route path="/membros/curso/:courseId" element={<LegacyMemberCourseRedirect />} />

                <Route path="/admin-matheus" element={<AdminLogin />} />
                <Route path="/admin-matheus/dashboard" element={<RequireAdmin><AdminDashboard /></RequireAdmin>} />
                <Route path="/admin-matheus/configuracoes" element={<Navigate to="/admin-matheus/dashboard?tab=settings" replace />} />

                <Route path="/gerentes" element={<ManagerLogin />} />
                <Route path="/gerentes/dashboard" element={<RequireManager><ManagerDashboard /></RequireManager>} />
                <Route path="/socio" element={<PartnerPanel />} />

                <Route path="/vendas/conteudo/:courseId/analytics" element={<RequireAuth><CourseAnalytics /></RequireAuth>} />
                <Route path="/vendas/conteudo/:courseId/builder" element={<RequireAuth><CourseBuilder /></RequireAuth>} />
                <Route path="/vendas/produtos/:productId/checkout-builder" element={<RequireAuth><CheckoutBuilder /></RequireAuth>} />

                <Route
                  element={
                    <RequireAuth>
                      <DashboardLayout />
                    </RequireAuth>
                  }
                >
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/perfil" element={<PerfilHub />} />
                  {/* /financeiro/identidade já redirecionado na rota pública acima */}
                  <Route path="/premiacoes" element={<PremiacoesHub />} />
                  <Route path="/corrida" element={<Navigate to="/premiacoes?tab=corrida" replace />} />
                  <Route path="/gamificacao" element={<Navigate to="/premiacoes" replace />} />
                  <Route path="/suporte" element={<Suporte />} />
                  <Route path="/financeiro/extrato" element={<Navigate to="/vendas" replace />} />
                  <Route path="/financeiro/saques" element={<SaquesHub />} />
                  <Route path="/financeiro/config" element={<ConfigFinanceiro />} />
                  <Route path="/vendas" element={<Vendas />} />
                  <Route path="/vendas/produtos" element={<Produtos />} />
                  {/* Criar e editar produto abrem como popup por cima da lista de produtos. */}
                  <Route path="/vendas/produtos/:productId/editar" element={<><Produtos /><ProductEditor /></>} />
                  <Route path="/vendas/checkout" element={<Checkout />} />

                  <Route path="/vendas/conteudo" element={<Conteudo />} />
                  <Route path="/integracoes" element={<IntegracoesHub />} />
                  <Route path="/integracoes/apps" element={<Navigate to="/integracoes?tab=apps" replace />} />
                  <Route path="/integracoes/webhooks" element={<Navigate to="/integracoes?tab=webhooks" replace />} />
                  <Route path="/integracoes/documentacao" element={<Navigate to="/integracoes?tab=api" replace />} />
                  <Route path="/integracoes/credenciais" element={<Navigate to="/integracoes?tab=keys" replace />} />
                  <Route path="/vendas/webhooks" element={<Navigate to="/integracoes?tab=webhooks" replace />} />
                  <Route path="/vendas/documentacao" element={<Navigate to="/integracoes?tab=api" replace />} />
                  <Route path="/vendas/afiliados" element={<Afiliados />} />
                  <Route path="/vendas/cupons" element={<Cupons />} />
                  <Route path="/vendas/coproducoes" element={<Coproducoes />} />
                  {/* Telas desligadas (`SELLER_OFF_ROUTES` em navConfig.ts): quem chegar por link cai na tela ao lado. */}
                  <Route path="/vendas/assinaturas" element={<Navigate to="/vendas" replace />} />
                  <Route path="/financeiro/antecipacao" element={<Navigate to="/financeiro/saques" replace />} />
                  <Route path="/financeiro/notas" element={<Navigate to="/financeiro/saques" replace />} />
                  <Route path="/vendas/dashboard-afiliado" element={<Navigate to="/vendas/afiliados?tab=mine" replace />} />
                  <Route path="/vendas/ab-testing" element={<Navigate to="/vendas/checkout" replace />} />

                  <Route path="/vendas/auto-cupons" element={<Navigate to="/vendas/cupons" replace />} />
                  <Route path="/vendas/calculadora-lucro" element={<Navigate to="/financeiro/taxas" replace />} />
                  <Route path="/vendas/central-ajuda" element={<Navigate to="/suporte" replace />} />
                  <Route path="/vendas/checkout-whatsapp" element={<Navigate to="/vendas/checkout" replace />} />
                  <Route path="/vendas/funil" element={<Navigate to="/vendas" replace />} />
                  <Route path="/vendas/link-pagamento" element={<LinkPagamento />} />
                  <Route path="/vendas/disputas" element={<Disputas />} />
                  <Route path="/vendas/prova-social" element={<Navigate to="/vendas/checkout" replace />} />
                  <Route path="/vendas/recuperacao-whatsapp" element={<Navigate to="/integracoes?tab=apps" replace />} />
                  <Route path="/vendas/churn" element={<Navigate to="/vendas" replace />} />
                  <Route path="/vendas/smart-checkout" element={<Navigate to="/vendas/checkout" replace />} />
                  <Route path="/vendas/upsell" element={<Navigate to="/vendas/produtos" replace />} />

                  <Route path="/financeiro/gastos" element={<ControleGastos />} />
                  <Route path="/financeiro/taxas" element={<Taxas />} />

                  <Route path="/marketplace" element={<Navigate to="/vendas/afiliados?tab=explore" replace />} />
                </Route>
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </TooltipProvider>
        </ThemeProvider>
      </BrowserRouter>
    </PersistQueryClientProvider>
  </ErrorBoundary>
);

export default App;
