import { useMemo, useState } from "react";
import { Check, Layers, Search } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ProductOption { id: string; name: string; image?: string | null; price?: number | null; paused?: boolean }

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Miniatura do produto: a capa quando existe, senão a inicial num quadrado. */
export function ProductThumb({ product, className }: { product: Pick<ProductOption, "name" | "image">; className?: string }) {
  return (
    <span aria-hidden className={cn("cx-thumb", className)}>
      {product.image ? <img src={product.image} alt="" loading="lazy" decoding="async" /> : product.name.trim().charAt(0).toUpperCase() || "P"}
    </span>
  );
}

/**
 * Escolha de produto em lista: "Todos os produtos" primeiro, depois um por linha com capa, nome e preço.
 * Substitui a caixa de seleção comum, em que só aparecia o nome e era fácil errar entre produtos parecidos.
 * `value` é o id do produto ou "all".
 */
export function ProductPicker({ value, onChange, products, taken, label = "Produto", allHint = "Vale também para os que você criar depois.", allowAll = true, takenLabel = "Já tem conexão" }: {
  value: string;
  onChange: (value: string) => void;
  products: ProductOption[];
  /** Ids que já têm outra conexão ativa deste app ("all" quando há uma que cobre todos). */
  taken?: Set<string>;
  label?: string;
  allHint?: string;
  /** Sem a opção "Todos os produtos" (quando a escolha precisa ser de um produto só). */
  allowAll?: boolean;
  takenLabel?: string;
}) {
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const needle = norm(q.trim());
    return needle ? products.filter((p) => norm(p.name).includes(needle)) : products;
  }, [products, q]);
  const searchable = products.length > 5;

  return (
    <div className="cx-picker">
      {searchable && (
        <label className="cx-search">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto" aria-label="Buscar produto" autoComplete="off" />
        </label>
      )}
      <div role="radiogroup" aria-label={label} className="cx-list">
        {!q.trim() && allowAll && (
          <button type="button" role="radio" aria-checked={value === "all"} onClick={() => onChange("all")} className="cx-row">
            <span aria-hidden className="cx-thumb cx-thumb-all"><Layers className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0 flex-1">
              <span className="cx-row-name">Todos os produtos</span>
              <span className="cx-row-sub">{allHint}</span>
            </span>
            <span aria-hidden className="cx-radio"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
          </button>
        )}
        {list.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={value === p.id} onClick={() => onChange(p.id)} className="cx-row">
            <ProductThumb product={p} />
            <span className="min-w-0 flex-1">
              <span className="cx-row-name">{p.name}</span>
              <span className="cx-row-sub">
                {p.price != null ? brl(p.price) : "Produto"}
                {p.paused && <span className="cx-tag">Pausado</span>}
                {taken?.has(p.id) && <span className="cx-tag cx-tag-warn">{takenLabel}</span>}
              </span>
            </span>
            <span aria-hidden className="cx-radio"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
          </button>
        ))}
        {list.length === 0 && (
          <p className="px-4 py-6 text-center text-[14px] text-muted-foreground">
            {products.length === 0 ? (allowAll ? "Você ainda não tem produto. A conexão vale para todos os que criar." : "Nenhum produto disponível.") : "Nenhum produto com esse nome."}
          </p>
        )}
      </div>
    </div>
  );
}
