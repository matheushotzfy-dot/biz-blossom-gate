import { useState } from "react";
import { Copy, UserRound } from "lucide-react";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, count, useLastValue,
  type InfoItem, type RowMenuItem,
} from "@/features/admin-ui";
import { KycDocViewer } from "@/features/kyc/KycDocViewer";
import {
  ACCOUNT_STATUS_LABEL, KYC_DOC_LABEL, SUBMISSION_STATUS_LABEL, duplicateGroups, formatDocNumber, formatPhone, missingTypes,
  reviewOpenError, waitingLabel, type QueueItem,
} from "@/features/kyc/kycReviewModel";
import { useKycReview, type KycReviewData } from "@/features/kyc/useKycReview";
import { ApproveDialog, RejectDialog, type DecisionTarget } from "./KycDecisionDialogs";
import { attemptLabel, checklist, dateTime, toneOf } from "./kycAdmin";
import { useCurrentManager, useSignupInfo, type ApproveResult } from "./kycAdminApi";
import type { ManagerOption } from "./kycAdmin";
import "./adminKyc.css";

export interface DecisionResult {
  kind: "approved" | "rejected";
  sellerId: string;
  name: string;
  /** Com quem a conta ficou (só na aprovação). */
  managerText?: string | null;
  next: QueueItem | null;
}

const SUB_TONE: Record<string, "warn" | "good" | "bad" | "neutral"> = { pending: "warn", approved: "good", rejected: "bad", superseded: "neutral" };
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/**
 * Ficha de análise de uma verificação: documentos, cadastro para comparar e envios; decisão no rodapé.
 * Depois de decidir a ficha mostra o resultado e oferece a próxima da fila (não abre sozinha: abrir a ficha grava
 * na auditoria uma leitura do documento completo).
 */
export function KycReviewSheet({ sellerId, seed, result, onClose, onOpenSeller, onDecided, onNext, onStale }: {
  sellerId: string | null;
  seed: QueueItem | null;
  result: DecisionResult | null;
  onClose: () => void;
  onOpenSeller: (id: string) => void;
  onDecided: (kind: "approved" | "rejected", info: { sellerId: string; name: string; approve?: ApproveResult & { option: ManagerOption | undefined } }) => void;
  onNext: (item: QueueItem) => void;
  /** A decisão foi recusada porque a conta já não está em análise: relê a fila. */
  onStale?: () => void;
}) {
  const id = useLastValue(sellerId);
  const q = useKycReview(result ? null : sellerId);
  const live = q.data && (!q.data.seller.userId || q.data.seller.userId === sellerId) ? q.data : null;
  const lastShown = useLastValue(live);
  const r: KycReviewData | null = sellerId ? live : lastShown;
  const seedShown = useLastValue(seed);
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const shownResult = useLastValue(result);
  const res = sellerId ? result : shownResult;

  if (!id) return null;

  const s = r?.seller;
  const name = res?.name ?? s?.fullName ?? s?.nickname ?? s?.email ?? seedShown?.name ?? "Verificação";
  const status = s?.status ?? seedShown?.status ?? "pending";
  const docType = s?.documentType ?? seedShown?.documentType ?? "cpf";
  const target: DecisionTarget = { id, name, status, docType };
  const close = () => { if (!deciding) onClose(); };

  const menu: RowMenuItem[] = [
    { label: "Abrir a ficha do seller", icon: UserRound, onSelect: () => onOpenSeller(id) },
    { label: "Copiar ID da conta", icon: Copy, onSelect: () => { void copyText(id, "ID copiado"); } },
    ...(s?.email ?? seedShown?.email ? [{ label: "Copiar e-mail", icon: Copy, onSelect: () => { void copyText((s?.email ?? seedShown?.email) as string, "E-mail copiado"); } }] : []),
  ];

  let body;
  let footer;
  if (res) {
    body = <Result res={res} />;
    footer = (
      <>
        <AdminButton onClick={onClose}>Fechar</AdminButton>
        {res.next && <AdminButton variant="primary" onClick={() => onNext(res.next as QueueItem)}>Analisar a próxima</AdminButton>}
      </>
    );
  } else if (q.isError && !r) {
    const e = reviewOpenError(q.error);
    body = <div style={{ paddingTop: 20 }}><ErrorState title="Não foi possível abrir esta verificação." text={e.text} onRetry={e.retry ? () => void q.refetch() : undefined} retrying={q.isFetching} /></div>;
  } else if (!r) {
    body = <div style={{ paddingTop: 20 }}><SkeletonRows rows={6} label="Abrindo a verificação" /></div>;
  } else {
    const missing = missingTypes(r);
    const unseen = r.documents.filter((d) => r.required.includes(d.type) && !r.urls[d.path]);
    const decidable = r.seller.status === "pending_review";
    const blockers = [missing.length > 0, unseen.length > 0, !r.canApprove].some(Boolean);
    body = <Review r={r} missing={missing} unseen={unseen} decidable={decidable} onResign={() => void q.resign()} resigning={q.resigning} />;
    footer = decidable ? (
      <>
        <AdminButton variant="danger" disabled={!r.canReject} onClick={() => setDeciding("reject")}>Reprovar</AdminButton>
        <AdminButton variant="primary" disabled={blockers} onClick={() => setDeciding("approve")}>Aprovar verificação</AdminButton>
      </>
    ) : (
      <AdminButton onClick={() => onOpenSeller(id)}>Abrir a ficha do seller</AdminButton>
    );
  }

  // A espera já aparece em destaque no corpo: o subtítulo fica só com o e-mail.
  const subtitle = res ? undefined : (s?.email ?? seedShown?.email ?? undefined);

  return (
    <>
      <DetailSheet open={!!sellerId} onClose={close} wide title={name} subtitle={subtitle}
        badge={res ? null : { tone: toneOf(status), label: ACCOUNT_STATUS_LABEL[status] ?? status }}
        menu={<RowMenu label="Mais ações da verificação" items={menu} />} footer={footer}>
        {body}
      </DetailSheet>
      <ApproveDialog target={deciding === "approve" ? target : null} onClose={() => setDeciding(null)}
        onApproved={(a) => { setDeciding(null); onDecided("approved", { sellerId: id, name, approve: a }); }} onStale={onStale} />
      <RejectDialog target={deciding === "reject" ? target : null} onClose={() => setDeciding(null)}
        onRejected={() => { setDeciding(null); onDecided("rejected", { sellerId: id, name }); }} onStale={onStale} />
    </>
  );
}

