import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Bell, BellRing, CheckCheck, Loader2, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { usePrivacyMode } from "@/hooks/usePrivacyMode";
import { askNotifyPermission, notifyState, type NotifyState } from "@/hooks/useSupportUnread";
import { Money } from "@/components/home/Money";
import { friendlyError } from "@/lib/friendlyError";
import { cn } from "@/lib/utils";
import { useAlertPrefs } from "@/features/notifications/alertPrefs";
import { NoticeGlyph, TONE } from "@/features/notifications/parts";
import { PinnedNotice } from "@/features/notifications/PinnedNotice";
import { playSaleSound } from "@/features/notifications/saleSound";
import { useNoticeActions, useNoticeList, usePinnedNotices, useUnreadCount } from "@/features/notifications/useNotifications";
import {
  FILTERS, groupByDay, isSaleType, noticeLook, safeLinkPath, saleFacts, teamLabel, whenLabel, type NoticeFilter, type NoticeRow,
} from "@/features/notifications/noticeModel";

interface Props {
  open: boolean;
  onClose: () => void;
}

const EMPTY: Record<NoticeFilter, { title: string; text: string }> = {
  all: { title: "Nada por aqui ainda", text: "Vendas aprovadas, saques, a análise do cadastro e os avisos da equipe aparecem aqui." },
  sales: { title: "Nenhuma venda aprovada ainda", text: "Cada venda aprovada aparece aqui com o valor que você recebe." },
  other: { title: "Nenhum aviso", text: "Saques, a análise do cadastro, disputas e os avisos da equipe aparecem aqui." },
};

/** Sino do painel: avisos da equipe fixados no topo e, embaixo, tudo o que aconteceu na conta, por dia. */
export function NotificationPanel({ open, onClose }: Props) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(<Panel onClose={onClose} />, document.body);
}

