import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { EVENT_GROUPS } from "@/components/integrations/webhookMeta";
import { CHAPTERS } from "./landingData";
import { CodePanel } from "./CodePanel";
import { CheckoutPiece, MembersPiece, PayoutPiece, SplitPiece } from "./Pieces";

type Chapter = { title: string; lead: string; facts: readonly (readonly [string, string])[] };

/**
 * Um capítulo: número (a ordem é a de uma venda), título que diz o assunto, um parágrafo e as regras em lista.
 * Ao lado, a peça do painel que mostra aquilo funcionando.
 */
function ChapterBlock({ id, n, data, piece, children }: { id: string; n: number; data: Chapter; piece: ReactNode; children?: ReactNode }) {
  return (
    <section id={id} className="lp-chapter" aria-labelledby={`${id}-t`}>
      <div className="lp-wrap">
        <div className="lp-chapter-grid">
          <div className="lp-chapter-text">
            <h2 id={`${id}-t`} className="lp-h2"><span className="lp-n" aria-hidden="true">{n}</span>{data.title}</h2>
            <p className="lp-body">{data.lead}</p>
            <dl className="lp-rows">
              {data.facts.map(([k, v]) => (
                <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
              ))}
            </dl>
            {children}
          </div>
          <div className="lp-stage">{piece}</div>
        </div>
      </div>
    </section>
  );
}

/** Os oito eventos, lidos do produto (a mesma lista da tela de webhooks). */
function EventList() {
  const events = EVENT_GROUPS.flatMap((g) => g.events);
  return (
    <div className="lp-events">
      <h3>{events.length} eventos</h3>
      <ul>
        {events.map((e) => (
          <li key={e.key}><code>{e.key}</code><span>{e.label}</span></li>
        ))}
      </ul>
    </div>
  );
}

/** O caminho de uma venda, em cinco capítulos: cobrar, entregar, dividir, sacar, avisar. */
export function Chapters() {
  return (
    <>
      <ChapterBlock id="checkout" n={1} data={CHAPTERS.checkout} piece={<CheckoutPiece />} />
      <ChapterBlock id="membros" n={2} data={CHAPTERS.members} piece={<MembersPiece />} />
      <ChapterBlock id="divisao" n={3} data={CHAPTERS.split} piece={<SplitPiece />} />
      <ChapterBlock id="saque" n={4} data={CHAPTERS.payout} piece={<PayoutPiece />} />
      <ChapterBlock id="integracoes" n={5} data={CHAPTERS.hooks} piece={<><CodePanel /><EventList /></>}>
        <p className="lp-more"><Link to="/documentacao" className="lp-link">Ler a documentação</Link></p>
      </ChapterBlock>
    </>
  );
}
