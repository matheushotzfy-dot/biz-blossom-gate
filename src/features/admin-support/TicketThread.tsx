import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { AttachmentChips } from "@/components/support/AttachmentChips";
import { useConfirm } from "@/components/seller-ui/confirm";
import { copyText } from "@/components/seller-ui/copy";
import { CATEGORIES, ROLE_LABEL, dayLabel, formatClock, formatFull, linkify, splitTicketBody } from "@/components/support/supportModel";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, count, money, useLastValue, type RowMenuItem,
} from "@/features/admin-ui";
import { dateLabel } from "@/features/admin-disputes/disputesModel";
import { agoLabel } from "@/features/admin-errors/errorsModel";
import { friendlyError } from "@/lib/friendlyError";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { Composer } from "./Composer";
import { TICKET_KEY, callRpc, useRefreshSupport } from "./supportAdminApi";
import {
  PRIORITY_OPTIONS, STAGE_INFO, accountStatusInfo, markedRead, messageLabel, messageText, parseTicketDetail, priorityInfo, sellerName, ticketRef, typingState,
  type SellerContext, type ThreadMessage, type TicketDetail,
} from "./supportAdminModel";

function Body({ text }: { text: string }) {
  return (
    <>
      {linkify(text).map((p, i) => {
        const safe = p.type === "link" ? safeNavigationUrl(p.href) : null;
        return safe ? <a key={i} href={safe} target="_blank" rel="noopener noreferrer nofollow" className="au-link asp-url">{p.text}</a> : <Fragment key={i}>{p.text}</Fragment>;
      })}
    </>
  );
}

function Bubble({ m, seller }: { m: ThreadMessage; seller: string }) {
  const staff = m.sender_type === "staff";
  const label = messageLabel(m, seller, ROLE_LABEL);
  const split = staff ? null : splitTicketBody(m.body);
  const cat = split?.category ? CATEGORIES.find((c) => c.label === split.category) : undefined;
  const text = messageText({ body: split ? split.text : m.body, attachments: m.attachments });
  return (
    <div className="asp-msg" data-from={staff ? "staff" : "customer"}>
      <p className="asp-msg-who" title={formatFull(m.created_at)}>
        <b>{label.who}</b>
        {staff && label.role && label.role !== label.who ? <span>, {label.role}</span> : null}
        <span>, {formatClock(m.created_at)}</span>
      </p>
      <div className="asp-bubble">
        {(cat || split?.reference) && (
          <p className="asp-msg-tags">
            {cat && <span>{cat.label}</span>}
            {split?.reference && <span>Referência: {split.reference}</span>}
          </p>
        )}
        {text && <Body text={text} />}
        {m.attachments.length > 0 && <div className="asp-files"><AttachmentChips attachments={m.attachments} /></div>}
      </div>
    </div>
  );
}

