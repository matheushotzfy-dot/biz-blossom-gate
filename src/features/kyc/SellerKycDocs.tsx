import { Loader2, RefreshCw } from "lucide-react";
import { useInRouterContext, useSearchParams } from "react-router-dom";
import { KycDocViewer } from "./KycDocViewer";
import { SUBMISSION_STATUS_LABEL, missingTypes, reviewOpenError } from "./kycReviewModel";
import { useSellerKycDocs } from "./useKycReview";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

/**
 * Documentos atuais da verificação na ficha do seller (Sellers → Info & KYC), por `get_seller_kyc_documents`: o
 * documento vem mascarado, sem telefone nem endereço. Só monta quando a aba abre, porque abrir os documentos fica
 * registrado na auditoria (`kyc_docs_open`). A decisão completa (com o histórico) fica na aba Verificações, e
 * "Abrir análise" leva direto à ficha de lá (`?tab=kyc&verificacao=<id>`).
 */
export function SellerKycDocs({ sellerId }: { sellerId: string }) {
  const q = useSellerKycDocs(sellerId);
  const routed = useInRouterContext();

  if (q.isPending) return <p className="flex items-center gap-2 py-4 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando os documentos…</p>;
  if (q.isError || !q.data) {
    const e = reviewOpenError(q.error);
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 py-4 text-[13px] text-destructive">
        Não foi possível carregar os documentos. {e.text}
        {e.retry && <button type="button" className="inline-flex items-center gap-1 font-semibold underline" onClick={() => void q.refetch()}><RefreshCw className="h-3.5 w-3.5" />Tentar de novo</button>}
      </p>
    );
  }

  const r = q.data;
  const latest = r.submissions[0] ?? null;
  const missing = missingTypes(r);

  return (
    <section aria-label="Documentos da verificação" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-[14px] font-semibold text-foreground">
          Documentos da verificação
          {r.seller.documentMasked && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{r.seller.documentType === "cnpj" ? "CNPJ" : "CPF"} {r.seller.documentMasked}</span>}
        </h4>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
          {latest ? `Último envio em ${when(latest.submittedAt)}: ${(SUBMISSION_STATUS_LABEL[latest.status] ?? latest.status).toLowerCase()}` : "Nenhum envio para análise ainda"}
          {routed && <OpenAnalysis sellerId={sellerId} />}
        </p>
      </div>
      {r.documents.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">Nenhum documento enviado.</p>
      ) : (
        <>
          <KycDocViewer documents={r.documents} required={r.required} urls={r.urls} />
          {missing.length > 0 && <p className="text-[12.5px] text-warning">Ainda falta {missing.length === 1 ? "1 documento" : `${missing.length} documentos`} para o seller conseguir enviar para análise.</p>}
        </>
      )}
    </section>
  );
}

/** Leva à ficha da verificação na aba Verificações (fecha a ficha do seller, porque a aba troca). */
function OpenAnalysis({ sellerId }: { sellerId: string }) {
  const [, setParams] = useSearchParams();
  return <button type="button" className="au-link" onClick={() => setParams({ tab: "kyc", verificacao: sellerId })}>Abrir análise</button>;
}
