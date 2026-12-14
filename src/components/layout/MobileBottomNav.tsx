import { useSupportUnread } from "@/hooks/useSupportUnread";
import { useEffect, useState } from "react";
import {
  LayoutDashboard, ShoppingCart, Package, Wallet, MoreHorizontal,
  Trophy, Ticket, Building2, User, LogOut, X, Blocks,
  MessageSquare, ChevronRight, QrCode,
  type LucideIcon,
} from "lucide-react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { prefetchRoute } from "@/lib/routePrefetch";

import { useSignOut } from "@/hooks/useSignOut";
import { mobileTabActive as tabActive } from "@/components/seller-shell/navConfig";

const tabs = [
  { label: "Início", icon: LayoutDashboard, path: "/dashboard" },
  { label: "Vendas", icon: ShoppingCart, path: "/vendas" },
  { label: "Cobrar", icon: QrCode, path: "/vendas/link-pagamento" },
  { label: "Financeiro", icon: Wallet, path: "/financeiro/saques" },
  { label: "Mais", icon: MoreHorizontal, path: "__more__" },
];

const moreGroups: Array<{
  label: string;
  items: Array<{ title: string; subtitle?: string; url: string; icon: LucideIcon }>;
}> = [
  {
    label: "Conta",
    items: [
      { title: "Minha conta", subtitle: "Dados, verificação e segurança", url: "/perfil", icon: User },
      { title: "Premiações", subtitle: "Suas conquistas e troféus", url: "/premiacoes", icon: Trophy },
    ],
  },
  {
    label: "Operação",
    items: [
      { title: "Produtos", subtitle: "Catálogo e checkouts", url: "/vendas/produtos", icon: Package },
      { title: "Marketing", subtitle: "Cupons, afiliados e coproduções", url: "/vendas/cupons", icon: Ticket },
      { title: "Taxas", subtitle: "Seu plano de tarifas", url: "/financeiro/taxas", icon: Building2 },
      { title: "Integrações", subtitle: "Apps, Webhooks e API", url: "/integracoes", icon: Blocks },
    ],
  },
  {
    label: "Suporte",
    items: [
      { title: "Suporte", subtitle: "Chamados e central de ajuda", url: "/suporte", icon: MessageSquare },
    ],
  },
];