function Panel({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<NoticeFilter>("all");
  const unread = useUnreadCount();
  const pinned = usePinnedNotices();
  const list = useNoticeList(filter, true);
  const { markRead, markAllRead, acknowledge } = useNoticeActions();
  const [marking, setMarking] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [ackId, setAckId] = useState<string | null>(null);
  const [ackError, setAckError] = useState<{ id: string; text: string } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pinnedList = pinned.data ?? [];
  const showPinned = filter !== "sales" && pinnedList.length > 0;
  const regularUnread = Math.max(0, unread - pinnedList.length);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const groups = groupByDay(items);

  const open = (n: NoticeRow) => {
    void markRead(n);
    const path = safeLinkPath(n.link_path);
    if (path) { onClose(); navigate(path); }
  };
  const markAll = async () => {
    setMarking(true);
    try { await markAllRead(); }
    catch (e) { toast.error(friendlyError(e, "Não foi possível marcar como lidas.")); }
    finally { setMarking(false); }
  };
  const ack = async (n: NoticeRow) => {
    setAckId(n.id); setAckError(null);
    try { await acknowledge(n); }
    catch (e) { setAckError({ id: n.id, text: friendlyError(e, "Não foi possível confirmar agora. Tente de novo.") }); }
    finally { setAckId(null); }
  };

  return (
    <>
      {/* sem aria-hidden: a regra legada `.fixed.inset-0[aria-hidden]` apagaria o fundo escuro */}
      <div role="presentation" className="fixed inset-0 z-[100] bg-black/35 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vp-notices-title"
        className={cn(
          "fixed z-[110] flex flex-col overflow-hidden border border-border bg-card text-foreground",
          "inset-x-0 bottom-0 max-h-[88vh] rounded-t-[24px]",
          "sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-[72px] sm:max-h-[min(82vh,760px)] sm:w-[440px] sm:rounded-[22px]",
          "motion-safe:animate-in motion-safe:slide-in-from-bottom-4 motion-safe:fade-in motion-safe:duration-200 sm:motion-safe:slide-in-from-top-2",
        )}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted sm:hidden" aria-hidden />

        <header className="shrink-0 px-5 pb-3 pt-3 sm:pt-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 id="vp-notices-title" className="text-[17px] font-bold leading-tight">Notificações</h2>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {unread === 0 ? "Tudo lido" : unread === 1 ? "1 não lida" : `${unread.toLocaleString("pt-BR")} não lidas`}
              </p>
            </div>
            {regularUnread > 0 && (
              <button type="button" onClick={() => void markAll()} disabled={marking} aria-label="Marcar como lidas" title="Marcar como lidas"
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-60">
                {marking ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}<span className="hidden min-[440px]:inline">Marcar como lidas</span>
              </button>
            )}
            <button type="button" onClick={() => setShowPrefs((v) => !v)} aria-expanded={showPrefs} aria-controls="vp-live-prefs" aria-label="Avisos na tela"
              title="Avisos na tela"
              className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors", showPrefs ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Fechar notificações"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
          {showPrefs && <LiveAlertsPrefs uid={user?.id} />}
          <div role="group" aria-label="Mostrar" className="-mx-1 mt-3 flex gap-1 overflow-x-auto">
            {FILTERS.map((f) => (
              <button key={f.value} type="button" className="vp-pill !h-9 !px-3.5 !text-[13px]" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
                {f.label}
              </button>
            ))}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-border/70">
          {showPinned && (
            <section aria-label="Avisos da equipe" className="space-y-2.5 px-4 pb-1 pt-4">
              <p className="px-1 text-[12.5px] font-semibold text-muted-foreground">Ficam aqui até você confirmar</p>
              {pinnedList.map((n) => (
                <PinnedNotice key={n.id} compact notice={n} busy={ackId === n.id} error={ackError?.id === n.id ? ackError.text : null}
                  onAck={() => void ack(n)} onOpen={(path) => { onClose(); navigate(path); }} />
              ))}
            </section>
          )}

          {list.isPending ? (
            <div className="grid place-items-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" /></div>
          ) : list.isError ? (
            <div className="px-6 py-14 text-center" role="alert">
              <p className="text-[14px] font-semibold">Não foi possível carregar as notificações.</p>
              <button type="button" className="vp-ghost mt-3 !h-10" onClick={() => void list.refetch()}>Tentar de novo</button>
            </div>
          ) : items.length === 0 ? (
            !showPinned && (
              <div className="px-8 py-14 text-center">
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-muted text-muted-foreground"><Bell className="h-5 w-5" /></span>
                <p className="mt-3 text-[14.5px] font-bold">{EMPTY[filter].title}</p>
                <p className="mx-auto mt-1 max-w-[300px] text-[13px] leading-relaxed text-muted-foreground">{EMPTY[filter].text}</p>
              </div>
            )
          ) : (
            <div className="pb-2">
              {groups.map((g) => (
                <section key={g.label} aria-label={g.label}>
                  <h3 className="sticky top-0 z-[1] bg-card/95 px-5 pb-1.5 pt-4 text-[12.5px] font-semibold text-muted-foreground backdrop-blur-sm">{g.label}</h3>
                  <ul>
                    {g.items.map((n) => <NoticeItem key={n.id} n={n} onOpen={() => open(n)} />)}
                  </ul>
                </section>
              ))}
              {list.hasNextPage && (
                <div className="px-5 pt-2">
                  <button type="button" className="vp-ghost !h-10 w-full justify-center text-[13.5px]" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                    {list.isFetchingNextPage ? <><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</> : "Mostrar mais antigas"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </>
  );
}

function NoticeItem({ n, onOpen }: { n: NoticeRow; onOpen: () => void }) {
  const { hidden } = usePrivacyMode();
  const look = noticeLook(n);
  const sale = isSaleType(n.type) ? saleFacts(n.meta) : null;
  const clickable = !n.is_read || !!safeLinkPath(n.link_path);
  const team = !!n.batch_id;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn("group relative flex w-full gap-3 px-5 py-3 text-left transition-colors", clickable ? "hover:bg-muted/50" : "cursor-default")}
      >
        {!n.is_read && <span className="absolute left-2 top-[26px] h-2 w-2 rounded-full bg-primary" aria-hidden />}
        <NoticeGlyph icon={look.icon} tone={look.tone} size="md" className={cn(n.is_read && "opacity-70")} />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-3">
            <span className={cn("min-w-0 text-[14px] leading-snug", n.is_read ? "font-semibold text-foreground/80" : "font-bold text-foreground")}>
              {team && <span className={cn("block text-[12px] font-semibold", TONE[look.tone].text)}>{teamLabel(n.type)}</span>}
              {n.title}
            </span>
            {sale?.net != null && (
              <Money value={sale.net} hidden={hidden} signed className={cn("shrink-0 pt-px text-[14px] font-bold", n.is_read ? "text-foreground/70" : "text-success")} />
            )}
          </span>
          <span className={cn("mt-0.5 block text-[13px] leading-relaxed", n.is_read ? "text-muted-foreground" : "text-foreground/75", !team && "line-clamp-2")}>
            {sale && hidden ? (sale.product ?? "Venda") : n.message}
          </span>
          <span className="mt-1 block text-[12px] text-muted-foreground">
            {whenLabel(n.created_at)}{team && n.read_at ? `, confirmado ${whenLabel(n.read_at)}` : ""}
          </span>
        </span>
        <span className="sr-only">{n.is_read ? "Lida" : "Não lida"}</span>
      </button>
    </li>
  );
}

/** O que aparece na tela quando entra venda ou Pix (guardado neste aparelho). */
function LiveAlertsPrefs({ uid }: { uid: string | undefined }) {
  const { prefs, set } = useAlertPrefs(uid);
  const [perm, setPerm] = useState<NotifyState>(() => notifyState());
  const toggles: { key: "sale" | "pix" | "sound"; label: string }[] = [
    { key: "sale", label: "Venda aprovada" },
    { key: "pix", label: "Pix gerado" },
    { key: "sound", label: "Som de venda" },
  ];
  return (
    <div id="vp-live-prefs" className="mt-3 rounded-[16px] bg-muted/50 px-4 py-3">
      <p className="text-[13px] font-semibold text-foreground">Avisos na tela</p>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">Aparecem no canto enquanto o painel está aberto. Vale para este aparelho.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {toggles.map((t) => {
          const on = prefs[t.key];
          const disabled = t.key === "sound" && !prefs.sale;
          return (
            <button
              key={t.key}
              type="button"
              role="switch"
              aria-checked={on}
              disabled={disabled}
              onClick={() => { set({ [t.key]: !on }); if (t.key === "sound" && !on) playSaleSound(); }}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[12.5px] font-semibold transition-colors disabled:opacity-50",
                on ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <span aria-hidden className={cn("relative h-3.5 w-6 rounded-full transition-colors", on ? "bg-primary" : "bg-muted-foreground/30")}>
                <span className={cn("absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all", on ? "left-3" : "left-0.5")} />
              </span>
              {t.label}
            </button>
          );
        })}
      </div>
      {perm === "default" && (
        <button type="button" onClick={() => void askNotifyPermission().then(setPerm)}
          className="mt-2.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-primary hover:underline">
          <BellRing className="h-3.5 w-3.5" /> Avisar também quando o painel estiver em outra aba
        </button>
      )}
      {perm === "granted" && <p className="mt-2.5 text-[12px] text-muted-foreground">Com o painel em outra aba, o aviso aparece no sistema.</p>}
    </div>
  );
}

/** Selo do sino (topo e celular). */
export function useNotificationCount() {
  return useUnreadCount();
}
