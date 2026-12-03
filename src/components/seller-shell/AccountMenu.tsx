import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Building2, ChevronRight, Clock3, LifeBuoy, Lock, LogOut, Percent, ShieldCheck, UserRound, type LucideIcon } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { topbarKyc, type KycKey } from "@/components/account/accountMeta";
import { accountMenuLinks, firstNameOf, initialOf, type MenuIcon } from "./accountMenu";

const ICONS: Record<MenuIcon, LucideIcon> = { user: UserRound, shield: ShieldCheck, lock: Lock, percent: Percent, bank: Building2, help: LifeBuoy };
const STATE_ICON = { ok: ShieldCheck, warn: Clock3, alert: AlertTriangle } as const;

export interface AccountMenuProps {
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  kyc: KycKey;
  onSignOut: () => void;
  /** Itens extras antes de "Sair" (no celular: o tema). */
  extra?: ReactNode;
}

/** Classe do painel do menu da conta (largura e a aparência comum dos menus do painel). */
export const accountMenuPanel = "vp-menu w-[332px] max-w-[calc(100vw-24px)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto";

/**
 * Conteúdo do menu que abre no avatar. Em cima, um cartão no verde da marca com quem está logado e a situação da
 * conta (leva a Minha conta); depois os atalhos em grupos (a conta, o dinheiro, a ajuda) e, por último, sair.
 */
export function AccountMenuContent({ name, email, avatarUrl, kyc, onSignOut, extra }: AccountMenuProps) {
  const look = topbarKyc(kyc);
  const links = accountMenuLinks(kyc);
  const StateIcon = STATE_ICON[look.tone];

  return (
    <>
      <DropdownMenuItem asChild className="vp-menu-card rounded-[16px] focus:bg-transparent">
        <Link to="/perfil" aria-label="Abrir minha conta">
          <span className="flex min-w-0 items-center gap-3">
            <Avatar className="h-12 w-12 shrink-0 ring-2 ring-white/70">
              <AvatarImage src={avatarUrl || undefined} className="object-cover" />
              <AvatarFallback className="bg-white text-[17px] font-extrabold text-[hsl(157_100%_21%)]">{initialOf(name)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-extrabold tracking-[-0.02em]">{name?.trim() || firstNameOf(name)}</span>
              {email && <span className="mt-0.5 block truncate text-[12.5px] text-white/80">{email}</span>}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-white/70" aria-hidden />
          </span>
          <span className="mt-3.5 block"><span className="vp-menu-state" data-tone={look.tone}><StateIcon aria-hidden />{look.label}</span></span>
        </Link>
      </DropdownMenuItem>

      <div className="mt-1.5">
        {links.map((l, i) => {
          const Icon = ICONS[l.icon];
          return (
            <Fragment key={l.key}>
              {i > 0 && links[i - 1].group !== l.group && <div role="separator" className="vp-menu-sep" />}
              <DropdownMenuItem asChild className="vp-menu-item rounded-[14px]">
                <Link to={l.to}>
                  <span className="vp-menu-chip"><Icon aria-hidden /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{l.title}</span>
                    <span className="vp-menu-hint truncate">{l.hint}</span>
                  </span>
                </Link>
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </div>

      <div role="separator" className="vp-menu-sep" />
      {extra}
      <DropdownMenuItem onSelect={onSignOut} data-tone="danger" className="vp-menu-item rounded-[14px]">
        <span className="vp-menu-chip"><LogOut aria-hidden /></span>
        Sair da conta
      </DropdownMenuItem>
    </>
  );
}
