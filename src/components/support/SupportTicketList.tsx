import { useMemo, useState } from 'react';
import { ArrowLeft, Bell, BellOff, Check, ChevronDown, Inbox, Plus, RefreshCw, SearchX } from 'lucide-react';
import { SearchField } from '@/components/seller-ui/SearchField';
import { cn } from '@/lib/utils';
import type { NotifyState } from '@/hooks/useSupportUnread';
import { CATEGORY_ICON } from './categoryIcons';
import {
  formatAgo, formatFull, groupTickets, isUnread, matchesQuery, ticketCode, ticketPreview, ticketCategory,
  type SeenMap, type SupportTicket,
} from './supportModel';

export interface SupportTicketListProps {
  tickets: SupportTicket[]; seen: SeenMap | null; selectedId: string | null;
  loading: boolean; error: boolean; notify: NotifyState;
  /** Na conversa aberta a lista vira coluna lateral e ganha o atalho de volta à central. */
  docked?: boolean;
  onSelect: (id: string) => void; onNew: () => void; onRetry: () => void; onEnableNotify: () => void; onHome?: () => void;
}

/**
 * Os chamados separados pela vez: "A equipe respondeu" (a vez é sua), "Com a equipe" e os encerrados, que ficam
 * recolhidos. Sem filtros: o grupo já diz a situação, e a busca aparece quando há mais de cinco.
 */
