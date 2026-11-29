import {
  AlertTriangle, ArrowDownToLine, CheckCircle2, CircleDollarSign, Gift, GraduationCap, Info, Megaphone, OctagonAlert, Package,
  QrCode, Repeat, ShieldAlert, ShieldCheck, ShieldX, TicketPercent, UserRound, Users, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { NoticeIcon, NoticeTone } from "./noticeModel";

const ICONS: Record<NoticeIcon | "pix", LucideIcon> = {
  sale: CircleDollarSign, pix: QrCode, withdrawal: ArrowDownToLine, "dispute-open": ShieldAlert, "dispute-won": ShieldCheck, "dispute-lost": ShieldX,
  megaphone: Megaphone, warning: AlertTriangle, alert: OctagonAlert, success: CheckCircle2, product: Package, course: GraduationCap,
  coupon: TicketPercent, affiliate: Users, subscription: Repeat, referral: Gift, account: UserRound, info: Info,
};

/** Cores por tom. Contorno vai em `border` (a regra "superfícies planas" do index.css apaga box-shadow e ring fora de diálogos). */
export const TONE: Record<NoticeTone, { chip: string; soft: string; line: string; text: string }> = {
  brand: { chip: "bg-primary/15 text-primary", soft: "bg-primary/[0.06]", line: "border-primary/30", text: "text-primary" },
  success: { chip: "bg-success/15 text-success", soft: "bg-success/[0.07]", line: "border-success/30", text: "text-success" },
  warning: { chip: "bg-warning/20 text-warning", soft: "bg-warning/[0.08]", line: "border-warning/40", text: "text-warning" },
  danger: { chip: "bg-destructive/15 text-destructive", soft: "bg-destructive/[0.06]", line: "border-destructive/35", text: "text-destructive" },
  info: { chip: "bg-info/15 text-info", soft: "bg-info/[0.06]", line: "border-info/30", text: "text-info" },
  neutral: { chip: "bg-muted text-foreground/70", soft: "bg-muted/40", line: "border-border", text: "text-foreground/70" },
};

export function NoticeGlyph({ icon, tone, size = "md", className }: { icon: NoticeIcon | "pix"; tone: NoticeTone; size?: "sm" | "md" | "lg"; className?: string }) {
  const Icon = ICONS[icon] ?? Info;
  const box = size === "lg" ? "h-11 w-11" : size === "sm" ? "h-8 w-8" : "h-10 w-10";
  const glyph = size === "lg" ? "h-[22px] w-[22px]" : size === "sm" ? "h-4 w-4" : "h-[18px] w-[18px]";
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full", box, TONE[tone].chip, className)}>
      <Icon className={glyph} strokeWidth={2.2} />
    </span>
  );
}
