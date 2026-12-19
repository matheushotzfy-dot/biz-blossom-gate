import { Archive, ArchiveRestore, Check, Copy, ExternalLink, Link2, MoreHorizontal, Pencil, Share2, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Money } from "@/components/home/Money";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { SellerMenuItem, SellerMenuSeparator, sellerMenuContent } from "@/components/seller-ui/menu";
import { StatusPill } from "@/components/seller-ui/tx";
import type { TxTone } from "@/components/seller-ui/txMeta";
import { cn } from "@/lib/utils";
import { publicLinkPath } from "./linkModel";
import type { PaymentLink } from "./types";

interface PaymentLinkListProps {
  links: PaymentLink[];
  loading: boolean;
  /** O vendedor já criou algum link? Define se o vazio é "comece aqui" ou "nada nesse filtro". */
  hasAny: boolean;
  copiedId: string | null;
  /** Link com uma troca em andamento (pausar, ativar, arquivar…): o interruptor e o menu esperam. */
  pendingId?: string | null;
  onCopy: (link: PaymentLink) => void;
  onShare: (link: PaymentLink) => void;
  onRestore: (link: PaymentLink) => void;
  onEdit: (link: PaymentLink) => void;
  onToggle: (link: PaymentLink) => void;
  onRemove: (link: PaymentLink) => void;
  onCreate: () => void;
  onClearFilters: () => void;
}

export function linkStatus(link: PaymentLink, now = Date.now()): { label: string; tone: TxTone } {
  if (link.archived_at) return { label: "Arquivado", tone: "idle" };
  if (link.admin_status === "blocked") return { label: "Bloqueado", tone: "alert" };
  if (link.admin_status === "review") return { label: "Em revisão", tone: "wait" };
  if (link.expires_at && new Date(link.expires_at).getTime() <= now) return { label: "Expirado", tone: "wait" };
  if (link.max_uses && link.current_uses >= link.max_uses) return { label: "Esgotado", tone: "wait" };
  if (!link.is_active) return { label: "Pausado", tone: "idle" };
  return { label: "Ativo", tone: "ok" };
}

/** De cada 100 cliques, quantos pagaram. Sem clique não há conta; nunca passa de 100 (pagamento sem clique contado). */
export function linkConversion(link: Pick<PaymentLink, "clicks" | "current_uses">): number | null {
  if (!link.clicks || link.clicks <= 0) return null;
  return Math.min(100, (link.current_uses / link.clicks) * 100);
}

/** "Expira em 9 dias", "Expira amanhã", "Expira hoje"; nada para link sem validade ou já vencido. */
export function expiryNote(link: Pick<PaymentLink, "expires_at">, now = Date.now()): string | null {
  if (!link.expires_at) return null;
  const left = new Date(link.expires_at).getTime() - now;
  if (!(left > 0)) return null;
  const days = Math.floor(left / 864e5);
  return days === 0 ? "Expira hoje" : days === 1 ? "Expira amanhã" : `Expira em ${days} dias`;
}

const pctText = (v: number) => `${v.toFixed(1).replace(".", ",").replace(",0", "")}%`;
const COLS = "lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1.15fr)_minmax(110px,auto)_auto]";