export function SupportTicketList(p: SupportTicketListProps) {
  const [query, setQuery] = useState('');
  const [showDone, setShowDone] = useState(false);
  const found = useMemo(() => (query.trim() ? p.tickets.filter((t) => matchesQuery(t, query)) : p.tickets), [p.tickets, query]);
  const groups = useMemo(() => groupTickets(found), [found]);
  const searching = query.trim().length > 0;
  const doneOpen = showDone || searching || groups.done.some((t) => t.id === p.selectedId);
  const open = groups.yourTurn.length + groups.withTeam.length;

  const row = (t: SupportTicket) => {
    const unread = p.seen ? isUnread(t, p.seen) : false;
    const preview = ticketPreview(t);
    const cat = ticketCategory(t);
    const Icon = CATEGORY_ICON[cat.id];
    const when = t.last_message_at || t.created_at;
    return (
      <li key={t.id}>
        <button type="button" className="sp-ticket" aria-current={p.selectedId === t.id} onClick={() => p.onSelect(t.id)}
          aria-label={`${t.subject}${unread ? ', resposta nova' : ''}`}>
          <span className="sp-ticket-icon" aria-hidden><Icon className="h-[18px] w-[18px]" /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className={cn('min-w-0 flex-1 truncate text-[14.5px] text-foreground', unread ? 'font-extrabold' : 'font-bold')}>{t.subject}</span>
              <time dateTime={when} title={formatFull(when)} className={cn('shrink-0 text-[12px] tabular-nums', unread ? 'font-bold text-primary' : 'text-muted-foreground')}>{formatAgo(when)}</time>
            </span>
            <span className="mt-0.5 flex items-center gap-2">
              <span className="line-clamp-1 min-w-0 flex-1 text-[13px] leading-snug text-muted-foreground">
                {preview.who !== 'none' && <span className="font-semibold text-foreground/75">{preview.who === 'team' ? 'Equipe: ' : 'Você: '}</span>}{preview.text}
              </span>
              {unread && <span className="sp-dot" aria-hidden />}
            </span>
            <span className="mt-1 block text-[11.5px] font-medium tabular-nums text-muted-foreground/80">{ticketCode(t.id)}, {cat.short}</span>
          </span>
        </button>
      </li>
    );
  };

  const section = (title: string, hint: string, items: SupportTicket[], tone: 'you' | 'team') => items.length > 0 && (
    <section aria-label={title} className="sp-group" data-tone={tone}>
      <h3 className="sp-group-title"><i aria-hidden />{title}<span className="tabular-nums">{items.length}</span></h3>
      <p className="sr-only">{hint}</p>
      <ul className="space-y-0.5">{items.map(row)}</ul>
    </section>
  );

  return (
    <aside aria-label="Seus chamados" className={cn('sp-list', p.docked && 'sp-list-docked')}>
      <header className="flex items-center gap-2 px-4 pb-3 pt-4 sm:px-5">
        {p.docked && p.onHome && (
          <button type="button" className="sp-icon -ml-1.5" aria-label="Voltar para a central de ajuda" title="Central de ajuda" onClick={p.onHome}><ArrowLeft className="h-5 w-5" /></button>
        )}
        <h2 className="min-w-0 flex-1 text-[16px] font-extrabold tracking-[-0.02em] text-foreground">
          Seus chamados{open > 0 && !p.docked && <span className="block text-[12.5px] font-semibold text-muted-foreground sm:ml-2 sm:inline sm:align-middle">{open} em aberto</span>}
        </h2>
        <button type="button" className="vp-cta !h-9 !gap-1.5 !px-3.5 !text-[13px]" onClick={p.onNew} aria-label="Abrir chamado"><Plus className="h-4 w-4" />{p.docked ? 'Novo' : 'Abrir chamado'}</button>
      </header>

      {p.tickets.length > 5 && (
        <div className="px-4 pb-3 sm:px-5"><SearchField value={query} onChange={setQuery} label="Buscar chamados" placeholder="Buscar por assunto ou número" /></div>
      )}

      <div className="sp-list-body" aria-busy={p.loading}>
        {p.loading ? (
          <div role="status" aria-label="Carregando chamados" className="space-y-1 px-2">
            {[0, 1, 2].map((i) => <div key={i} className="flex gap-3 px-3 py-3"><span className="vp-skel h-10 w-10 !rounded-[12px]" /><span className="flex-1 space-y-2"><span className="vp-skel block h-4 w-3/4" /><span className="vp-skel block h-3 w-full" /></span></div>)}
          </div>
        ) : p.error ? (
          <div className="sp-empty">
            <RefreshCw aria-hidden className="h-6 w-6" />
            <p className="font-bold text-foreground">Não deu para carregar os chamados</p>
            <p>Confira sua conexão. Seus chamados continuam salvos.</p>
            <button type="button" className="vp-ghost !h-10" onClick={p.onRetry}>Tentar de novo</button>
          </div>
        ) : p.tickets.length === 0 ? (
          <div className="sp-empty">
            <Inbox aria-hidden className="h-6 w-6" />
            <p className="font-bold text-foreground">Nenhum chamado ainda</p>
            <p>Quando você abrir um, a conversa com a equipe fica aqui.</p>
          </div>
        ) : found.length === 0 ? (
          <div className="sp-empty">
            <SearchX aria-hidden className="h-6 w-6" />
            <p className="font-bold text-foreground">Nada com “{query.trim()}”</p>
            <button type="button" className="vp-ghost !h-10" onClick={() => setQuery('')}>Limpar busca</button>
          </div>
        ) : (
          <div className="space-y-4 px-2 pb-3">
            {section('A equipe respondeu', 'A vez é sua: leia a resposta e responda ou marque como resolvido.', groups.yourTurn, 'you')}
            {section('Com a equipe', 'A equipe ainda vai responder. Você recebe um aviso.', groups.withTeam, 'team')}
            {groups.yourTurn.length + groups.withTeam.length === 0 && !searching && (
              <p className="px-3 pt-1 text-[13px] leading-snug text-muted-foreground">Nenhum chamado em aberto.</p>
            )}
            {groups.done.length > 0 && (
              <section aria-label="Encerrados" className="sp-group">
                <button type="button" className="sp-group-toggle" aria-expanded={doneOpen} onClick={() => setShowDone((v) => !v)} disabled={searching}>
                  Encerrados<span className="tabular-nums">{groups.done.length}</span><ChevronDown aria-hidden className="ml-auto h-4 w-4" />
                </button>
                {doneOpen && <ul className="mt-1 space-y-0.5">{groups.done.map(row)}</ul>}
              </section>
            )}
          </div>
        )}
      </div>

      {p.notify !== 'unsupported' && (
        <footer className="flex items-center gap-2.5 px-5 py-3 text-[12.5px] leading-snug text-muted-foreground">
          {p.notify === 'granted' ? <Check aria-hidden className="h-4 w-4 shrink-0 text-primary" /> : p.notify === 'denied' ? <BellOff aria-hidden className="h-4 w-4 shrink-0" /> : <Bell aria-hidden className="h-4 w-4 shrink-0" />}
          <span className="min-w-0 flex-1">
            {p.notify === 'granted' ? 'Você recebe um aviso quando a equipe responder.' : p.notify === 'denied' ? 'Avisos do navegador bloqueados nas configurações do site.' : 'Quer um aviso quando a equipe responder?'}
          </span>
          {p.notify === 'default' && <button type="button" className="shrink-0 font-semibold text-primary hover:underline" onClick={p.onEnableNotify}>Ativar avisos</button>}
        </footer>
      )}
    </aside>
  );
}
