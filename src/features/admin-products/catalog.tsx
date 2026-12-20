import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Package, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { IdentityCell, type Tone as KitTone } from "@/features/admin-ui";
import { fmtDateTime } from "@/features/admin-finance/format";
import type { Tx } from "@/features/admin-transactions/transactionsModel";
import { safeNavigationUrl } from "@/lib/safeUrl";
import type { Tone } from "@/features/admin-disputes/disputesModel";
import "./catalog.css";

/**
 * Peças comuns das telas de conteúdo do admin (Produtos, Ranking de produtos, Cursos e Cupons).
 * Só o que as quatro dividem; o resto mora na pasta de cada tela.
 */

/** Tom antigo dos modelos ("success", "warning"...) para o tom do kit ("good", "warn"...). */
export function kitTone(t: Tone): KitTone {
  switch (t) {
    case "success": return "good";
    case "warning": return "warn";
    case "destructive": return "bad";
    case "info": return "info";
    default: return "neutral";
  }
}

/** "1 venda" / "3 vendas", com o número no formato brasileiro. */
export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** Capa pequena: imagem quando há e carrega, senão o ícone. */
export function CoverThumb({ url, name, size = 36, icon: Icon = Package }: { url: string | null; name: string; size?: number; icon?: LucideIcon }) {
  const [broken, setBroken] = useState(false);
  const safe = url ? safeNavigationUrl(url) : null;
  return (
    <span className="cat-thumb" style={{ width: size, height: size }}>
      {safe && !broken
        ? <img src={safe} alt={`Capa de ${name}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <Icon aria-hidden />}
    </span>
  );
}

/**
 * Célula de item com capa: nome em cima, apoio embaixo. A coluna tem largura fixa (a tabela não pode rolar de lado),
 * então o nome quebra em até 2 linhas e o resto some com reticências; o nome inteiro continua no texto (o leitor de
 * tela lê tudo) e aparece no balão do mouse.
 */
export function ItemCell({ url, name, sub, icon }: { url: string | null; name: string; sub?: ReactNode; icon?: LucideIcon }) {
  return (
    <span className="cat-item" title={typeof sub === "string" ? `${name}\n${sub}` : name}>
      <CoverThumb url={url} name={name} icon={icon} />
      <IdentityCell primary={<span className="cat-name">{name}</span>} secondary={sub} />
    </span>
  );
}

/** Número de tabela à direita, com uma linha de apoio opcional. */
export function NumCell({ value, sub, tone }: { value: ReactNode; sub?: ReactNode; tone?: "bad" | "warn" | "soft" }) {
  return <span className="cat-num"><b data-tone={tone}>{value}</b>{sub && <small>{sub}</small>}</span>;
}

export interface LogEntry { id: string; title: string; created_at: string; admin_name: string | null; reason: string | null }

/** Histórico da equipe: o que foi feito, quando, por quem e o motivo. */
export function HistoryLog({ items, empty = "Nenhuma ação da equipe registrada." }: { items: LogEntry[]; empty?: string }) {
  if (items.length === 0) return <p className="cat-none">{empty}</p>;
  return (
    <ol className="cat-log">
      {items.map((h) => (
        <li key={h.id}>
          <b>{h.title}</b>
          <span>{fmtDateTime(h.created_at)}{h.admin_name ? `, ${h.admin_name}` : ""}</span>
          {h.reason && <p>{h.reason}</p>}
        </li>
      ))}
    </ol>
  );
}

/**
 * Página que ficou fora do alcance (o último item da página saiu depois de uma ação):
 * volta para a última página que existe, em vez de mostrar "nada por aqui".
 */
export function useClampPage(page: number, setPage: (p: number) => void, data: { total: number; items: unknown[] } | undefined, pageSize: number) {
  useEffect(() => {
    if (!data || page <= 1 || data.items.length > 0 || data.total <= 0) return;
    setPage(Math.max(1, Math.ceil(data.total / pageSize)));
  }, [data, page, pageSize, setPage]);
}

/** Uma venda inteira pelo id, para abrir a ficha da venda (`TransactionSheet`) a partir de outra ficha. */
export function useSaleRow(id: string | null) {
  return useQuery({
    queryKey: ["admin-catalog-sale", id],
    enabled: !!id,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("transactions").select("*").eq("id", id as string).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Tx | null;
    },
  });
}

/** Relê a lista a cada minuto com a aba visível: as tabelas destas telas não chegam por realtime. */
export const LIST_REFRESH_MS = 60_000;
