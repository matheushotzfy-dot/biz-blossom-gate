import { useEffect, useMemo, useState, type ReactNode } from "react";
import { UserCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useConfirm, useReason, type ConfirmOptions, type ReasonOptions } from "@/components/seller-ui/confirm";
import { copyText } from "@/components/seller-ui/copy";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DialogBody, DialogFoot, DialogHead, FieldHint, FieldLabel, dialogBox } from "@/components/seller-ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AdminButton, DetailSheet, ErrorState, Notice, RowMenu, SkeletonRows, Stat, StatRow, ViewTabs, count, money, useAdminShell, useLastValue,
  type RowMenuItem,
} from "@/features/admin-ui";
import { functionErrorMessage } from "@/lib/functionError";
import { friendlyError } from "@/lib/friendlyError";
import { useSeller360 } from "./Seller360Panel";
import { AccountPanel, HistoryPanel, MoneyPanel, RiskPanel, type SheetTools } from "./SellerSheetPanels";
import { useKycDecision } from "./useKycDecision";
import { useSensitiveConfirm } from "./useSensitiveConfirm";
import { accountStatus, isOpenDispute, managerChoiceText, type ManagerChoice } from "./sellersModel";
import { useEmailVerified, useManagers, useReloadSeller, useSellerDetail, useSellerProfile, useWithdrawalBlock, type SellerProfile } from "./useSellerRecord";
import "./sellerSheet.css";

type View = "account" | "money" | "risk" | "history";
const RISK_LABEL = { low: "Risco baixo", medium: "Risco médio", high: "Risco alto" } as const;

export interface SellerSheetProps {
  /** Conta aberta; `null` fecha a ficha. */
  userId: string | null;
  onClose: () => void;
  /** Bloco extra no topo da aba Conta (os Inativos mostram a inatividade aqui). */
  context?: (profile: SellerProfile) => ReactNode;
}

/**
 * A ficha do seller: a MESMA em Sellers, Ranking de sellers e Sellers inativos. Ficha lateral larga com os números
 * de cima, os avisos da conta e quatro assuntos (Conta, Dinheiro, Risco, Histórico). Toda ação perigosa pede motivo
 * e/ou a senha de novo; os popups abrem depois da ficha e por isso ficam por cima dela (mesma camada, ordem de abertura).
 * Depois de uma ação a ficha continua no assunto em que estava e só relê o que mudou.
 */
