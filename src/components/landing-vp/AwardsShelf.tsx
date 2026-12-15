import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import bracelet from "@/assets/awards/venx-bracelet-10k.webp";
import p100 from "@/assets/awards/venx-plaque-100k.webp";
import p250 from "@/assets/awards/venx-plaque-250k.webp";
import p500 from "@/assets/awards/venx-plaque-500k.webp";
import p1m from "@/assets/awards/venx-plaque-1m.webp";
import p5m from "@/assets/awards/venx-plaque-5m.webp";
import p10m from "@/assets/awards/venx-plaque-10m.webp";
import { AWARD_MARKS } from "./landingData";

const PIECES = [
  { src: bracelet, name: "Kit de pulseiras", alt: "Kit de pulseiras, a primeira premiação" },
  { src: p100, name: "Placa", alt: "Placa de 100 mil em vendas" },
  { src: p250, name: "Placa", alt: "Placa de 250 mil em vendas" },
  { src: p500, name: "Placa", alt: "Placa de 500 mil em vendas" },
  { src: p1m, name: "Placa", alt: "Placa de 1 milhão em vendas" },
  { src: p5m, name: "Placa de prata", alt: "Placa de prata de 5 milhões em vendas" },
  { src: p10m, name: "Placa de ouro", alt: "Placa de ouro de 10 milhões em vendas" },
];

export function AwardsShelf() {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  const go = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const piece = el.querySelector<HTMLElement>(".lp-piece");
    const step = (piece?.offsetWidth ?? 320) * 2;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * step, behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <section id="premiacoes" className="lp-stagebg lp-awards" aria-labelledby="premiacoes-t">
      <div className="lp-wrap lp-awards-head">
        <div>
          <p className="lp-eyebrow">Sua trajetória, em peças</p>
          <h2 id="premiacoes-t" className="lp-h2">Premiações por faturamento</h2>
          <p className="lp-body">
            Sete peças, liberadas conforme o total de vendas pagas, pelo valor líquido. O resgate é pedido no painel,
            com o seu endereço, e o pedido aparece em cada etapa até a entrega.
          </p>
        </div>
        <div className="lp-awards-arrows">
          <button type="button" className="lp-arrow" onClick={() => go(-1)} disabled={edge.start} aria-label="Ver peças anteriores"><ChevronLeft /></button>
          <button type="button" className="lp-arrow" onClick={() => go(1)} disabled={edge.end} aria-label="Ver mais peças"><ChevronRight /></button>
        </div>
      </div>
      <div ref={ref} className="lp-shelf" onScroll={measure} tabIndex={0} role="region" aria-label="Peças de premiação por faturamento">
        {PIECES.map((p, i) => (
          <figure key={p.src} className="lp-piece">
            <img src={p.src} alt={p.alt} width={781} height={712} loading="lazy" decoding="async" draggable={false} />
            <figcaption><b>{AWARD_MARKS[i]}</b><span>{p.name}</span></figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
