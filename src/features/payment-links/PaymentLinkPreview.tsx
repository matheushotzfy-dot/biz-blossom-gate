import { Lock } from "lucide-react";
import { parseBRL } from "@/components/seller-ui/money";
import { formatCurrency } from "@/lib/utils";
import { LINK_PAYMENTS_LIVE, buyerMethodsText, expiryText, readableLinkUrl } from "./linkModel";
import type { PaymentLinkDraft } from "./types";

interface PaymentLinkPreviewProps {
  draft: PaymentLinkDraft;
  /** Endereço já normalizado. */
  slug: string;
  coverPreview: string | null;
  /** Pagamentos já registrados (edição): desconta das vagas, como a página pública faz. */
  usedCount?: number;
  /** Só para teste: a prévia de quando os links já recebem. */
  live?: boolean;
}

/**
 * "Como o comprador vê": um recibo com as mesmas informações que a página `/pl/:slug` lê hoje (capa, título,
 * descrição, total, formas aceitas, vagas). Instruções, boleto e página de retorno não aparecem lá, então não
 * aparecem aqui. É `aria-hidden` porque só repete o formulário.
 */
export function PaymentLinkPreview({ draft, slug, coverPreview, usedCount = 0, live = LINK_PAYMENTS_LIVE }: PaymentLinkPreviewProps) {
  const title = draft.title.trim();
  const description = draft.description.trim();
  const amount = parseBRL(draft.amount);
  const money = formatCurrency(amount);
  const maxUses = Number(draft.max_uses);
  const left = draft.max_uses && Number.isInteger(maxUses) && maxUses > 0 ? Math.max(maxUses - usedCount, 0) : null;
  const until = expiryText(draft.expires_at);

  return (
    <div aria-hidden="true" data-testid="link-preview">
      <p className="text-[13px] font-semibold text-muted-foreground">Como o comprador vê</p>

      <div className="lk-slip mt-3">
        <div className="lk-slip-part">
          <div className="flex items-center gap-3">
            <span className="lk-thumb">{coverPreview ? <img src={coverPreview} alt="" /> : (title[0] ?? "V").toUpperCase()}</span>
            <div className="min-w-0">
              <p className={`text-[15.5px] font-extrabold leading-tight tracking-[-0.02em] [overflow-wrap:anywhere] ${title ? "text-foreground" : "lk-ghost-text"}`}>{title || "Título da cobrança"}</p>
              <p className="mt-0.5 text-[12.5px] text-muted-foreground">Link de pagamento</p>
            </div>
          </div>
          {description && <p className="mt-3 line-clamp-4 whitespace-pre-line text-[13px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
        </div>

        <div className="lk-cut" />

        <div className="lk-slip-part">
          <p className="lk-line">
            <span className="min-w-0 truncate text-muted-foreground">{title || "Cobrança"}</span>
            <span className="lk-dots" />
            <span className="shrink-0 font-semibold tabular-nums text-foreground">{money}</span>
          </p>
          <div className="mt-3 flex items-baseline justify-between gap-3">
            <span className="text-[14px] font-bold text-foreground">Total</span>
            <span className={`text-[26px] font-extrabold leading-none tracking-[-0.04em] tabular-nums ${amount > 0 ? "text-foreground" : "lk-ghost-text"}`}>{money}</span>
          </div>
          <p className="mt-1.5 text-right text-[12.5px] text-muted-foreground">{buyerMethodsText(draft)}{left !== null ? `, ${left} ${left === 1 ? "vaga" : "vagas"}` : ""}</p>
          <div className="lk-pay mt-4" data-live={live}>
            {live ? `Pagar ${money}` : <><Lock className="h-4 w-4" />Pagamento indisponível</>}
          </div>
        </div>
      </div>

      <dl className="lk-facts mt-5">
        <dt>Endereço</dt>
        <dd>{readableLinkUrl(slug)}</dd>
        <dt>Validade</dt>
        <dd>{until ? `Até ${until}` : "Sem validade"}</dd>
      </dl>

      {!live && <p className="mt-4 text-[12.5px] leading-relaxed text-muted-foreground">Os links ainda não recebem pagamentos. Quem abrir vê a cobrança com o aviso de pagamento indisponível.</p>}
    </div>
  );
}
