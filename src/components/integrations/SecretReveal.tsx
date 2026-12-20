import { useCallback, useState } from "react";
import { AlertTriangle } from "lucide-react";
import "./integrations.css";

/**
 * Segredo que aparece uma única vez (chave de assinatura do webhook, chave secreta de API). Fechar sem ter copiado
 * pede uma segunda confirmação: depois disso o segredo não volta.
 *   const guard = useRevealGuard();
 *   <CopyField onCopied={guard.markCopied} … />
 *   onOpenChange={(o) => { if (!o) guard.request(close); }}
 */
export function useRevealGuard() {
  const [copied, setCopied] = useState(false);
  const [warn, setWarn] = useState(false);
  const markCopied = useCallback(() => { setCopied(true); setWarn(false); }, []);
  const reset = useCallback(() => { setCopied(false); setWarn(false); }, []);
  /** Fecha se já copiou ou se é a segunda tentativa; senão mostra o aviso e não fecha. */
  const request = (close: () => void) => {
    if (copied || warn) { close(); return; }
    setWarn(true);
  };
  return { copied, warn, markCopied, reset, request };
}

/** Aviso colado acima do rodapé quando a pessoa tenta fechar sem copiar. */
export function RevealWarning({ what }: { what: string }) {
  return (
    <p role="alert" className="ig-guard">
      <AlertTriangle aria-hidden />
      Você ainda não copiou {what}, e ela não aparece de novo. Copie agora ou feche mesmo assim.
    </p>
  );
}
