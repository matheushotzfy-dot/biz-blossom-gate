import { useHtmlClass } from "@/lib/htmlSkin";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { AlertCircle, BarChart3, Eye, EyeOff, Loader2, Lock, Moon, Send, Sun, type LucideIcon } from "lucide-react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { signInSeller } from "@/features/auth/authApi";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { useSellerSkin } from "@/hooks/useSellerSkin";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { VenxpayLogo } from "@/components/VenxpayLogo";
import { FinancialMetricsPanel } from "@/features/admin-finance/FinancialMetricsPanel";
import { StaffRequestForm } from "@/features/staff/StaffRequestForm";
import { validateLoginFields, type LoginFieldErrors } from "@/lib/adminLoginErrors";
import { AdminButton, AdminPage, AdminShell, AdminShellContext, ShellGate, type AdminShellInfo } from "@/features/admin-ui";

type Tab = "metrics" | "requests";

/** Área do sócio: métricas da plataforma (só leitura) e pedidos ao dono. Sem acesso a contas de sellers. */
export default function PartnerPanel() {
  useSellerSkin();
  const { user, loading } = useAuth();
  const qc = useQueryClient();
  const { theme, toggleTheme } = useTheme();
  const dark = theme === "dark";
  const [role, setRole] = useState<"checking" | "ok" | "denied" | "failed">("checking");

  useEffect(() => {
    if (!user) { setRole("checking"); return; }
    let off = false;
    void supabase.rpc("current_user_has_role", { _role: "partner" }).then(({ data, error }) => {
      if (off) return;
      setRole(error ? "failed" : data === true ? "ok" : "denied");
    });
    return () => { off = true; };
  }, [user]);

  useHtmlClass("vp-admin");

  const signOut = async () => { await supabase.auth.signOut(); qc.clear(); };

  const themeButton = (
    <button type="button" onClick={toggleTheme} aria-label={dark ? "Usar tema claro" : "Usar tema escuro"} title={dark ? "Tema claro" : "Tema escuro"}
      className="inline-flex h-9 w-9 items-center justify-center border af-border af-surface af-text-2 transition-opacity hover:opacity-80">
      {dark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
    </button>
  );
  const head = (
    <Helmet>
      <title>Sócio, Vemprapay</title>
      <meta name="robots" content="noindex,nofollow" />
    </Helmet>
  );

  if (loading || (user && role === "checking")) {
    return <>{head}<ShellGate busy text="Carregando" /></>;
  }

  if (!user) return <PartnerLogin head={head} themeButton={themeButton} />;

  if (role === "denied" || role === "failed") {
    return (
      <>
        {head}
        <ShellGate title={role === "failed" ? "Não deu para confirmar seu acesso" : "Esta conta não é de sócio"}
          text={role === "failed" ? "Costuma ser a conexão. Tente de novo." : "Entre com a conta de sócio ou fale com o dono."}
          actions={<AdminButton onClick={() => void signOut()}>Sair</AdminButton>} />
      </>
    );
  }

  return <PartnerHome head={head} email={user.email ?? null} dark={dark} onToggleTheme={toggleTheme} onSignOut={() => void signOut()} />;
}

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "metrics", label: "Métricas", icon: BarChart3 },
  { id: "requests", label: "Pedidos ao dono", icon: Send },
];

/**
 * Casca do sócio: a mesma do admin e da equipe (`AdminShell`), com duas telas. Cada uma é uma `AdminPage`; o período
 * das métricas fica na barra de filtros da própria tela (a casca não tem período global aqui).
 */
