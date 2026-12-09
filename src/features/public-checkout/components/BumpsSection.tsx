import { Check, Package } from "lucide-react";
import { formatBRL } from "../pricing";
import type { CheckoutBump } from "../types";

/**
 * Ofertas do pedido (order bump). Cada uma é um cartão inteiro clicável: a faixa de cima diz o que o toque faz
 * ("Sim, quero adicionar" / "Adicionado ao pedido") e mostra o preço que entra no total.
 */
export function BumpsSection({ bumps, selected, onToggle }: { bumps: CheckoutBump[]; selected: Set<string>; onToggle: (id: string) => void }) {
  if (bumps.length === 0) return null;
  return (
    <section className="ck-card ck-card-bumps" aria-labelledby="ck-h-bumps">
      <div className="ck-card-head">
        <div>
          <h2 id="ck-h-bumps">Leve junto</h2>
          <p className="ck-card-sub">Opcional. Um toque adiciona ao mesmo pagamento.</p>
        </div>
      </div>
      <div className="ck-bumps">
        {bumps.map((bump) => {
          const checked = selected.has(bump.id);
          return (
            <label key={bump.id} className="ck-bump" data-checked={checked}>
              <input type="checkbox" checked={checked} onChange={() => onToggle(bump.id)} aria-label={`${bump.name}, mais ${formatBRL(bump.price)}`} />
              <span className="ck-bump-top" aria-hidden="true">
                <span className="ck-mark" data-shape="square"><Check size={14} strokeWidth={3} /></span>
                <span className="ck-bump-call">{checked ? "Adicionado ao pedido" : "Sim, quero adicionar"}</span>
                <span className="ck-bump-price ck-num">+ {formatBRL(bump.price)}</span>
              </span>
              <span className="ck-bump-body" aria-hidden="true">
                <span className="ck-bump-thumb">
                  {bump.imageUrl ? <img src={bump.imageUrl} alt="" loading="lazy" /> : <Package size={22} />}
                </span>
                <span className="ck-choice-body">
                  <span className="ck-choice-title">{bump.name}</span>
                  {bump.description && <span className="ck-choice-text ck-clamp">{bump.description}</span>}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