export function MobileBottomNav() {
  const location = useLocation();
  const moreSectionActive = !tabs.some((t) => t.path !== "__more__" && tabActive(location.pathname, t.path));
  const navigate = useNavigate();
  const [moreOpen, setMoreOpen] = useState(false);
  const supportUnread = useSupportUnread();

  // Lock body scroll when sheet is open
  useEffect(() => {
    if (moreOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = prev; };
    }
  }, [moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMoreOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  const signOut = useSignOut();
  const handleLogout = async () => {
    setMoreOpen(false);
    await signOut();
  };

  return (
    <>
      {/* Folha "Mais": lista simples, um só desenho de ícone, sem títulos em maiúsculas. */}
      {moreOpen && (
        <div className="fixed inset-0 z-[60] xl:hidden">
          <div className="absolute inset-0 bg-foreground/45 animate-in fade-in duration-200" onClick={() => setMoreOpen(false)} />
          <div
            role="dialog" aria-modal="true" aria-label="Mais opções do painel"
            className="absolute bottom-0 left-0 right-0 max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-[26px] bg-card pb-[max(env(safe-area-inset-bottom,0px),16px)] animate-slide-up"
          >
            <div className="sticky top-0 z-10 rounded-t-[26px] bg-card px-5 pb-2 pt-2.5">
              <div aria-hidden className="mx-auto h-1 w-[38px] rounded-full bg-foreground/15" />
              <div className="mt-3 flex items-center justify-between">
                <h2 className="text-[20px] font-extrabold leading-tight tracking-[-0.03em] text-foreground">Mais</h2>
                <button type="button" onClick={() => setMoreOpen(false)} aria-label="Fechar" autoFocus
                  className="grid h-10 w-10 place-items-center rounded-full bg-muted text-muted-foreground transition-transform active:scale-95">
                  <X className="h-[18px] w-[18px]" />
                </button>
              </div>
            </div>

            <div className="px-3 pb-2">
              {moreGroups.map((group) => (
                <section key={group.label} aria-label={group.label} className="mt-3 first:mt-0">
                  <p className="px-3 pb-1 text-[13px] font-medium text-muted-foreground">{group.label}</p>
                  <ul>
                    {group.items.map((item) => {
                      const isActive = location.pathname === item.url || location.pathname.startsWith(item.url + "/");
                      return (
                        <li key={item.url}>
                          <NavLink
                            to={item.url}
                            onTouchStart={() => prefetchRoute(item.url)}
                            onClick={() => setMoreOpen(false)}
                            aria-current={isActive ? "page" : undefined}
                            className={cn("flex min-h-[60px] items-center gap-3.5 rounded-[16px] px-3 py-2.5 transition-colors active:bg-muted", isActive && "bg-primary/[0.08]")}
                          >
                            <span aria-hidden className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", isActive ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary")}>
                              <item.icon className="h-5 w-5" strokeWidth={2} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15.5px] font-semibold tracking-[-0.01em] text-foreground">{item.title}</span>
                              {item.subtitle && <span className="block truncate text-[13px] text-muted-foreground">{item.subtitle}</span>}
                            </span>
                            {item.url === "/suporte" && supportUnread > 0 && (
                              <span aria-label={`${supportUnread} ${supportUnread === 1 ? "resposta nova" : "respostas novas"}`} className="grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-[12px] font-bold tabular-nums text-primary-foreground">{supportUnread}</span>
                            )}
                            <ChevronRight aria-hidden className="h-[18px] w-[18px] shrink-0 text-muted-foreground/50" />
                          </NavLink>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}

              <div className="mx-3 mt-3 pt-2" style={{ borderTop: "1px solid hsl(var(--border))" }}>
                <button type="button" onClick={handleLogout}
                  className="-mx-3 flex min-h-[56px] w-[calc(100%+1.5rem)] items-center gap-3.5 rounded-[16px] px-3 text-left text-[15.5px] font-semibold text-destructive transition-colors active:bg-destructive/10">
                  <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-destructive/10"><LogOut className="h-5 w-5" /></span>
                  Sair da conta
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══ Bottom Tab Bar ═══ */}
      <nav aria-label="Navegação principal" className="fixed bottom-0 left-0 right-0 z-50 xl:hidden">
        <div className="border-t border-border bg-card shadow-[0_-14px_32px_-20px_hsl(222_47%_11%/.22)]">
          <div className="flex items-stretch justify-around px-1.5 pt-2 pb-[max(env(safe-area-inset-bottom,0px),8px)]">
            {tabs.map((tab) => {
              const isMore = tab.path === "__more__";
              const isActive = isMore ? moreOpen || (!moreOpen && moreSectionActive) : !moreOpen && tabActive(location.pathname, tab.path);
              if (tab.path === "/vendas/link-pagamento") {
                return (
                  <button
                    key={tab.path}
                    onClick={() => { setMoreOpen(false); navigate(tab.path); }}
                    className="relative flex min-w-[60px] flex-1 flex-col items-center gap-1 active:scale-[0.94] transition-transform"
                    aria-label="Cobrar com Pix ou cartão"
                  >
                    <span className="-mt-6 grid h-[52px] w-[52px] place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_12px_22px_-8px_hsl(var(--primary)/.65)] ring-4 ring-card">
                      <tab.icon className="h-[22px] w-[22px]" strokeWidth={2.3} />
                    </span>
                    <span className="text-[11.5px] font-bold leading-none text-primary">{tab.label}</span>
                  </button>
                );
              }
              return (
                <button
                  key={tab.path}
                  onClick={() => {
                    if (isMore) { setMoreOpen(!moreOpen); }
                    else { setMoreOpen(false); navigate(tab.path); }
                  }}
                  aria-current={!isMore && isActive ? "page" : undefined}
                  aria-expanded={isMore ? moreOpen : undefined}
                  className={cn(
                    "relative flex min-w-[60px] flex-1 flex-col items-center gap-1 rounded-[14px] px-1 py-1 transition-transform duration-150 active:scale-[0.94]",
                    isActive ? "text-primary" : "text-muted-foreground/70",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-9 w-full max-w-[54px] items-center justify-center rounded-[13px] transition-colors duration-200",
                      isActive && "bg-primary/[0.12]",
                    )}
                  >
                    <tab.icon className={cn("h-[19px] w-[19px]", isActive && "stroke-[2.5]")} />
                    {isMore && supportUnread > 0 && <span aria-hidden className="absolute right-[calc(50%-20px)] top-1.5 h-2 w-2 rounded-full bg-primary ring-2 ring-card" />}
                  </span>
                  <span
                    className={cn(
                      "text-[11.5px] leading-none tracking-tight",
                      isActive ? "font-bold" : "font-medium",
                    )}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

    </>
  );
}
