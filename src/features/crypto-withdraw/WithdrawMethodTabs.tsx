import { Link } from "react-router-dom";
import { Bitcoin, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

export type WithdrawMethod = "pix" | "cripto";

const TABS = [
  { id: "pix" as const, label: "Pix", to: "/financeiro/saques", icon: Zap },
  { id: "cripto" as const, label: "Cripto (USDT)", to: "/financeiro/saques?tab=cripto", icon: Bitcoin },
];

/** Troca entre o saque por Pix e o saque em cripto. São links (cada um tem o seu endereço), não abas do Radix. */
export function WithdrawMethodTabs({ active }: { active: WithdrawMethod }) {
  return (
    <nav aria-label="Forma de saque" className="flex flex-wrap gap-2">
      {TABS.map((t) => (
        <Link key={t.id} to={t.to} aria-current={active === t.id ? "page" : undefined}
          className={cn("inline-flex h-11 items-center gap-2 rounded-full px-5 text-[14.5px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            active === t.id ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground")}>
          <t.icon className="h-[17px] w-[17px]" strokeWidth={2.2} aria-hidden />{t.label}
        </Link>
      ))}
    </nav>
  );
}
