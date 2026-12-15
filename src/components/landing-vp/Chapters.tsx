import type { ReactNode } from "react";
import { Award, BadgePercent, CheckCheck, Handshake, Repeat } from "lucide-react";
import { Link } from "react-router-dom";
import { EVENT_GROUPS } from "@/components/integrations/webhookMeta";
import { CHAPTERS } from "./landingData";
import { CodePanel } from "./CodePanel";
import { CheckoutPiece, MembersPiece, PayoutPiece, SplitPiece } from "./Pieces";

type Chapter = { title: string; lead: string; facts: readonly (readonly [string, string])[] };

/**
 * Um capítulo: número (a ordem é a de uma venda), título que diz o assunto, um parágrafo e as regras em lista.
 * Do outro lado, a peça do painel em perspectiva, com um cartão flutuando na frente (`float`), que repete um detalhe
 * da lista. Os capítulos alternam o lado da peça; a inclinação acompanha a rolagem (`data-depth`).
 */
function ChapterBlock({ id, n, data, piece, float, children }: { id: string; n: number; data: Chapter; piece: ReactNode; float?: ReactNode; children?: ReactNode }) {
  return (
    <section id={id} className="lp-chapter" data-side={n % 2 === 0 ? "left" : "right"} aria-labelledby={`${id}-t`}>
      <div className="lp-wrap">
        <div className="lp-chapter-grid">
          <div className="lp-chapter-text">
            <p className="lp-eyebrow">{["", "Cobrança", "Entrega do conteúdo", "Parcerias", "Gestão financeira", "Conexões"][n]}</p>
            <h2 id={`${id}-t`} className="lp-h2"><span className="lp-n" aria-hidden="true">{n}</span>{data.title}</h2>
            <p className="lp-body">{data.lead}</p>
            <dl className="lp-rows">
              {data.facts.map(([k, v]) => (
                <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
              ))}
            </dl>
            {children}
          </div>
          <div className="lp-stage" data-depth>
            <div className="lp-tilt">{piece}</div>
            {float}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Cartão pequeno que flutua na frente da peça. Decorativo: repete um fato da lista ao lado. */
function Float({ icon, title, note, dark }: { icon: ReactNode; title: string; note: string; dark?: boolean }) {
  return (
    <div className="lp-float lp-sh" data-dark={dark ? "" : undefined} aria-hidden="true">
      <span className="lp-float-icon">{icon}</span>
      <span><b>{title}</b><small>{note}</small></span>
    </div>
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
      <div className="lp-resource-nav">
        <div className="lp-wrap">
          <p>Da página de pagamento ao seu saldo.</p>
          <nav aria-label="Conheça os recursos">
            {[["checkout", "Checkout"], ["membros", "Área de membros"], ["divisao", "Divisão da venda"], ["saque", "Saldo e saque"], ["integracoes", "Integrações"]].map(([id, label], i) => (
              <a href={`#${id}`} key={id}><span aria-hidden="true">0{i + 1}</span>{label}<b aria-hidden="true">↗</b></a>
            ))}
          </nav>
        </div>
      </div>
      <ChapterBlock id="checkout" n={1} data={CHAPTERS.checkout} piece={<CheckoutPiece />}
        float={<Float icon={<BadgePercent />} title="Cupom BLACK20" note="20% de desconto, 38 de 100 usos" />} />
      <ChapterBlock id="membros" n={2} data={CHAPTERS.members} piece={<MembersPiece />}
        float={<Float icon={<Award />} title="Certificado emitido" note="Curso concluído" />} />
      <ChapterBlock id="divisao" n={3} data={CHAPTERS.split} piece={<SplitPiece />}
        float={<Float dark icon={<Handshake />} title="Convite aceito" note="Coprodutor com 30% do líquido" />} />
      <ChapterBlock id="saque" n={4} data={CHAPTERS.payout} piece={<PayoutPiece />}
        float={<Float icon={<Repeat />} title="Saque automático ligado" note="Quando o saldo chegar a R$ 5.000,00" />} />
      <ChapterBlock id="integracoes" n={5} data={CHAPTERS.hooks} piece={<CodePanel />}
        float={<Float icon={<CheckCheck />} title="Entregue, resposta 200" note="Tentativa 1 de 5" />}>
        <EventList />
        <p className="lp-more"><Link to="/documentacao" className="lp-link">Ler a documentação</Link></p>
      </ChapterBlock>
    </>
  );
}