function PartnerHome({ head, email, dark, onToggleTheme, onSignOut }: { head: React.ReactNode; email: string | null; dark: boolean; onToggleTheme: () => void; onSignOut: () => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("metrics");
  const scrollRef = useRef<HTMLDivElement>(null);
  const busy = useIsFetching() > 0;
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  const go = useCallback((id: string) => { setTab(id === "requests" ? "requests" : "metrics"); if (scrollRef.current) scrollRef.current.scrollTop = 0; }, []);
  const shellInfo = useMemo<AdminShellInfo>(() => ({
    crumb: { section: "Sócio", label: current.label },
    refresh: { run: () => { void qc.refetchQueries({ type: "active" }); }, busy, lastSync: null, failed: false },
    navigate: go,
  }), [current.label, busy, qc, go]);
  return (
    <AdminShellContext.Provider value={shellInfo}>
      {head}
      <AdminShell
        tag="sócio"
        sections={[{ id: "socio", label: "Sócio", icon: BarChart3, items: TABS }]}
        activeId={tab}
        onNavigate={go}
        search={(q) => TABS.filter((t) => t.label.toLowerCase().includes(q.trim().toLowerCase())).map((t) => ({ ...t, section: "Sócio" }))}
        tabbar={TABS.map((t) => ({ ...t, label: t.id === "requests" ? "Pedidos" : t.label }))}
        queues={[]}
        queuesKnown
        account={{ name: "Sócio", email }}
        theme={dark ? "dark" : "light"}
        onToggleTheme={onToggleTheme}
        onLogout={onSignOut}
        scrollRef={scrollRef}
      >
        <div key={tab}>
          {tab === "metrics" ? (
            <AdminPage title="Métricas financeiras" description="Quanto entrou, quanto ficou com a plataforma e quanto saiu no período. Só leitura.">
              <FinancialMetricsPanel allowSellerFilter={false} />
            </AdminPage>
          ) : (
            <AdminPage title="Pedidos ao dono" description="Peça ao dono o que precisa de decisão dele. Você acompanha a resposta aqui.">
              <StaffRequestForm />
            </AdminPage>
          )}
        </div>
      </AdminShell>
    </AdminShellContext.Provider>
  );
}

function PartnerLogin({ head, themeButton }: { head: React.ReactNode; themeButton: React.ReactNode }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<LoginFieldErrors>({});
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = email.trim().toLowerCase();
    const invalid = validateLoginFields(clean, password);
    setErrors(invalid); setProblem(null);
    if (invalid.email || invalid.password) return;
    setBusy(true);
    // Mesma porta do login do vendedor: limite de tentativas por e-mail e IP, conta bloqueada/congelada barrada e registro do acesso.
    const result = await signInSeller(clean, password);
    setBusy(false);
    if (!result.ok) setProblem(result.message);
  };

  return (
    <div className="admin-frame flex min-h-[100dvh] flex-col">
      {head}
      <header className="flex items-center justify-between px-5 py-4 sm:px-8 sm:py-5">
        <div className="flex items-center gap-3"><VenxpayLogo size={30} withWordmark className="text-[17px]" /><span aria-hidden className="h-5 w-px af-border border-l" /><span className="text-[13.5px] font-semibold af-muted">Sócio</span></div>
        {themeButton}
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pb-16 pt-[clamp(24px,12vh,128px)]">
        <div className="w-full max-w-[420px]">
          <h1 className="text-[28px] font-extrabold leading-[1.15] af-text">Área do sócio</h1>
          <p className="mb-6 mt-2 text-[14px] leading-relaxed af-muted">Métricas da plataforma e pedidos ao dono.</p>
          <div className="rounded-[12px] border af-border af-surface p-6 sm:p-7">
            <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4" aria-busy={busy}>
              {problem && (
                <div role="alert" className="flex items-start gap-2.5 rounded-md px-3 py-2.5 text-[13px]" style={{ background: "var(--as-danger-bg)", color: "var(--as-danger)", border: "1px solid color-mix(in srgb, var(--as-danger) 35%, transparent)" }}>
                  <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden /><span>{problem}</span>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="p-email" className="text-[13px] font-semibold af-text-2">E-mail</Label>
                <input id="p-email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com"
                  aria-invalid={!!errors.email} className="af-input h-11 w-full rounded-md px-3 text-[14px] focus:outline-none" />
                {errors.email && <p className="text-[12.5px] font-medium" style={{ color: "var(--as-danger)" }}>{errors.email}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-pass" className="text-[13px] font-semibold af-text-2">Senha</Label>
                <div className="relative">
                  <input id="p-pass" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Sua senha"
                    aria-invalid={!!errors.password} className="af-input h-11 w-full rounded-md px-3 pr-11 text-[14px] focus:outline-none" />
                  <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Ocultar senha" : "Mostrar senha"} aria-pressed={show} className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center af-muted">
                    {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
                {errors.password && <p className="text-[12.5px] font-medium" style={{ color: "var(--as-danger)" }}>{errors.password}</p>}
              </div>
              <Button type="submit" disabled={busy} className="af-accent-bg h-11 w-full rounded-md text-[14px] font-semibold shadow-none">
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Lock className="mr-2 h-4 w-4" aria-hidden />}{busy ? "Entrando…" : "Entrar"}
              </Button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
