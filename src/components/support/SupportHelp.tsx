import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { SearchField } from '@/components/seller-ui/SearchField';
import { cn } from '@/lib/utils';
import { CATEGORIES, FAQ_ITEMS, searchFaq, type CategoryId, type SupportTicket } from './supportModel';
import { SupportTabs, type SupportTab } from './SupportInbox';

export interface SupportHelpProps {
  visible: boolean; tab: SupportTab; ticketCount: number; unread: SupportTicket[];
  onTab: (t: SupportTab) => void; onOpenTicket: (id: string) => void; onNew: (prefill?: { category?: CategoryId; subject?: string }) => void;
}

export function SupportHelp(p: SupportHelpProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryId | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const items = useMemo(() => searchFaq(FAQ_ITEMS, query, category), [query, category]);
  const picked = CATEGORIES.find((c) => c.id === category);
  const newest = p.unread[0];

  // Sem filtro nem busca, as perguntas aparecem separadas por assunto; com filtro ou busca, numa lista só.
  const grouped = !category && !query.trim();
  const groups = grouped
    ? CATEGORIES.map((c) => ({ id: c.id as string, label: c.label, items: items.filter((i) => i.category === c.id) })).filter((g) => g.items.length > 0)
    : [{ id: "all", label: picked ? picked.label : "Resultados", items }];

  return (
    <section aria-label="Central de ajuda" className={cn('sp-pane overflow-y-auto', p.visible ? 'flex' : 'hidden xl:flex')}>
      <div className="mx-auto w-full max-w-[760px] px-4 py-6 sm:px-8 sm:py-9">
        <SupportTabs tab={p.tab} onTab={p.onTab} count={p.ticketCount} className="mb-6 xl:hidden" />

        <header>
          <h2 className="font-heading text-[24px] font-extrabold leading-[1.1] tracking-[-0.03em] text-foreground sm:text-[28px]">Central de ajuda</h2>
          <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">As dúvidas mais comuns, respondidas. Se a sua não estiver aqui, abra um chamado.</p>
          <SearchField className="mt-5" value={query} onChange={(v) => { setQuery(v); setOpen(null); }} label="Buscar na central de ajuda" placeholder="Saque, taxa, checkout, verificação" />
          <div role="group" aria-label="Filtrar por assunto" className="scrollbar-none -mx-4 mt-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            <button type="button" className="vp-pill shrink-0" aria-pressed={!category} onClick={() => { setCategory(null); setOpen(null); }}>Todos</button>
            {CATEGORIES.filter((c) => c.id !== 'other').map((c) => (
              <button key={c.id} type="button" className="vp-pill shrink-0" aria-pressed={category === c.id} onClick={() => { setCategory(category === c.id ? null : c.id); setOpen(null); }}>{c.label}</button>
            ))}
          </div>
        </header>

        {newest && (
          <div role="status" className="mt-6 flex flex-wrap items-center gap-3 rounded-[16px] bg-accent px-4 py-3.5 text-accent-foreground">
            <span className="sp-dot" aria-hidden />
            <p className="min-w-0 flex-1 text-[14.5px] font-semibold">{p.unread.length === 1 ? `A equipe respondeu “${newest.subject}”.` : `Você tem ${p.unread.length} respostas novas da equipe.`}</p>
            <button type="button" className="vp-cta !h-10 !px-5 !text-[13.5px]" onClick={() => p.onOpenTicket(newest.id)}>Ver resposta</button>
          </div>
        )}

        {items.length === 0 ? (
          <div className="mt-8 border-t border-border pt-7">
            <p className="text-[17px] font-bold tracking-[-0.01em] text-foreground">Nenhuma resposta para “{query.trim() || picked?.label}”</p>
            <p className="mt-1 text-[14.5px] leading-relaxed text-muted-foreground">Conte o que aconteceu e a equipe responde por aqui.</p>
            <button type="button" className="vp-cta mt-4" onClick={() => p.onNew({ category: category ?? 'other', subject: query.trim().slice(0, 100) })}>Abrir chamado</button>
          </div>
        ) : (
          groups.map((g) => (
            <div key={g.id} className="mt-8">
              <h3 className="text-[13.5px] font-semibold text-muted-foreground">{g.label}</h3>
              <ul className="mt-1.5 divide-y divide-border border-y border-border">
                {g.items.map((item) => {
                  const expanded = open === item.id;
                  return (
                    <li key={item.id}>
                      <button type="button" className="sp-faq-q !px-0" aria-expanded={expanded} aria-controls={`faq-${item.id}`} onClick={() => setOpen(expanded ? null : item.id)}>
                        <span className="text-[15px] font-semibold leading-snug text-foreground">{item.q}</span>
                        <ChevronDown aria-hidden className="h-5 w-5" />
                      </button>
                      {expanded && (
                        <div id={`faq-${item.id}`} className="pb-5 pt-0.5">
                          <p className="max-w-[62ch] text-[14.5px] leading-relaxed text-muted-foreground">{item.a}</p>
                          {item.link && <Link to={item.link.to} className="vp-ghost mt-3.5 !h-10 !text-[13.5px]">{item.link.label}</Link>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}

        <div className="mt-10 flex flex-col gap-4 rounded-[18px] bg-muted/60 p-5 sm:flex-row sm:items-center sm:p-6">
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-bold tracking-[-0.01em] text-foreground">Fale com a equipe</p>
            <p className="mt-0.5 text-[14px] leading-relaxed text-muted-foreground">Descreva o que aconteceu e mande prints ou o ID da venda ou do saque. A resposta chega por aqui, e você é avisado.</p>
          </div>
          <button type="button" className="vp-cta shrink-0" onClick={() => p.onNew(picked ? { category: picked.id } : undefined)}>Novo chamado</button>
        </div>

        <p className="mt-5 flex items-start gap-2.5 text-[13px] leading-relaxed text-muted-foreground">
          <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          A equipe da Vemprapay nunca pede senha, código de verificação ou chave secreta. Não envie esses dados em nenhum chamado.
        </p>
      </div>
    </section>
  );
}