/* ───────────── Corpo da ficha ───────────── */

function Review({ r, missing, unseen, decidable, onResign, resigning }: {
  r: KycReviewData; missing: string[]; unseen: unknown[]; decidable: boolean; onResign: () => void; resigning: boolean;
}) {
  const s = r.seller;
  const manager = useCurrentManager(s.userId || null);
  const signup = useSignupInfo(s.userId || null);
  const latest = r.submissions[0] ?? null;
  const tries = r.submissions.filter((x) => x.status !== "superseded").length;
  const dups = duplicateGroups(r.documents);
  const docLabel = s.documentType === "cnpj" ? "CNPJ" : "CPF";
  const doc = formatDocNumber(s.documentType, s.documentNumber);
  const present = r.documents.filter((d) => r.required.includes(d.type)).length;

  const address = [
    [s.address.street, s.address.number].filter(Boolean).join(", "),
    s.address.complement, s.address.neighborhood,
    [s.address.city, s.address.state].filter(Boolean).join("/"), s.address.zip,
  ].filter(Boolean).join(", ");

  const data: InfoItem[] = [
    { label: "Nome completo", value: s.fullName ?? "Não informado", copy: s.fullName },
    { label: docLabel, value: doc ?? "Não informado", copy: doc ? (s.documentNumber ?? "").replace(/\D/g, "") : null },
    { label: "Razão social", value: s.companyName ?? "Não informada", hidden: s.documentType !== "cnpj" },
    { label: "Apelido", value: s.nickname, hidden: !s.nickname },
    { label: "E-mail", value: s.email ?? "Não informado", copy: s.email },
    { label: "Telefone", value: formatPhone(s.phone) ?? "Não informado" },
    { label: "Endereço", value: address || "Não informado" },
    { label: "Conta criada", value: dateTime(s.createdAt) ?? "Não registrada" },
    { label: "Último acesso", value: dateTime(s.lastLoginAt) ?? "Nunca entrou" },
    { label: "Gerente atual", value: manager.isPending ? "Conferindo" : manager.isError ? "Não foi possível conferir" : manager.data?.name ?? "Nenhum", tone: manager.isError ? "warn" : undefined },
    { label: "Segmento declarado", value: signup.data?.segment, hidden: !signup.data?.segment },
    { label: "Faturamento declarado", value: signup.data?.revenue ? `${signup.data.revenue} por mês` : null, hidden: !signup.data?.revenue },
  ];

  const statusText = s.status === "pending" ? "O seller ainda não enviou os documentos para análise. A decisão fica liberada quando ele enviar."
    : s.status === "approved" ? "Conta já aprovada."
      : s.status === "rejected" ? `${s.rejectionReason ? `Motivo da reprovação: ${s.rejectionReason.replace(/[.!?\s]+$/, "")}. ` : ""}Falta o seller trocar os documentos e enviar de novo.`
        : s.status === "blocked" ? "Conta bloqueada. A verificação não está em análise." : "A verificação não está em análise.";

  return (
    <>
      {decidable && latest?.submittedAt && (
        <div className="au-sheet-hero">
          <div><p>Na fila</p><b>{waitingLabel(latest.submittedAt).replace(/^há /, "")}</b></div>
          <p>Enviado em {dateTime(latest.submittedAt)}{attemptLabel(tries) ? `, ${attemptLabel(tries)}` : ""}</p>
        </div>
      )}
      <div className="ak-notices">
        {!decidable && <Notice tone={s.status === "rejected" || s.status === "blocked" ? "bad" : "info"}>{statusText}</Notice>}
        {s.status === "rejected" && r.documents.length > 0 && <Notice tone="info">Os documentos abaixo são os que estão na pasta agora. Podem já ser arquivos novos, ainda não enviados para análise.</Notice>}
        {missing.length > 0 && <Notice tone="bad">Falta: {missing.map((t) => lower(KYC_DOC_LABEL[t as keyof typeof KYC_DOC_LABEL])).join(", ")}. {decidable ? "Aprovar fica liberado com todos os documentos." : ""}</Notice>}
        {unseen.length > 0 && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: onResign, busy: resigning }}>Não foi possível abrir {unseen.length === 1 ? "um dos documentos" : `${count(unseen.length)} documentos`}.{decidable ? " Aprovar fica travado até eles abrirem." : ""}</Notice>}
        {dups.map((g) => <Notice key={g.join("-")} tone="warn">O mesmo arquivo foi enviado como {g.map((t) => lower(KYC_DOC_LABEL[t])).join(" e ")}. Confira antes de aprovar.</Notice>)}
        {decidable && (!r.canApprove || !r.canReject) && <Notice tone="warn">Sua conta não tem permissão para {!r.canApprove && !r.canReject ? "decidir" : !r.canApprove ? "aprovar" : "reprovar"} esta verificação.</Notice>}
        {decidable && (
          <Notice tone="info" details={<ul className="ak-check">{checklist(r.required).map((c) => <li key={c}>{c}</li>)}</ul>}>
            Compare as fotos com o cadastro antes de decidir.
          </Notice>
        )}
      </div>

      <SheetSection title="Documentos" description={`${count(present)} de ${count(r.required.length)} enviados. Abra um documento para ampliar, girar e ver o original.`}>
        <KycDocViewer documents={r.documents} required={r.required} urls={r.urls} notices={false} />
      </SheetSection>

      <SheetSection title="Cadastro para comparar"><InfoList items={data} /></SheetSection>

      {r.submissions.length > 0 && (
        <SheetSection title="Envios">
          <ol className="ak-subs" aria-label="Envios para análise">
            {r.submissions.map((k) => (
              <li key={k.id}>
                <div className="ak-sub-head">
                  <b>{dateTime(k.submittedAt) ?? "Sem data"}</b>
                  <StatusBadge tone={SUB_TONE[k.status] ?? "neutral"}>{SUBMISSION_STATUS_LABEL[k.status] ?? k.status}</StatusBadge>
                </div>
                {k.reviewedAt && <p className="ak-sub-meta">{k.status === "approved" ? "Aprovado" : "Reprovado"} em {dateTime(k.reviewedAt)}{k.reviewer ? ` por ${k.reviewer}` : ""}</p>}
                {k.reason && <p className="ak-sub-reason">Motivo: {k.reason}</p>}
              </li>
            ))}
          </ol>
        </SheetSection>
      )}
    </>
  );
}

function Result({ res }: { res: DecisionResult }) {
  const approved = res.kind === "approved";
  return (
    <div className="ak-done">
      <Notice tone={approved ? "good" : "info"}>
        {approved ? `Verificação aprovada. ${res.name} foi avisado e já pode operar.` : `Verificação reprovada. ${res.name} recebeu o motivo e pode enviar de novo.`}
      </Notice>
      {approved && res.managerText && <p>{res.managerText}</p>}
      <div>
        <h3>Próxima da fila</h3>
        <p>{res.next ? `${res.next.name}, enviada ${waitingLabel(res.next.submittedAt ?? res.next.createdAt)}.` : "Não há outra verificação esperando nesta página da fila."}</p>
      </div>
    </div>
  );
}
