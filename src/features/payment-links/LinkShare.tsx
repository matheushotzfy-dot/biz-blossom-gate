import { useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ExternalLink, MessageCircle, Share2, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { CopyField, DialogBody, DialogFoot, DialogHead, dialogBox } from "@/components/seller-ui/form";
import { formatCurrency } from "@/lib/utils";
import { LINK_PAYMENTS_LIVE, publicLinkPath, publicLinkUrl, shareMessage } from "./linkModel";
import type { PaymentLink } from "./types";
import "./links.css";

export type SharableLink = Pick<PaymentLink, "title" | "amount" | "slug">;

/**
 * O link na mão: endereço para copiar, QR Code para mostrar na tela, WhatsApp, a folha de compartilhar do aparelho
 * (quando existe) e a página aberta numa aba. Usado no fim da criação e no menu "Compartilhar" da lista.
 */
export function LinkSharePanel({ link, onCopied, autoFocus }: { link: SharableLink; onCopied?: () => void; /** Põe o foco no botão de copiar ao aparecer. */ autoFocus?: boolean }) {
  const url = publicLinkUrl(link.slug);
  const text = shareMessage(link);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = async () => {
    try { await navigator.share({ title: link.title, text }); } catch { /* a pessoa fechou a folha de compartilhar */ }
  };
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-[13.5px] font-semibold text-foreground">Endereço do link</p>
        <CopyField label="Endereço do link" value={url} copyLabel="Copiar link" onCopied={onCopied} autoFocus={autoFocus} />
      </div>

      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="lk-qr self-center sm:self-auto"><QRCodeSVG value={url} size={124} title={`QR Code do link ${link.title}`} /></div>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] leading-relaxed text-muted-foreground">Envie o endereço por mensagem ou mostre o QR Code: a câmera do celular abre a página da cobrança.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className="vp-ghost !h-11" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" />WhatsApp</a>
            {canShare && <button type="button" className="vp-ghost !h-11" onClick={() => { void share(); }}><Share2 className="h-4 w-4" />Compartilhar</button>}
            <a className="vp-ghost !h-11" href={publicLinkPath(link.slug)} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Abrir a página</a>
          </div>
        </div>
      </div>

      {!LINK_PAYMENTS_LIVE && (
        <p className="lk-note" role="note">
          <TriangleAlert aria-hidden />
          <span>Os links ainda não recebem pagamentos. Quem abrir vê a cobrança com o aviso de pagamento indisponível, e nada é cobrado.</span>
        </p>
      )}
    </div>
  );
}

/** Resumo de uma linha: "Consultoria premium, R$ 450,00". */
export const linkHeadline = (link: SharableLink) => `${link.title}, ${formatCurrency(Number(link.amount))}`;

/** Folha "Compartilhar" aberta pelo menu da lista. `link` nulo = fechada (o último conteúdo fica até a animação acabar). */
export function LinkShareDialog({ link, onClose }: { link: SharableLink | null; onClose: () => void }) {
  const held = useRef(link);
  if (link) held.current = link;
  const shown = held.current;
  return (
    <Dialog open={!!link} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className={dialogBox("md")}>
        {shown && (
          <>
            <DialogHead icon={<Share2 className="h-5 w-5" />} title="Compartilhar o link" subtitle={linkHeadline(shown)} />
            <DialogBody><LinkSharePanel link={shown} /></DialogBody>
            <DialogFoot><button type="button" className="vp-cta !h-12 justify-center sm:min-w-[150px]" onClick={onClose}>Concluir</button></DialogFoot>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