export function SellerSheet({ userId, onClose, context }: SellerSheetProps) {
  const id = useLastValue(userId);
  const [view, setView] = useState<View>("account");
  const [revealed, setRevealed] = useState<{ doc: string | null; pixKeys: { id: string; key_type: string; key_value: string; created_at?: string }[] } | null>(null);
  const [approving, setApproving] = useState(false);
  const [impersonating, setImpersonating] = useState(false);
  useEffect(() => { if (userId) { setView("account"); setRevealed(null); setApproving(false); } }, [userId]);

  const profile = useSellerProfile(id);
  const s360 = useSeller360(id);
  const detail = useSellerDetail(id);
  const email = useEmailVerified(id);
  const block = useWithdrawalBlock(id);
  const managers = useManagers(!!userId);
  const reload = useReloadSeller();
  const shell = useAdminShell();

  const { confirm: sensitive, dialog: sensitiveDialog } = useSensitiveConfirm();
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const { ask: askConfirm, dialog: confirmDialog } = useConfirm();

  const p = profile.data;
  const name = p?.full_name || p?.email || "Seller sem nome";
  const done = () => reload(id);
  const kyc = useKycDecision({ enabled: !!id, onDone: () => { setApproving(false); done(); } });

  const tools: SheetTools = useMemo(() => ({
    askReason: (o: ReasonOptions) => askReason(o), askConfirm: (o: ConfirmOptions) => askConfirm(o), sensitive, reload: done,
    navigate: shell.navigate, revealed, setRevealed,
  }), [askReason, askConfirm, sensitive, shell.navigate, revealed, id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!id) return null;

  /* ───── ações da conta ───── */
  const freeze = async (on: boolean) => {
    const reason = await askReason({
      title: on ? `Congelar o saldo de ${name}?` : `Descongelar o saldo de ${name}?`,
      description: on ? "Os saques ficam parados até você descongelar. O seller recebe uma notificação com o texto abaixo." : "Os saques voltam a ser liberados. O seller recebe uma notificação com o texto abaixo.",
      label: "Motivo (o seller lê este texto)", minLength: 5, confirmLabel: "Continuar", tone: on ? "danger" : "default",
    });
    if (!reason) return;
    sensitive(on ? "Congelar o saldo e parar os saques deste seller." : "Descongelar o saldo e liberar os saques deste seller.", async () => {
      const { error } = await supabase.rpc("admin_freeze_account", { _user_id: id, _freeze: on, _reason: reason.trim() });
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success(on ? "Saldo congelado. Os saques estão parados." : "Saldo descongelado.");
      done();
    });
  };

  const setBlock = async (on: boolean) => {
    const reason = await askReason({
      title: on ? "Bloquear os saques para análise?" : "Liberar os saques?",
      description: on ? "O saldo continua do seller, só não pode ser sacado enquanto você investiga." : "O seller volta a poder pedir saque.",
      label: "Motivo (fica na auditoria)", minLength: 5, maxLength: 1000, confirmLabel: on ? "Bloquear saques" : "Liberar saques", tone: on ? "danger" : "default",
    });
    if (!reason) return;
    const { error } = await supabase.rpc("set_seller_withdrawal_block", { _seller: id, _block: on, _reason: reason.trim() });
    if (error) { toast.error(friendlyError(error)); return; }
    toast.success(on ? "Saques bloqueados para análise. O saldo foi preservado." : "Bloqueio de saques removido.");
    void block.refetch(); done();
  };

  const setEmail = async (verified: boolean) => {
    const ok = await askConfirm({
      title: verified ? "Marcar o e-mail como verificado?" : "Remover a verificação do e-mail?",
      description: verified
        ? `${p?.email ?? "Este e-mail"} passa a contar como confirmado. Compras feitas com ele liberam o acesso ao conteúdo para esta conta.`
        : `${p?.email ?? "Este e-mail"} deixa de contar como confirmado e o seller pode perder o acesso a conteúdos entregues por e-mail.`,
      confirmLabel: verified ? "Marcar como verificado" : "Remover verificação", tone: verified ? "default" : "danger",
    });
    if (!ok) return;
    const { data, error } = await supabase.functions.invoke("admin-set-email-verified", { body: { targetUserId: id, action: "set", verified } });
    if (error || !data?.success) { toast.error(await functionErrorMessage(error, data, "Não foi possível alterar a verificação do e-mail.")); return; }
    toast.success(verified ? "E-mail marcado como verificado." : "Verificação de e-mail removida.");
    void email.refetch();
  };

  const classify = async (type: "white" | "black" | null) => {
    const ok = await askConfirm({
      title: type ? `Classificar como ${type === "white" ? "White" : "Black"}?` : "Remover a classificação?",
      description: "Marcação interna de risco: o seller não vê. Fica registrada na auditoria.",
      confirmLabel: type ? "Classificar" : "Remover classificação", tone: "default",
    });
    if (!ok) return;
    const { error } = await supabase.from("profiles").update({ seller_type: type }).eq("user_id", id);
    if (error) { toast.error(friendlyError(error, "Não foi possível classificar o seller.")); return; }
    const { logAdminAction } = await import("@/lib/auditLog");
    await logAdminAction("set_seller_type", "profile", id, { seller_type: type });
    toast.success(type ? `Seller classificado como ${type === "white" ? "White" : "Black"}.` : "Classificação removida.");
    done();
  };

  const ban = async () => {
    const reason = await askReason({
      title: `Banir ${name}?`,
      description: "A conta é bloqueada, o saldo congelado, os produtos e links de pagamento saem do ar, o login é barrado e as sessões abertas caem.",
      label: "Motivo (fica na auditoria)", placeholder: "Ex.: fraude confirmada nas vendas de outubro", minLength: 5, confirmLabel: "Continuar e banir", tone: "danger",
    });
    if (!reason) return;
    sensitive("Banir este seller.", async () => {
      const { data, error } = await supabase.rpc("admin_ban_seller", { _target: id, _reason: reason.trim() });
      if (error) { toast.error(friendlyError(error)); return; }
      const r = (data ?? {}) as { products?: number; payment_links?: number };
      toast.success(`Seller banido. ${count(r.products ?? 0)} ${r.products === 1 ? "produto saiu" : "produtos saíram"} do ar e ${count(r.payment_links ?? 0)} ${r.payment_links === 1 ? "link" : "links"}.`);
      done();
    });
  };

  const reject = async () => {
    const reason = await askReason({
      title: "Recusar o cadastro?", description: "O seller recebe este motivo na notificação e pode corrigir e reenviar os documentos.",
      label: "Motivo da recusa (o seller lê este texto)", placeholder: "Ex.: documento ilegível, foto cortada, nome diferente do cadastro", minLength: 5, maxLength: 500,
      confirmLabel: "Recusar cadastro", tone: "danger",
    });
    if (reason) await kyc.reject(id, reason);
  };

  const impersonate = () => sensitive("Você vai entrar no painel como este seller. Tudo fica registrado na auditoria.", async () => {
    setImpersonating(true);
    try {
      const { data, error } = await supabase.functions.invoke("admin-impersonate", { body: { targetUserId: id } });
      if (error || !data?.success) { toast.error(await functionErrorMessage(error, data, "Não foi possível entrar como este seller.")); return; }
      const { impersonation_token, target_email, target_name, target_user_id, expires_at } = data;
      if (!impersonation_token || !expires_at) { toast.error("A sessão como o seller não foi criada. Tente de novo."); return; }
      const origin = window.location.origin;
      const target = window.open(origin + "/impersonate-receiver", "_blank");
      if (!target) { toast.error("O navegador bloqueou a nova aba. Permita pop-ups para este site e tente de novo."); return; }
      let delivered = false;
      const onMessage = (event: MessageEvent) => {
        if (event.origin !== origin || event.source !== target || event.data?.type !== "IMPERSONATE_READY" || delivered) return;
        delivered = true;
        try { target.postMessage({ type: "IMPERSONATE_TOKENS", impersonation_token, target_email, target_name, target_user_id, expires_at }, origin); } catch { /* aba fechada */ }
        window.removeEventListener("message", onMessage);
      };
      window.addEventListener("message", onMessage);
      window.setTimeout(() => window.removeEventListener("message", onMessage), 15_000);
      toast.success(`Abrindo o painel como ${target_email || target_name || "o seller"}`);
    } catch {
      toast.error("Não foi possível entrar como este seller.");
    } finally {
      setImpersonating(false);
    }
  });

  /* ───── cabeçalho, menu e rodapé ───── */
  const status = p ? accountStatus(p.account_status) : null;
  const approved = p?.account_status === "approved";
  const pendingReview = p?.account_status === "pending" || p?.account_status === "pending_review";
  const frozen = p?.balance_frozen === true;
  const blocked = block.data?.active === true;
  // Na conta aprovada, congelar e entrar como o seller já estão no rodapé: o menu não repete.
  const menu: RowMenuItem[] = !p ? [] : [
    { label: "Copiar ID da conta", onSelect: () => { void copyText(id, "ID copiado"); } },
    { label: "Copiar e-mail", disabled: !p.email, onSelect: () => { void copyText(p.email ?? "", "E-mail copiado"); } },
    ...(approved ? [] : [
      { label: "Entrar como o seller", disabled: impersonating, onSelect: impersonate },
      { label: frozen ? "Descongelar saldo" : "Congelar saldo", separatorBefore: true, onSelect: () => void freeze(!frozen) },
    ]),
    { label: blocked ? "Liberar saques" : "Bloquear saques para análise", disabled: block.isError || block.isPending, separatorBefore: approved, onSelect: () => void setBlock(!blocked) },
    { label: email.data ? "Remover verificação do e-mail" : "Marcar e-mail como verificado", disabled: !email.isSuccess, onSelect: () => void setEmail(!email.data) },
    { label: "Classificar como White", disabled: p.seller_type === "white", separatorBefore: true, onSelect: () => void classify("white") },
    { label: "Classificar como Black", disabled: p.seller_type === "black", onSelect: () => void classify("black") },
    { label: "Remover classificação", disabled: !p.seller_type, onSelect: () => void classify(null) },
    ...(p.account_status !== "blocked" ? [{ label: "Banir a conta", danger: true, separatorBefore: true, onSelect: () => void ban() }] : []),
  ];

  const footer = !p ? null : approved ? (
    <>
      <AdminButton onClick={() => void freeze(!frozen)}>{frozen ? "Descongelar saldo" : "Congelar saldo"}</AdminButton>
      <AdminButton variant="primary" busy={impersonating} onClick={impersonate}>Entrar como o seller</AdminButton>
    </>
  ) : (
    <>
      {pendingReview && <AdminButton variant="danger" disabled={kyc.busy} onClick={() => void reject()}>Recusar cadastro</AdminButton>}
      <AdminButton variant="primary" busy={kyc.busy} onClick={() => setApproving(true)}>{p.account_status === "blocked" ? "Aprovar de novo" : "Aprovar cadastro"}</AdminButton>
    </>
  );

  const openDisputes = (detail.data?.disputes ?? []).filter((d) => isOpenDispute(d.status)).length;
  const v = s360.data;
  const dash = s360.isError ? "Indisponível" : "Carregando";

  return (
    <>
      <DetailSheet open={!!userId} onClose={onClose} wide
        title={profile.isError ? "Seller" : p ? name : "Carregando"}
        subtitle={p ? [p.full_name ? p.email : null, `conta criada em ${new Date(p.created_at).toLocaleDateString("pt-BR")}`].filter(Boolean).join(", ") : undefined}
        badge={status} menu={p ? <RowMenu items={menu} label="Mais ações da conta" /> : null} footer={footer}>
        {profile.isError ? (
          <div className="ss-gap-lg"><ErrorState title="Não foi possível abrir este seller." text={friendlyError(profile.error, "Tente de novo em instantes.")} onRetry={() => void profile.refetch()} retrying={profile.isFetching} /></div>
        ) : !p ? (
          <div className="ss-gap-lg"><SkeletonRows rows={6} label="Carregando a ficha do seller" /></div>
        ) : (
          <div className="ss-body">
            <div className="ss-notices">
              {p.account_status === "pending_review" && <Notice tone="warn">Cadastro esperando decisão: os documentos foram enviados para análise.</Notice>}
              {p.account_status === "pending" && <Notice tone="info">O seller ainda não enviou todos os documentos. Aprovar agora libera a conta sem a análise.</Notice>}
              {p.account_status === "rejected" && <Notice tone="bad">Cadastro recusado{p.kyc_rejection_reason ? `: ${p.kyc_rejection_reason}` : "."}</Notice>}
              {p.account_status === "blocked" && <Notice tone="bad">Conta bloqueada. O login está barrado e os produtos e links saíram do ar.</Notice>}
              {frozen && <Notice tone="warn" action={{ label: "Descongelar", onClick: () => void freeze(false) }}>Saldo congelado: os saques estão parados.</Notice>}
              {blocked && <Notice tone="warn" action={{ label: "Liberar saques", onClick: () => void setBlock(false) }}>Saques bloqueados para análise{block.data?.reason ? `: ${block.data.reason}` : "."}</Notice>}
              {block.isError && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void block.refetch() }}>Não foi possível conferir o bloqueio de saques.</Notice>}
              {v && v.chargeback_rate > 1 && <Notice tone="bad">Chargeback e MED em {v.chargeback_rate.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%, acima do limite de 1%.</Notice>}
            </div>

            <StatRow cols={4} label="Números da conta">
              <Stat label="Disponível para saque" value={v ? money(v.balance.available) : "—"} tone={v && v.balance.available < 0 ? "bad" : "neutral"}
                hint={v ? (v.balance.pending_withdrawals > 0 ? `${money(v.balance.pending_withdrawals)} em saques pendentes` : "Nenhum saque pendente") : dash} />
              <Stat label="Faturamento aprovado" value={v ? money(v.sales.approved_amount) : "—"} hint={v ? `${count(v.sales.approved_count)} ${v.sales.approved_count === 1 ? "venda" : "vendas"}` : dash} />
              <Stat label="Últimos 30 dias" value={v ? money(v.sales.last_30d_amount) : "—"} hint={v ? (v.sales.last_sale_at ? `Última venda em ${new Date(v.sales.last_sale_at).toLocaleDateString("pt-BR")}` : "Ainda sem venda") : dash} />
              <Stat label={v ? RISK_LABEL[v.risk_level] : "Risco"} value={v ? `${v.risk_score} de 100` : "—"} tone={v?.risk_level === "high" ? "bad" : v?.risk_level === "medium" ? "warn" : "neutral"}
                hint={v ? `Conta com ${count(v.account_age_days)} ${v.account_age_days === 1 ? "dia" : "dias"}` : dash} />
            </StatRow>
            {s360.isError && <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void s360.refetch() }}>Os números da conta não carregaram.</Notice>}

            <ViewTabs<View> label="Assuntos da ficha" value={view} onChange={setView} panelId="ss-panel" tabs={[
              { value: "account", label: "Conta" }, { value: "money", label: "Dinheiro" },
              { value: "risk", label: "Risco", count: openDisputes || undefined }, { value: "history", label: "Histórico" },
            ]} />
            <div id="ss-panel" role="tabpanel" aria-label={{ account: "Conta", money: "Dinheiro", risk: "Risco", history: "Histórico" }[view]}>
              {view === "account" && <AccountPanel profile={p} tools={tools} email={email} detail={detail} context={context?.(p)} />}
              {view === "money" && <MoneyPanel profile={p} tools={tools} detail={detail} s360={v ?? null} />}
              {view === "risk" && <RiskPanel profile={p} tools={tools} detail={detail} s360={v ?? null} />}
              {view === "history" && <HistoryPanel profile={p} tools={tools} detail={detail} />}
            </div>
          </div>
        )}
      </DetailSheet>
      {p && (
        <ApproveDialog open={approving} onClose={() => setApproving(false)} profile={p} managers={managers} busy={kyc.busy}
          onApprove={(choice, defaultName) => sensitive(
            `Aprovar o cadastro de ${name}, ${managerChoiceText(choice, defaultName, (mid) => managers.data?.list.find((m) => m.user_id === mid)?.name ?? "gerente escolhido")}.`,
            async () => { await kyc.approve(id, choice.kind === "manager" ? choice.id : choice.kind, defaultName); },
          )} />
      )}
      {reasonDialog}
      {confirmDialog}
      {sensitiveDialog}
    </>
  );
}

