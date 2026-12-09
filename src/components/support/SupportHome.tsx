import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, MessageSquarePlus, Search, ShieldCheck, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CATEGORY_ICON } from './categoryIcons';
import { CATEGORIES, FAQ_ITEMS, POPULAR_FAQ, searchFaq, type CategoryId, type FaqItem, type SupportTicket } from './supportModel';

export interface SupportHomeProps {
  firstName: string | null;
  /** A lista de chamados, que fica ao lado das respostas (no celular, logo abaixo do topo). */
  side: ReactNode;
  /** Com chamado em aberto, no celular a lista vem antes das respostas. */
  hasOpen: boolean;
  unread: SupportTicket[];
  onOpenTicket: (id: string) => void;
  onNew: (prefill?: { category?: CategoryId; subject?: string }) => void;
}

const TOPICS = CATEGORIES.filter((c) => c.id !== 'other');

/**
 * Entrada do suporte: busca nas respostas, os assuntos e as respostas do assunto escolhido (ou as mais procuradas).
 * O caminho para a equipe fica no fim de cada resultado, já com o assunto, para o chamado chegar no lugar certo.
 */
export function SupportHome({ firstName, side, hasOpen, unread, onOpenTicket, onNew }: SupportHomeProps) {
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState<CategoryId | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const searching = query.trim().length > 0;
  const picked = TOPICS.find((c) => c.id === topic) ?? null;

  const items: FaqItem[] = useMemo(() => {
    if (searching) return searchFaq(FAQ_ITEMS, query, topic);
    if (topic) return FAQ_ITEMS.filter((i) => i.category === topic);
    return POPULAR_FAQ.map((id) => FAQ_ITEMS.find((i) => i.id === id)).filter((i): i is FaqItem => !!i);
  }, [query, topic, searching]);

  const title = searching ? (items.length ? `Respostas para “${query.trim()}”` : `Nada respondido sobre “${query.trim()}”`) : picked ? picked.label : 'Mais procuradas';
  const newest = unread[0];

  return (
    <div className="sp-home" data-open={hasOpen || undefined}>
      {newest && (
        <div role="status" className="sp-attention">
          <span className="sp-dot" aria-hidden />
          <p className="min-w-0 flex-1 text-[14.5px] font-semibold leading-snug">
            {unread.length === 1 ? <>A equipe respondeu <span className="font-extrabold">“{newest.subject}”</span></> : `A equipe respondeu ${unread.length} chamados seus.`}
          </p>
          <button type="button" className="vp-cta !h-10 !px-5 !text-[13.5px]" onClick={() => onOpenTicket(newest.id)}>Ver resposta</button>
        </div>
      )}

      <section aria-labelledby="sp-hero-title" className="sp-hero">
        <h1 id="sp-hero-title" className="font-heading text-[28px] font-extrabold leading-[1.08] tracking-[-0.04em] text-foreground md:text-[36px]">
          Como podemos ajudar{firstName ? `, ${firstName}` : ''}?
        </h1>
        <p className="mt-2 max-w-[56ch] text-[15px] leading-relaxed text-muted-foreground">Busque a sua dúvida ou escolha um assunto. Se não resolver, a equipe responde por aqui.</p>

        <label className="sp-search mt-6">
          <Search aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
          <span className="sr-only">Buscar nas respostas</span>
          <input type="search" value={query} placeholder="Ex.: saque não caiu, trocar chave Pix, webhook" autoComplete="off"
            onChange={(e) => { setQuery(e.target.value); setOpen(null); }} />
          {searching && <button type="button" className="sp-icon !h-9 !w-9" aria-label="Limpar busca" onClick={() => setQuery('')}><X className="h-4 w-4" /></button>}
        </label>

        <div role="group" aria-label="Assuntos" className="sp-topics mt-5">
          {TOPICS.map((c) => {
            const Icon = CATEGORY_ICON[c.id];
            const active = topic === c.id;
            return (
              <button key={c.id} type="button" className="sp-topic" aria-pressed={active} onClick={() => { setTopic(active ? null : c.id); setOpen(null); }}>
                <span className="sp-topic-icon" aria-hidden><Icon className="h-[18px] w-[18px]" /></span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold leading-tight text-foreground">{c.label}</span>
                  <span className="sp-topic-sub mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">{c.examples}</span>
                </span>
              </button>
            );
          })}
          <button type="button" className="sp-topic sp-topic-cta" onClick={() => onNew()}>
            <span className="sp-topic-icon" aria-hidden><MessageSquarePlus className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0">
              <span className="block text-[14px] font-bold leading-tight">Falar com a equipe</span>
              <span className="sp-topic-sub mt-0.5 block text-[12.5px] leading-snug">Abrir um chamado</span>
            </span>
          </button>
        </div>
      </section>

      <div className="sp-home-side vp-sheet">{side}</div>

      <section aria-labelledby="sp-answers-title" className="sp-answers">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="sp-answers-title" className="text-[17px] font-extrabold tracking-[-0.02em] text-foreground">{title}</h2>
          {(picked || searching) && (
            <button type="button" className="text-[13px] font-semibold text-primary hover:underline" onClick={() => { setTopic(null); setQuery(''); setOpen(null); }}>Ver as mais procuradas</button>
          )}
        </div>

        {items.length > 0 && (
          <ul className="mt-3 divide-y divide-border">
            {items.map((item) => {
              const expanded = open === item.id;
              return (
                <li key={item.id}>
                  <button type="button" className="sp-faq-q !px-0" aria-expanded={expanded} aria-controls={`faq-${item.id}`} onClick={() => setOpen(expanded ? null : item.id)}>
                    <span className="text-[15px] font-semibold leading-snug text-foreground">{item.q}</span>
                    <ChevronDown aria-hidden className="h-5 w-5" />
                  </button>
                  {expanded && (
                    <div id={`faq-${item.id}`} className="pb-5">
                      <p className="max-w-[62ch] text-[14.5px] leading-relaxed text-muted-foreground">{item.a}</p>
                      {item.link && <Link to={item.link.to} className="vp-ghost mt-3.5 !h-10 !text-[13.5px]">{item.link.label}</Link>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div className={cn('sp-contact', items.length === 0 ? 'mt-3' : 'mt-6')}>
          <span className="sp-contact-icon" aria-hidden><MessageSquarePlus className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-foreground">{items.length === 0 ? 'Fale com a equipe sobre isso' : 'Não resolveu?'}</p>
            <p className="mt-0.5 text-[13.5px] leading-snug text-muted-foreground">
              {picked ? `Abra um chamado de ${picked.label.toLowerCase()}. A resposta chega aqui e você é avisado.` : 'Abra um chamado. A resposta chega aqui e você é avisado.'}
            </p>
          </div>
          <button type="button" className="vp-cta shrink-0"
            onClick={() => onNew(picked || searching ? { category: picked?.id ?? 'other', subject: searching ? query.trim().slice(0, 100) : undefined } : undefined)}>
            Abrir chamado
          </button>
        </div>

        <p className="mt-4 flex items-start gap-2 text-[12.5px] leading-relaxed text-muted-foreground">
          <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          A equipe nunca pede senha, código de verificação ou chave secreta.
        </p>
      </section>
    </div>
  );
}
