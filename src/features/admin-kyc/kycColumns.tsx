import { AdminButton, IdentityCell, StatusBadge, count, type Column } from "@/features/admin-ui";
import { ACCOUNT_STATUS_LABEL, waitingLabel, type QueueItem } from "@/features/kyc/kycReviewModel";
import { attemptLabel, day, toneOf } from "./kycAdmin";

/** "Enviado": o que importa em cada situação (espera, motivo da reprovação, data do envio). */
export function sentCell(r: QueueItem): { main: string; sub: string | null } {
  if (r.status === "pending_review") return { main: `Enviado ${waitingLabel(r.submittedAt ?? r.createdAt)}`, sub: day(r.submittedAt) };
  if (r.status === "pending") return { main: "Ainda não enviou", sub: day(r.createdAt) ? `Conta de ${day(r.createdAt)}` : null };
  if (r.status === "rejected") return { main: r.rejectionReason ?? "Esperando novo envio", sub: r.submittedAt ? `Último envio em ${day(r.submittedAt)}` : "Sem envio registrado" };
  return { main: r.submittedAt ? `Enviado em ${day(r.submittedAt)}` : "Sem envio registrado", sub: null };
}

export const isShort = (r: QueueItem) => r.uploaded < r.required;

export function kycColumns({ onAnalyze }: { onAnalyze: (r: QueueItem) => void }): Column<QueueItem>[] {
  return [
    { key: "seller", header: "Seller", cell: (r) => <IdentityCell primary={<span className="ak-fit" title={r.name}>{r.name}</span>} secondary={<span className="ak-fit" title={r.email ?? undefined}>{r.email ?? "Sem e-mail"}</span>} /> },
    {
      key: "doc", header: "Documento", tabular: true,
      cell: (r) => <IdentityCell primary={`${r.documentType === "cnpj" ? "CNPJ" : "CPF"} ${r.documentMasked ?? "não informado"}`}
        secondary={<span className="ak-files" data-short={isShort(r) ? "true" : undefined}>{count(r.uploaded)} de {count(r.required)} documentos</span>} />,
    },
    {
      key: "sent", header: "Enviado",
      cell: (r) => { const w = sentCell(r); return <IdentityCell primary={<span className={r.status === "rejected" ? "ak-clip" : undefined} title={w.main}>{w.main}</span>} secondary={w.sub} />; },
    },
    {
      key: "status", header: "Situação", card: "hide",
      cell: (r) => <IdentityCell primary={<StatusBadge tone={toneOf(r.status)}>{ACCOUNT_STATUS_LABEL[r.status] ?? r.status}</StatusBadge>} secondary={attemptLabel(r.attempts)} />,
    },
    {
      // Uma ação escrita, só na que espera decisão. As outras ações (ficha do seller, copiar) ficam no menu da ficha:
      // um menu por linha não cabia na tabela a partir de 820px.
      key: "act", header: "", align: "end",
      cell: (r) => (r.status === "pending_review" ? <AdminButton size="sm" onClick={() => onAnalyze(r)} aria-label={`Analisar ${r.name}`}>Analisar</AdminButton> : null),
    },
  ];
}

/** Linha de apoio da ficha do celular: situação e tentativa. */
export function kycCardMeta(r: QueueItem) {
  return (
    <>
      <StatusBadge tone={toneOf(r.status)}>{ACCOUNT_STATUS_LABEL[r.status] ?? r.status}</StatusBadge>
      {attemptLabel(r.attempts) && <span>{attemptLabel(r.attempts)}</span>}
    </>
  );
}
