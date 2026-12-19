import { Check, Package } from "lucide-react";
import { formatBRL } from "../pricing";
import type { CheckoutBump } from "../types";

/**
 * Ofertas do pedido (order bump). Cada uma é um cartão inteiro clicável: em cima o que é (foto, nome, descrição),
 * embaixo a linha de ação, que diz o que o toque faz ("Sim, quero adicionar" / "Adicionado ao pedido") e o preço
 * que entra no total. A borda conta o estado: tracejada enquanto é opcional, sólida quando entra no pedido.
 * O que vai para o servidor é só o id da oferta (`selectedBumpIds`): o preço é recalculado lá.
 */
export function BumpsSection({ bumps, selected, onToggle, disabled = false }: { bumps: CheckoutBump[]; selected: Set<string>; onToggle: (id: string) => void; disabled?: boolean }) {
  if (bumps.length === 0) return null;
  return (
    <section className="ck-block" aria-labelledby="ck-h-bumps">
      <div className="ck-block-head">
        <h2 id="ck-h-bumps">Leve junto</h2>
        <p className="ck-sub">Opcional. Um toque adiciona ao mesmo pagamento.</p>
      </div>
      <div className="ck-bumps">
        {bumps.map((bump) => {
          const checked = selected.has(bump.id);
          return (
            <label key={bump.id} className="ck-bump" data-checked={checked}>
              <input type="checkbox" checked={checked} disabled={disabled} onChange={() => onToggle(bump.id)} aria-label={`${bump.name}, mais ${formatBRL(bump.price)}`} />
              <span className="ck-bump-info" aria-hidden="true">
                <span className="ck-bump-thumb">
                  {bump.imageUrl ? <img src={bump.imageUrl} alt="" loading="lazy" /> : <Package size={24} />}
                </span>
                <span className="ck-bump-text">
                  <span className="ck-bump-name">{bump.name}</span>
                  {bump.description && <span className="ck-bump-desc ck-clamp">{bump.description}</span>}
                </span>
              </span>
              <span className="ck-bump-act" aria-hidden="true">
                <span className="ck-box"><Check size={14} strokeWidth={3.5} /></span>
                <span className="ck-bump-call">{checked ? "Adicionado ao pedido" : "Sim, quero adicionar"}</span>
                <span className="ck-bump-price ck-num">+ {formatBRL(bump.price)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