export function PaymentLinkList({ links, loading, hasAny, copiedId, pendingId = null, onCopy, onShare, onRestore, onEdit, onToggle, onRemove, onCreate, onClearFilters }: PaymentLinkListProps) {
  if (loading && links.length === 0) return <div className="space-y-3 border-t border-border px-5 py-5 sm:px-7">{Array.from({ length: 4 }, (_, i) => <div key={i} className="vp-skel h-24" />)}</div>;

  if (links.length === 0) {
    return (
      <div className="border-t border-border">
        {hasAny ? (
          <EmptyPanel icon={<Link2 className="h-7 w-7" />} title="Nenhum link encontrado" text="Troque o filtro ou o termo da busca para ver outros links." action={<button type="button" className="vp-ghost" onClick={onClearFilters}>Limpar filtros</button>} />
        ) : (
          <EmptyPanel icon={<Link2 className="h-7 w-7" />} title="Cobre sem precisar de loja" text="Crie um link com o valor e o que está cobrando e envie por WhatsApp, e-mail ou redes sociais." action={<button type="button" className="vp-cta" onClick={onCreate}>Criar o primeiro link</button>} />
        )}
      </div>
    );
  }

  return (
    <div aria-busy={loading} className={cn(loading && "opacity-70 transition-opacity")}>
      <div aria-hidden className={cn("hidden border-y border-border bg-muted/50 px-7 py-2.5 text-[12.5px] font-semibold text-muted-foreground lg:grid lg:items-center lg:gap-6", COLS)}>
        <span>Link</span>
        <span>Dos cliques aos pagamentos</span>
        <span className="text-right">Receita</span>
        <span className="w-[226px]" />
      </div>
      <ul className="border-t border-border lg:border-t-0">
        {links.map((link) => {
          const status = linkStatus(link);
          const archived = Boolean(link.archived_at);
          const locked = link.admin_status === "blocked" || archived;
          const conv = linkConversion(link);
          const expiry = status.label === "Ativo" ? expiryNote(link) : null;
          const copied = copiedId === link.id;
          const archive = link.current_uses > 0;
          const waiting = pendingId === link.id;
          return (
            <li key={link.id} className="border-t border-border px-5 py-5 first:border-t-0 sm:px-7">
              <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-y-4 lg:items-center lg:gap-x-6", COLS)}>
                <div className="flex min-w-0 items-center gap-4">
                  {link.cover_url ? (
                    <img src={link.cover_url} alt="" className="h-14 w-14 shrink-0 rounded-[16px] object-cover" />
                  ) : (
                    <span className="grid h-14 w-14 shrink-0 place-items-center rounded-[16px] bg-accent text-accent-foreground"><Link2 className="h-[22px] w-[22px]" /></span>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="min-w-0 truncate text-[15.5px] font-extrabold tracking-[-0.02em] text-foreground">{link.title}</h3>
                      <StatusPill label={status.label} tone={status.tone} className="!h-6 !px-2.5 !text-[12px]" />
                    </div>
                    <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[13px] text-muted-foreground">
                      <Money value={Number(link.amount)} className="text-[14px] font-bold text-foreground" centsClassName="opacity-70" />
                      <span className="min-w-0 truncate">{publicLinkPath(link.slug)}</span>
                    </p>
                    {expiry && <p className="mt-0.5 text-[12.5px] font-medium text-warning">{expiry}</p>}
                  </div>
                </div>

                <div className="min-w-0">
                  <p className="flex items-baseline justify-between gap-3 text-[13.5px] text-foreground">
                    <span className="tabular-nums">
                      <b className="font-extrabold">{link.clicks.toLocaleString("pt-BR")}</b> {link.clicks === 1 ? "clique" : "cliques"}, <b className="font-extrabold">{link.current_uses.toLocaleString("pt-BR")}</b>{link.max_uses ? ` de ${link.max_uses.toLocaleString("pt-BR")}` : ""} {link.current_uses === 1 && !link.max_uses ? "pagamento" : "pagamentos"}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{conv === null ? "Sem clique ainda" : pctText(conv)}</span>
                  </p>
                  <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted">
                    {conv !== null && conv > 0 && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, conv)}%` }} />}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3 lg:block lg:text-right">
                  <p className="text-[13px] text-muted-foreground lg:hidden">Receita</p>
                  <Money value={Number(link.total_revenue)} className={cn("text-[17px] font-extrabold tracking-[-0.03em]", Number(link.total_revenue) > 0 ? "vp-green-ink" : "text-muted-foreground")} centsClassName="opacity-70" />
                </div>

                <div className="flex items-center gap-2 lg:w-[226px] lg:justify-end">
                  <button type="button" disabled={archived} onClick={() => onCopy(link)} className="vp-ghost !h-10 flex-1 !px-4 text-[13.5px] lg:flex-none" aria-label={copied ? `Link de ${link.title} copiado` : `Copiar o link de ${link.title}`}>
                    {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
                    {copied ? "Copiado" : "Copiar link"}
                  </button>
                  <span className="grid h-10 place-items-center px-1"><Switch checked={link.is_active} disabled={locked || waiting} onCheckedChange={() => onToggle(link)} aria-label={link.is_active ? `Pausar ${link.title}` : `Ativar ${link.title}`} /></span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" disabled={waiting} aria-label={`Mais ações de ${link.title}`} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[state=open]:bg-muted data-[state=open]:text-foreground">
                        <MoreHorizontal className="h-[18px] w-[18px]" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" collisionPadding={16} className={sellerMenuContent}>
                      {archived ? (
                        // arquivado não abre mais para ninguém: a única coisa a fazer é trazer de volta
                        <SellerMenuItem icon={ArchiveRestore} label="Restaurar" hint="Volta pausado para a lista" onSelect={() => onRestore(link)} />
                      ) : (
                        <>
                          <SellerMenuItem icon={Share2} label="Compartilhar" hint="Endereço, QR Code e WhatsApp" onSelect={() => onShare(link)} />
                          <SellerMenuItem icon={ExternalLink} label="Abrir a página" onSelect={() => window.open(publicLinkPath(link.slug), "_blank", "noopener,noreferrer")} />
                          <SellerMenuItem icon={Pencil} label="Editar" onSelect={() => onEdit(link)} />
                          <SellerMenuSeparator />
                          <SellerMenuItem icon={archive ? Archive : Trash2} label={archive ? "Arquivar" : "Remover"} destructive onSelect={() => onRemove(link)} />
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
              {link.admin_status === "blocked" && link.admin_block_reason && (
                <p role="status" className="mt-4 rounded-[14px] bg-destructive/10 px-4 py-3 text-[13px] font-medium text-destructive">Bloqueado pela equipe. Motivo: {link.admin_block_reason}</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