function SellerAbout({ d, onOpen }: { d: TicketDetail; onOpen: (id: string) => void }) {
  const u: SellerContext = d.user;
  const acct = accountStatusInfo(u.account_status);
  return (
    <SheetSection title="Sobre o seller">
      <InfoList items={[
        { label: "E-mail", value: u.email, copy: u.email, hidden: !u.email },
        { label: "Cadastro", value: <StatusBadge tone={acct.tone}>{acct.label}</StatusBadge> },
        // sem `view_transactions` o servidor não manda os números: as três linhas somem (não viram "Nenhuma")
        { label: "Vendas pagas", value: u.sales === 0 ? "Nenhuma ainda" : count(u.sales), hidden: !u.sales_visible },
        { label: "Total vendido", value: money(u.gross), hidden: !u.sales_visible || u.sales === 0 },
        { label: "Última venda", value: u.last_sale ? agoLabel(u.last_sale) : "Nenhuma", hidden: !u.sales_visible || u.sales === 0 },
        { label: "Na plataforma desde", value: u.joined_at ? dateLabel(u.joined_at) : "Não informado" },
        { label: "Chamados", value: u.tickets_total === 1 ? "Só este" : `${count(u.tickets_total)} no total` },
        { label: "Código do chamado", value: ticketRef(d.id), copy: ticketRef(d.id) },
      ]} />
      {u.previous.length > 0 && (
        <>
          <p className="asp-sub">Outros chamados</p>
          <ul className="asp-prev">
            {u.previous.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onOpen(p.id)} aria-label={`Abrir o chamado “${p.subject}”`}>
                  <span className="asp-prev-subj">{p.subject}</span>
                  <StatusBadge tone={STAGE_INFO[p.stage].tone}>{STAGE_INFO[p.stage].label}</StatusBadge>
                  <span className="asp-prev-date">{dateLabel(p.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </SheetSection>
  );
}

export interface TicketSheetProps {
  /** Chamado aberto; `null` fecha a ficha (o último fica na tela enquanto ela desliza para fora). */
  id: string | null;
  onClose: () => void;
  /** Abre outro chamado na mesma ficha (os outros chamados do seller). */
  onOpen: (id: string) => void;
  draft: string; files: File[]; onDraft: (v: string) => void; onFiles: (f: File[]) => void;
  /** Quem mais está digitando neste chamado (presença `ticket_typing_<id>`). */
  typing: { role: string }[];
  onTyping: () => void;
}

/** A conversa aberta numa ficha larga: o seller recolhido no topo, as mensagens e, fixa no pé, a resposta. */
export function TicketSheet({ id, onClose, onOpen, draft, files, onDraft, onFiles, typing, onTyping }: TicketSheetProps) {
  const shown = useLastValue(id);
  const refresh = useRefreshSupport();
  const confirm = useConfirm();
  const [about, setAbout] = useState(false);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const marking = useRef(false);
  // chamado em que o servidor respondeu `marked:false` (quem só lê): não pede de novo a cada mensagem nova
  const notMarked = useRef<string | null>(null);

  useEffect(() => { setAbout(false); }, [shown]);

  const q = useQuery({
    queryKey: [...TICKET_KEY, shown],
    enabled: !!shown,
    queryFn: async () => parseTicketDetail(await callRpc("get_admin_support_ticket", { _id: shown })),
  });
  const d = q.data && q.data.id === shown ? q.data : undefined;

  // Abrir a conversa é lê-la: zera o contador de mensagens novas (também as que chegam com ela aberta).
  // Só quem pode responder marca como lido: quem só lê não tira o chamado de "Não lidos" de quem atende.
  const unread = d?.unread_by_staff ?? 0;
  const canMark = !!id && !!d?.can_reply;
  useEffect(() => {
    if (!canMark || unread <= 0 || marking.current || !shown || notMarked.current === shown) return;
    marking.current = true;
    const ticket = shown;
    void callRpc("admin_mark_ticket_read", { _ticket_id: ticket })
      .then((res) => { if (markedRead(res)) refresh({ queues: true }); else notMarked.current = ticket; }, () => undefined)
      .finally(() => { marking.current = false; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, unread, canMark]);

  // desce até a última mensagem ao abrir e quando chega mensagem nova (não a cada "digitando")
  const total = d?.messages.length ?? 0;
  useEffect(() => { if (total > 0) end.current?.scrollIntoView?.({ block: "end" }); }, [shown, total]);

  const groups = useMemo(() => {
    const out: { key: string; label: string; items: ThreadMessage[] }[] = [];
    for (const m of d?.messages ?? []) {
      const label = dayLabel(m.created_at);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(m);
      else out.push({ key: `${label}-${m.id}`, label, items: [m] });
    }
    return out;
  }, [d?.messages]);

  if (!shown) return null;

  const closed = d?.stage === "done";
  const who = d ? sellerName(d.user) : "";
  const typingNow = typingState(typing);

  const run = async (name: string, args: Record<string, unknown>, ok: string, fail: string) => {
    setBusy(true);
    try { await callRpc(name, args); toast.success(ok); refresh({ queues: true }); }
    catch (e) { toast.error(friendlyError(e, fail)); }
    finally { setBusy(false); }
  };

  const close = async () => {
    const ok = await confirm.ask({
      title: "Encerrar este chamado?", tone: "default", icon: <CheckCircle2 className="h-5 w-5" />, confirmLabel: "Encerrar chamado",
      description: "O seller vê o chamado como encerrado. Se ele escrever de novo, o chamado reabre sozinho. As mensagens e os anexos continuam guardados.",
    });
    if (ok) await run("admin_set_ticket_status", { _ticket_id: shown, _status: "closed" }, "Chamado encerrado.", "Não foi possível encerrar o chamado. Nada mudou.");
  };
  const reopen = () => void run("admin_set_ticket_status", { _ticket_id: shown, _status: "open" }, "Chamado reaberto.", "Não foi possível reabrir o chamado. Nada mudou.");
  const setPriority = (p: string) => void run("admin_set_ticket_priority", { _ticket_id: shown, _priority: p }, `Prioridade ${priorityInfo(p).label.toLowerCase()}.`, "Não foi possível mudar a prioridade. Nada mudou.");

  const menu: RowMenuItem[] = d ? [
    ...(d.can_reply ? PRIORITY_OPTIONS.map((p): RowMenuItem => ({
      label: p.value === d.priority ? `Prioridade ${p.label.toLowerCase()}, a atual` : `Mudar para prioridade ${p.label.toLowerCase()}`,
      disabled: busy || closed || p.value === d.priority, onSelect: () => setPriority(p.value),
    })) : []),
    ...(d.can_reply && !closed ? [{ label: "Encerrar chamado", icon: CheckCircle2, separatorBefore: true, disabled: busy, onSelect: () => void close() }] : []),
    { label: "Copiar código do chamado", icon: Copy, separatorBefore: d.can_reply, onSelect: () => { void copyText(ticketRef(d.id), "Código copiado"); } },
  ] : [];

  const prio = d ? priorityInfo(d.priority) : null;
  const subtitle = d ? (
    <span className="asp-sheet-sub">
      <span>{who}{d.user.email && d.user.name ? `, ${d.user.email}` : ""}, aberto {agoLabel(d.created_at)}</span>
      {d.priority !== "normal" && prio && <StatusBadge tone={prio.tone}>{`Prioridade ${prio.label.toLowerCase()}`}</StatusBadge>}
    </span>
  ) : q.isError ? "Não foi possível abrir" : "Carregando";

  const footer = !d ? undefined
    : !d.can_reply ? <p className="asp-foot-note">Você pode ler este chamado, mas não responder. Peça ao administrador a permissão “Responder chamados”.</p>
      : closed ? <><p className="asp-foot-note">Este chamado está encerrado. Reabra para responder ao seller.</p><AdminButton variant="primary" icon={RotateCcw} busy={busy} onClick={reopen}>Reabrir chamado</AdminButton></>
        : <Composer ticketId={d.id} draft={draft} files={files} onDraft={onDraft} onFiles={onFiles} onTyping={onTyping} onSent={() => { onDraft(""); onFiles([]); refresh({ queues: true }); }} />;

  return (
    <DetailSheet open={!!id} onClose={onClose} wide title={d?.subject ?? "Chamado"} subtitle={subtitle} badge={d ? STAGE_INFO[d.stage] : null}
      menu={menu.length > 0 ? <RowMenu items={menu} label="Mais ações do chamado" /> : undefined} footer={footer}>
      {!d && q.isError ? (
        <div className="asp-gap"><ErrorState title="Não foi possível abrir este chamado." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
      ) : !d ? (
        <div className="asp-gap"><SkeletonRows rows={4} label="Abrindo o chamado" /></div>
      ) : (
        <>
          {q.isError && (
            <div className="asp-gap"><Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível atualizar a conversa. Ela é da última leitura.</Notice></div>
          )}
          <div className="asp-about-toggle">
            <AdminButton variant="quiet" size="sm" aria-expanded={about} onClick={() => setAbout(!about)}>{about ? "Esconder dados do seller" : "Ver dados do seller"}</AdminButton>
          </div>
          {about && <SellerAbout d={d} onOpen={onOpen} />}
          <section className="asp-log" role="log" aria-label="Mensagens do chamado">
            {d.messages_total > d.messages.length && <p className="asp-day">Mostrando as últimas {count(d.messages.length)} de {count(d.messages_total)} mensagens.</p>}
            {groups.map((g) => (
              <section key={g.key} className="asp-group" aria-label={g.label}>
                <p className="asp-day">{g.label}</p>
                {g.items.map((m) => <Bubble key={m.id} m={m} seller={who} />)}
              </section>
            ))}
            {typingNow.seller && <p className="asp-typing" role="status">{who} está digitando…</p>}
            {typingNow.staff && <p className="asp-typing" role="status">Outro atendente está escrevendo neste chamado.</p>}
            <div ref={end} />
          </section>
        </>
      )}
      {confirm.dialog}
    </DetailSheet>
  );
}