/* ───────────── Aprovar o cadastro, com a escolha de gerente explícita ───────────── */

function ApproveDialog({ open, onClose, profile, managers, busy, onApprove }: {
  open: boolean; onClose: () => void; profile: SellerProfile; busy: boolean;
  managers: ReturnType<typeof useManagers>;
  onApprove: (choice: ManagerChoice, defaultName: string | null) => void;
}) {
  const [value, setValue] = useState("default");
  useEffect(() => { if (open) setValue("default"); }, [open]);
  const m = managers.data;
  const choice: ManagerChoice = value === "default" ? { kind: "default" } : value === "none" ? { kind: "none" } : { kind: "manager", id: value };
  const blocked = profile.account_status === "blocked";
  const name = profile.full_name || profile.email || "este seller";
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={dialogBox("md")}>
        <DialogHead icon={<UserCheck className="h-5 w-5" />} title={blocked ? "Aprovar a conta bloqueada?" : "Aprovar o cadastro?"} subtitle={`${name} é avisado e passa a operar.`} />
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); onApprove(choice, m?.defaultName ?? null); }}>
          <DialogBody>
            <div className="space-y-5">
              <div>
                <FieldLabel htmlFor="ss-approve-manager">Gerente da carteira</FieldLabel>
                <Select value={value} onValueChange={setValue}>
                  <SelectTrigger id="ss-approve-manager" className="vp-r16 h-12" aria-label="Gerente da carteira"><SelectValue /></SelectTrigger>
                  <SelectContent collisionPadding={16}>
                    <SelectItem value="default">{m ? (m.defaultName ? `Gerente padrão: ${m.defaultName}` : "Gerente padrão (nenhum definido)") : "Gerente padrão"}</SelectItem>
                    <SelectItem value="none">Nenhum gerente</SelectItem>
                    {(m?.list ?? []).filter((x) => x.user_id !== m?.defaultId).map((x) => <SelectItem key={x.user_id} value={x.user_id}>{x.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <FieldHint>
                  {managers.isError ? "A lista de gerentes não carregou: só dá para escolher o padrão ou nenhum." :
                    value === "none" ? "A conta fica sem gerente e ninguém ganha comissão sobre ela." :
                      value === "default" ? (m?.defaultName ? `A conta entra na carteira de ${m.defaultName}.` : "Não há gerente padrão: a conta fica sem gerente.") :
                        "A conta entra na carteira deste gerente."}
                </FieldHint>
              </div>
              {blocked && (
                <Notice tone="warn">Aprovar libera o login, mas não desfaz o banimento: o saldo continua congelado e os produtos e links continuam fora do ar até você liberar.</Notice>
              )}
            </div>
          </DialogBody>
          <DialogFoot>
            <button type="button" className="vp-ghost !h-12 justify-center" onClick={onClose} disabled={busy}>Voltar</button>
            <button type="submit" className="vp-cta !h-12 justify-center sm:min-w-[190px]" disabled={busy}>{blocked ? "Aprovar de novo" : "Aprovar cadastro"}</button>
          </DialogFoot>
        </form>
      </DialogContent>
    </Dialog>
  );
}
