import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCopy, Copy, ExternalLink, MapPin, PackageCheck, PencilLine, Truck, XCircle, Trophy } from "lucide-react";
import { toast } from "sonner";
import { useConfirm, useReason } from "@/components/seller-ui/confirm";
import { copyText } from "@/components/seller-ui/copy";
import {
  AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, StatusBadge, count, useLastValue, type RowMenuItem,
} from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { AddressDialog } from "./AddressDialog";
import { TrackingDialog } from "./TrackingDialog";
import { DETAIL_KEY, callRpc, setClaim, useRefreshRewards } from "./rewardsApi";
import {
  MESSAGE_MAX, STATUS_INFO, STEP_LABEL, accountStatusInfo, claimRef, dateLabel, fullAddress, historyEntry, labelText, mapsUrl, noteProblem,
  parseClaimDetail, revenueVsGoal, sellerLabel, shortDate, stepsFor, waitLabel, type ClaimDetail, type StepKind,
} from "./rewardsModel";

/** Ficha do pedido: para onde vai, o rastreio, quem pediu, o que o seller lê e o histórico; a ação da etapa no rodapé. */
export function ClaimSheet({ id, onClose, onOpen }: { id: string | null; onClose: () => void; onOpen: (id: string) => void }) {
  const shown = useLastValue(id);
  const refresh = useRefreshRewards();
  const { ask: askConfirm, dialog: confirmDialog } = useConfirm();
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const [serverError, setServerError] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);
  const [address, setAddress] = useState(false);
  const [note, setNote] = useState("");
  const [noteTouched, setNoteTouched] = useState(false);

  useEffect(() => { setServerError(null); setNote(""); setNoteTouched(false); setTracking(false); setAddress(false); }, [shown]);

  const q = useQuery({
    queryKey: [...DETAIL_KEY, shown],
    enabled: !!shown,
    queryFn: async () => parseClaimDetail(await callRpc("get_admin_reward_claim_detail", { _id: shown })),
  });
  const c: ClaimDetail | undefined = q.data && q.data.id === shown ? q.data : undefined;

  const move = useMutation({
    mutationFn: (a: { status: string; message?: string; ok: string }) => setClaim({ id: shown as string, status: a.status, message: a.message }),
    onSuccess: (_d, a) => { toast.success(a.ok); refresh(); },
    onError: (e) => setServerError(friendlyError(e, "Não foi possível atualizar o pedido. Nada mudou.")),
  });
  const addNote = useMutation({
    mutationFn: () => callRpc("admin_add_reward_claim_note", { _id: shown, _note: note.trim() }),
    onSuccess: () => { toast.success("Anotação salva."); setNote(""); setNoteTouched(false); refresh(); },
    onError: (e) => setServerError(friendlyError(e, "Não foi possível salvar a anotação.")),
  });

  if (!shown) return null;

  const run = async (step: StepKind) => {
    if (!c) return;
    setServerError(null);
    if (step === "ship") { setTracking(true); return; }
    if (step === "prepare") { move.mutate({ status: "preparing", ok: "Pedido em preparo. O seller foi avisado." }); return; }
    if (step === "deliver" || step === "handover") {
      const handover = step === "handover";
      const ok = await askConfirm({
        title: handover ? "Marcar como entregue sem postagem?" : "Marcar como entregue?", tone: "default", icon: <Trophy className="h-5 w-5" />,
        confirmLabel: "Marcar como entregue",
        description: handover
          ? "Para peça que não viaja (acesso a grupo, entrega em mãos). Nenhum código de rastreio é pedido. O seller recebe o aviso de entrega e o pedido fica encerrado. Não dá para voltar atrás."
          : "O seller recebe o aviso de entrega e o pedido fica encerrado. Não dá para voltar atrás.",
      });
      if (ok) move.mutate({ status: "delivered", ok: "Pedido entregue. O seller foi avisado." });
      return;
    }
    if (step === "cancel") {
      const reason = await askReason({
        title: "Cancelar o pedido", label: "Motivo do cancelamento", minLength: 5, confirmLabel: "Cancelar pedido", tone: "danger",
        description: c.status === "shipped"
          ? "A peça já foi postada: cancelar aqui não interrompe a entrega. O seller recebe o motivo na notificação e em Premiações. Dá para reabrir depois."
          : "O seller recebe o motivo na notificação e na página de Premiações. Dá para reabrir depois.",
      });
      if (reason) move.mutate({ status: "cancelled", message: reason, ok: "Pedido cancelado. O seller foi avisado do motivo." });
      return;
    }
    const ok = await askConfirm({ title: "Reabrir o pedido?", tone: "default", confirmLabel: "Reabrir pedido",
      description: "Ele volta para Aguardando e o motivo do cancelamento é apagado. O seller é avisado." });
    if (ok) move.mutate({ status: "pending", ok: "Pedido reaberto. O seller foi avisado." });
  };

  const busy = move.isPending;
  const steps = c ? stepsFor(c.status) : [];
  const primary = steps.find((s) => s !== "cancel" && s !== "handover");
  const addr = c ? fullAddress(c) : "";
  const trackUrl = c?.tracking_url ? safeNavigationUrl(c.tracking_url) : null;
  const noteError = noteTouched ? noteProblem(note) : null;
  const canFixAddress = c?.status === "pending" || c?.status === "preparing";

  const menu: RowMenuItem[] = c ? [
    ...(steps.includes("handover") ? [{ label: STEP_LABEL.handover, icon: PackageCheck, disabled: busy, onSelect: () => void run("handover") }] : []),
    ...(canFixAddress ? [{ label: "Corrigir endereço", icon: PencilLine, onSelect: () => { setServerError(null); setAddress(true); } }] : []),
    ...(c.status === "shipped" ? [{ label: "Corrigir rastreio", icon: Truck, onSelect: () => { setServerError(null); setTracking(true); } }] : []),
    { label: "Ver no mapa", icon: MapPin, separatorBefore: steps.length > 1 || canFixAddress || c.status === "shipped", onSelect: () => { window.open(mapsUrl(addr), "_blank", "noopener,noreferrer"); } },
    ...(trackUrl ? [{ label: "Abrir o rastreio", icon: ExternalLink, onSelect: () => { window.open(trackUrl, "_blank", "noopener,noreferrer"); } }] : []),
    { label: "Copiar código do pedido", icon: Copy, onSelect: () => { void copyText(claimRef(c.id), "Código copiado"); } },
    ...(steps.includes("cancel") ? [{ label: STEP_LABEL.cancel, icon: XCircle, danger: true, separatorBefore: true, disabled: busy, onSelect: () => void run("cancel") }] : []),
  ] : [];

  const goal = c ? revenueVsGoal(c.seller.revenue, c.tier_value) : null;
  const acct = c ? accountStatusInfo(c.seller.account_status) : null;

  return (
    <>
      <DetailSheet open={!!id} onClose={onClose} title={c?.tier_label ?? "Pedido de premiação"}
        subtitle={c ? `${sellerLabel(c.seller)}, pedido em ${dateLabel(c.created_at)}` : q.isError ? "Não foi possível abrir" : "Carregando"}
        badge={c ? STATUS_INFO[c.status] : null}
        menu={c ? <RowMenu items={menu} label="Mais ações do pedido" /> : undefined}
        footer={c ? (
          <>
            <AdminButton icon={ClipboardCopy} onClick={() => { void copyText(labelText(c), "Dados de envio copiados"); }}>Copiar para a etiqueta</AdminButton>
            {primary && <AdminButton variant="primary" busy={busy && primary !== "ship"} disabled={busy} icon={primary === "deliver" ? CheckCircle2 : undefined} onClick={() => void run(primary)}>{STEP_LABEL[primary]}</AdminButton>}
          </>
        ) : undefined}>
        {!c && q.isError ? (
          <div className="apr-gap"><ErrorState title="Não foi possível carregar o pedido." text={friendlyError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
        ) : !c ? (
          <div className="apr-gap"><SkeletonRows rows={4} label="Carregando o pedido" /></div>
        ) : (
          <>
            {serverError && <div className="apr-gap"><Notice tone="bad">{serverError}</Notice></div>}
            {q.isError && <div className="apr-gap"><Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível atualizar o pedido. A ficha é da última leitura.</Notice></div>}

            <SheetSection title="Entrega">
              <InfoList items={[
                { label: "Quem recebe", value: c.recipient_name, strong: true },
                { label: "Telefone", value: c.phone, copy: c.phone },
                { label: "CPF ou CNPJ", value: c.document, copy: c.document, hidden: !c.document },
                { label: "Endereço", value: addr, copy: addr },
                { label: "Em preparo há", value: c.preparing_at ? waitLabel(c.preparing_at) : null, hidden: c.status !== "preparing" || !c.preparing_at },
                { label: "Entregue em", value: c.delivered_at ? shortDate(c.delivered_at) : null, hidden: !c.delivered_at },
              ]} />
            </SheetSection>

            {(c.tracking_code || c.status === "shipped") && (
              <SheetSection title="Rastreio">
                <InfoList items={[
                  { label: "Transportadora", value: c.tracking_carrier, hidden: !c.tracking_carrier },
                  { label: "Código", value: c.tracking_code ?? "Sem código", copy: c.tracking_code },
                  { label: "Link", value: trackUrl ? <a className="au-link" href={trackUrl} target="_blank" rel="noopener noreferrer">Rastrear a entrega</a> : null, hidden: !trackUrl },
                ]} />
              </SheetSection>
            )}

            <SheetSection title="Seller">
              <InfoList items={[
                { label: "Nome", value: sellerLabel(c.seller) },
                { label: "E-mail", value: c.seller.email, copy: c.seller.email, hidden: !c.seller.email || !c.seller.name },
                { label: "Faturamento líquido", value: goal?.text, tone: goal?.below ? "warn" : undefined },
                { label: "Meta", value: goal?.below ? "Abaixo da meta agora: houve reembolso ou chargeback depois do pedido" : "Meta batida", tone: goal?.below ? "warn" : "good" },
                { label: "Vendas concluídas", value: count(c.seller.sales) },
                { label: "Cadastro", value: acct ? <StatusBadge tone={acct.tone}>{acct.label}</StatusBadge> : null },
              ]} />
              {c.other_claims.length > 0 && (
                <>
                  <p className="apr-sub">Outros pedidos do seller</p>
                  <ul className="apr-list">
                    {c.other_claims.map((o) => (
                      <li key={o.id}>
                        <button type="button" onClick={() => onOpen(o.id)} aria-label={`Abrir o pedido ${o.tier_label}`}>
                          <span className="apr-list-main">{o.tier_label}</span>
                          <StatusBadge tone={STATUS_INFO[o.status].tone}>{STATUS_INFO[o.status].label}</StatusBadge>
                          <span className="apr-list-date">{shortDate(o.created_at)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </SheetSection>

            {c.message && (
              <SheetSection title={c.status === "cancelled" ? "Motivo do cancelamento" : "Mensagem para o seller"}
                description={`O seller lê isto na página de Premiações${c.status === "cancelled" ? " e na notificação" : ""}.`}>
                <p className="apr-text">{c.message}</p>
              </SheetSection>
            )}

            <SheetSection title="Anotação interna" description="Só a equipe vê. O seller não recebe nada.">
              <label htmlFor="claim-note" className="au-sr">Anotação interna</label>
              <textarea id="claim-note" className="vp-field apr-note" rows={2} maxLength={MESSAGE_MAX} placeholder="Ex.: o seller pediu para ligar antes de postar" value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={noteError ? true : undefined} />
              {noteError && <p role="alert" className="apr-error">{noteError}</p>}
              <div className="apr-note-acts">
                <AdminButton size="sm" busy={addNote.isPending} onClick={() => { setNoteTouched(true); setServerError(null); if (!noteProblem(note)) addNote.mutate(); }}>{addNote.isPending ? "Salvando" : "Salvar anotação"}</AdminButton>
              </div>
            </SheetSection>

            <SheetSection title="Histórico">
              {c.history.length === 0 ? <p className="apr-none">Ainda não há registros da equipe neste pedido.</p> : (
                <ol className="apr-log">
                  {c.history.map((h, i) => {
                    const e = historyEntry(h);
                    return (
                      <li key={`${h.at}-${i}`} data-internal={e.internal ? "true" : undefined}>
                        <b>{e.title}{e.internal && <span className="apr-tag">só a equipe vê</span>}</b>
                        <span>{dateLabel(h.at)}{h.by ? `, ${h.by}` : ""}</span>
                        {e.text && <p>{e.text}</p>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </SheetSection>
          </>
        )}
        {confirmDialog}
        {reasonDialog}
      </DetailSheet>
      {c && <TrackingDialog claim={c} open={tracking} onClose={() => setTracking(false)} onDone={refresh} />}
      {c && <AddressDialog claim={c} open={address} onClose={() => setAddress(false)} onDone={refresh} />}
    </>
  );
}
