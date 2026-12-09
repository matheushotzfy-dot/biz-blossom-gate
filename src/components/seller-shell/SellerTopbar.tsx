import { Link } from "react-router-dom";
import { Bell, ChevronDown, Eye, EyeOff, Moon, Search, ShieldCheck, Sun, Wallet } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Money } from "@/components/home/Money";
import { useSignOut } from "@/hooks/useSignOut";
import type { KycKey } from "@/components/account/accountMeta";
import { AccountMenuContent, accountMenuPanel } from "./AccountMenu";
import { firstNameOf, initialOf } from "./accountMenu";
import { useTheme } from "@/hooks/useTheme";
import { cn } from "@/lib/utils";

export interface SellerTopbarProps {
  unread: number;
  onOpenNotifications: () => void;
  onOpenSearch: () => void;
  avatarUrl?: string | null;
  name?: string | null;
  email?: string | null;
  /** Situação da verificação, para o texto do menu. */
  kyc?: KycKey;
  kycApproved: boolean;
  /** Texto curto da situação da conta ("Em análise", "Reprovada"…). */
  kycLabel?: string;
  kycTone?: "ok" | "warn" | "alert";
  /** Saldo disponível do razão (mesma fonte do Início). */
  balance: number;
  hidden: boolean;
  onToggleHidden: () => void;
}

/**
 * Barra superior do conteúdo: a lupa da busca (Ctrl K), saldo à mão, aparência, avisos e conta. Só no computador.
 * Não tem fundo próprio: o conteúdo rola numa área abaixo dela, então ela só precisa mostrar o mesmo fundo da tela.
 * Com fundo próprio virava uma faixa mais escura que o resto no tema escuro (o palco tem um degradê por trás).
 */
export function SellerTopbar(p: SellerTopbarProps) {
  const { theme, toggleTheme } = useTheme();
  const first = firstNameOf(p.name);
  const signOut = useSignOut();
  const tone = p.kycApproved ? "ok" : p.kycTone ?? "warn";
  const label = p.kycApproved ? "Conta verificada" : p.kycLabel ?? "Verificação pendente";

  return (
    <header className="relative z-30 hidden h-[60px] shrink-0 items-end gap-3 px-8 xl:flex">
      <div className="ml-auto flex items-center gap-2">
        <button onClick={p.onOpenSearch} className="vp-orb !h-10 !w-10" aria-label="Buscar" aria-keyshortcuts="Control+K Meta+K" title="Buscar (Ctrl K)">
          <Search className="h-[17px] w-[17px]" />
        </button>
        {/* Saldo sempre à vista; o olho oculta valores em todas as telas. */}
        <div className="flex h-10 items-center rounded-full bg-accent pl-1 pr-1 text-accent-foreground">
          <Link to="/financeiro/saques" title="Saldo disponível" className="flex items-center gap-2 rounded-full py-1 pl-0.5 pr-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label="Saldo disponível. Ver saldo e saques">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-primary text-primary-foreground"><Wallet className="h-[15px] w-[15px]" strokeWidth={2.3} /></span>
            <Money value={p.balance} hidden={p.hidden} className="block text-[14.5px] font-extrabold leading-none tracking-[-0.025em]" centsClassName="opacity-70" />
          </Link>
          <button onClick={p.onToggleHidden} aria-pressed={p.hidden} aria-label={p.hidden ? "Mostrar valores" : "Ocultar valores"} className="grid h-7 w-7 place-items-center rounded-full transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            {p.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        <button onClick={toggleTheme} className="vp-orb !h-10 !w-10" aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"}>
          {theme === "dark" ? <Sun className="h-[17px] w-[17px]" /> : <Moon className="h-[17px] w-[17px]" />}
        </button>
        <button onClick={p.onOpenNotifications} className="vp-orb !h-10 !w-10" aria-label={p.unread > 0 ? `Notificações, ${p.unread} novas` : "Notificações"}>
          <Bell className="h-[17px] w-[17px]" />
          {p.unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10px] font-bold leading-none text-primary-foreground ring-2 ring-background">
              {p.unread > 9 ? "9+" : p.unread}
            </span>
          )}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger className="ml-0.5 flex items-center gap-2.5 rounded-full py-0.5 pl-0.5 pr-2.5 transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <span className="relative">
              <Avatar className="h-9 w-9">
                <AvatarImage src={p.avatarUrl || undefined} className="object-cover" />
                <AvatarFallback className="bg-accent text-[14px] font-bold text-accent-foreground">{initialOf(p.name)}</AvatarFallback>
              </Avatar>
              <span className={cn("absolute -bottom-0.5 -right-0.5 grid h-[17px] w-[17px] place-items-center rounded-full text-white ring-2 ring-background", tone === "ok" ? "bg-primary" : tone === "alert" ? "bg-destructive" : "bg-warning")}>
                <ShieldCheck className="h-[10px] w-[10px]" strokeWidth={3} />
              </span>
            </span>
            <span className="hidden min-w-0 text-left leading-tight lg:block">
              <span className="block max-w-[140px] truncate text-[13.5px] font-bold text-foreground">{first}</span>
              <span className={cn("block whitespace-nowrap text-[11.5px] font-medium", tone === "ok" ? "vp-green-ink" : tone === "alert" ? "text-destructive" : "text-warning")}>
                {label}
              </span>
            </span>
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={10} collisionPadding={12} className={accountMenuPanel}>
            <AccountMenuContent name={p.name} email={p.email} avatarUrl={p.avatarUrl} kyc={p.kyc ?? (p.kycApproved ? "approved" : "pending")} onSignOut={() => void signOut()} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
