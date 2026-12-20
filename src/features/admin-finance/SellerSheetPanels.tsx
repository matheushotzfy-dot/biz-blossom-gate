import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { TablesInsert } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import type { ConfirmOptions, ReasonOptions } from "@/components/seller-ui/confirm";
import {
  AdminButton, DataTable, EmptyState, ErrorState, IdentityCell, InfoList, MoneyCell, Notice, RowActions, RowMenu, SheetSection, SkeletonRows, StatusBadge,
  count, money, percent, type Column, type InfoItem, type Tone,
} from "@/features/admin-ui";
import { AddBlacklistDialog, type BlacklistPreset } from "@/features/admin-antifraud/AddBlacklistDialog";
import { SellerCryptoCard } from "@/features/admin-crypto/SellerCryptoCard";
import { SellerReserveCard } from "@/features/admin-reserve/SellerReserveCard";
import { SellerDialog as SellerReleaseDialog } from "@/features/admin-settings/ReleasePanel";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { REASON_PRESETS, releaseLabel } from "@/features/admin-settings/settingsModel";
import { SellerNotesSection } from "@/features/admin-tools/SellerNotesSection";
import { statusInfo as disputeStatus, typeLabel as disputeTypeLabel } from "@/features/admin-disputes/disputesModel";
import { REFERRAL_OPTIONS, REVENUE_OPTIONS, SEGMENT_OPTIONS } from "@/features/auth/authModel";
import { SellerKycDocs } from "@/features/kyc/SellerKycDocs";
import { formatPhone } from "@/features/kyc/kycReviewModel";
import { displayPixKey } from "@/lib/financial-input";
import { logAdminAction } from "@/lib/auditLog";
import { friendlyError } from "@/lib/friendlyError";
import { isApprovedTransaction } from "@/lib/utils";
import { BalanceAdjustCard } from "./BalanceAdjustCard";
import { fmtDateTime } from "./format";
import { SellerAcquirersSection, SellerRewardsSection, SellerTransactionsSection, SellerWithdrawalsSection } from "./SellerDetailSections";
import type { Seller360 } from "./types";
import {
  CHARGEBACK_STATUSES, FEE_LIMITS, REFUND_STATUSES, disputeTypeFor, documentKind, feeProblems, feesFromRow, isOpenDispute, maskDocument, parseFee, plural, sellerTypeLabel,
  type FeeForm, type FeeKey,
} from "./sellersModel";
import { LIMITS, useMaxTicket, usePlatformReleaseDays, useSellerAdminNotes, type ActivityLog, type Adjustment, type IpLog, type SellerDetail, type SellerDispute, type SellerProduct, type SellerProfile, type SellerTx } from "./useSellerRecord";

export interface SheetTools {
  askReason: (o: ReasonOptions) => Promise<string | null>;
  askConfirm: (o: ConfirmOptions) => Promise<boolean>;
  /** Senha de novo (`useSensitiveConfirm`). */
  sensitive: (description: string, action: () => Promise<void>, onCancel?: () => void) => void;
  reload: () => void;
  navigate?: (tab: string) => void;
  revealed: { doc: string | null; pixKeys: PixKey[] } | null;
  setRevealed: (v: { doc: string | null; pixKeys: PixKey[] } | null) => void;
}
type PixKey = { id: string; key_type: string; key_value: string; created_at?: string };
type Detail = UseQueryResult<SellerDetail>;

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "Sem data");
const DISPUTE_TONE: Record<string, Tone> = { success: "good", warning: "warn", info: "info", neutral: "neutral", destructive: "bad" };
const DISPUTE_TAB: Record<string, string> = { medpix: "medpix", pre_med_pix: "premed", chargeback: "chargeback", refund: "refunds" };

function DetailGate({ detail, children, label }: { detail: Detail; children: (d: SellerDetail) => ReactNode; label: string }) {
  if (detail.isError) return <ErrorState title={`Não foi possível carregar ${label}.`} text={friendlyError(detail.error, "Tente de novo em instantes.")} onRetry={() => void detail.refetch()} retrying={detail.isFetching} />;
  if (!detail.data) return <SkeletonRows rows={3} label={`Carregando ${label}`} />;
  return <>{children(detail.data)}</>;
}

/** Revela o documento e as chaves Pix (as duas funções auditam no servidor; o cliente não grava de novo). */
function useReveal(userId: string, tools: SheetTools) {
  const [busy, setBusy] = useState(false);
  const reveal = async () => {
    setBusy(true);
    try {
      const [{ data: prof, error: e1 }, { data: keys, error: e2 }] = await Promise.all([
        supabase.rpc("admin_reveal_profile", { _user_id: userId }),
        supabase.rpc("admin_reveal_pix_keys", { _user_id: userId }),
      ]);
      if (e1 || e2) throw e1 ?? e2;
      const r = (Array.isArray(prof) ? prof[0] : prof) as { document_number?: string | null } | null;
      tools.setRevealed({ doc: r?.document_number ?? null, pixKeys: (keys ?? []) as PixKey[] });
      toast.success("Documento e chaves Pix revelados. A consulta ficou na auditoria.");
    } catch (e) {
      toast.error(friendlyError(e, "Não foi possível revelar os dados."));
    } finally {
      setBusy(false);
    }
  };
  return { reveal, busy };
}

/* ═══════════════ Conta ═══════════════ */

const optionLabel = (options: ReadonlyArray<{ value: string; label: string }>, value: string | null | undefined) => (value ? options.find((o) => o.value === value)?.label ?? value : null);
/** Formas de pagamento da conta. `fallback` = o que o servidor considera quando a coluna está vazia (boleto nasce desligado). */
const METHODS = [
  { key: "pix_enabled", method: "pix", label: "Pix", short: "Pix", fallback: true },
  { key: "boleto_enabled", method: "boleto", label: "Boleto", short: "boleto", fallback: false },
  { key: "credit_card_enabled", method: "credit_card", label: "Cartão de crédito", short: "cartão", fallback: true },
] as const;
type PaymentMethodResult = { label: string; enabled: boolean; productsOff: number; linksOff: number };

/** Frase do resultado de `admin_set_seller_payment_method`: quantos produtos e links foram desligados. */
export function paymentMethodResultText(r: PaymentMethodResult): string {
  if (r.enabled) return `${r.label} liberado. Os produtos e links desligados antes continuam desligados: o seller religa um por um.`;
  const parts = [plural(r.productsOff, "produto", "produtos"), plural(r.linksOff, "link de pagamento", "links de pagamento")];
  return r.productsOff + r.linksOff === 0 ? `${r.label} bloqueado. Nenhum produto ou link estava com ${r.label} ligado.` : `${r.label} bloqueado e desligado em ${parts.join(" e ")}.`;
}

const ipColumns: Column<IpLog>[] = [
  { key: "ip", header: "IP", tabular: true, cell: (h) => <IdentityCell primary={h.ip} secondary={h.user_agent?.split(" ").slice(-2).join(" ") || "Navegador não informado"} /> },
  { key: "src", header: "Origem", soft: true, cell: (h) => [h.source === "signup" ? "Cadastro" : "Login", h.country].filter(Boolean).join(", ") },
  { key: "when", header: "Quando", align: "end", soft: true, tabular: true, cell: (h) => fmtDateTime(h.created_at) },
];

export function AccountPanel({ profile: p, tools, email, detail, context }: {
  profile: SellerProfile; tools: SheetTools; email: UseQueryResult<boolean>; detail: Detail; context?: ReactNode;
}) {
  const { reveal, busy } = useReveal(p.user_id, tools);
  const [allIps, setAllIps] = useState(false);
  const signup = useQuery({
    queryKey: ["admin-seller-signup-info", p.user_id], staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("seller_signup_info").select("company_name, business_segment, monthly_revenue_band, referral_source").eq("user_id", p.user_id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const signupValue = (v: string | null | undefined) => (signup.isPending ? "Carregando" : signup.isError ? "Não foi possível carregar" : v || "Não informado");

  const doc = tools.revealed?.doc;
  const items: InfoItem[] = [
    { label: "Nome completo", value: p.full_name || "Não informado" },
    { label: "E-mail", value: p.email || "Não informado", copy: p.email },
    { label: "Telefone", value: formatPhone(p.phone ?? null) || "Não informado" },
    {
      label: "Documento", copy: doc ?? null,
      value: doc ? doc : <span className="ss-inline">{p.document_number_masked || "Não informado"}{p.document_number_masked && <button type="button" className="au-link" disabled={busy} onClick={() => void reveal()}>{busy ? "Revelando" : "Ver documento"}</button>}</span>,
    },
    { label: "Tipo de documento", value: p.document_type === "cpf" ? "CPF" : p.document_type === "cnpj" ? "CNPJ" : "Não informado" },
    { label: "Classificação", value: sellerTypeLabel(p.seller_type) },
    {
      label: "E-mail verificado",
      value: email.isError ? <span className="ss-inline">Não foi possível conferir<button type="button" className="au-link" onClick={() => void email.refetch()}>Tentar de novo</button></span>
        : email.isPending ? "Conferindo" : email.data ? "Sim" : "Não",
      tone: email.data === false ? "warn" : undefined,
    },
    { label: "Conta criada", value: fmtDateTime(p.created_at) },
    { label: "Último IP", value: p.last_ip || "Não registrado", copy: p.last_ip },
    { label: "ID da conta", value: p.user_id, copy: p.user_id },
  ];

  const [pmBusy, setPmBusy] = useState<string | null>(null);
  const [pmResult, setPmResult] = useState<PaymentMethodResult | null>(null);
  const toggleMethod = async (m: (typeof METHODS)[number], enabled: boolean) => {
    if (pmBusy) return;
    const next = !enabled;
    const reason = await tools.askReason({
      title: next ? `Liberar ${m.label} para este seller?` : `Bloquear ${m.label} para este seller?`,
      description: next
        ? "A forma volta a ser permitida na conta. Os produtos e links desligados pelo bloqueio continuam desligados: o seller religa um por um. O seller é avisado."
        : `${m.label} sai na hora de todos os produtos, links de pagamento e checkouts do seller. Liberar depois não religa os produtos. O seller é avisado.`,
      label: "Motivo (fica na auditoria)", minLength: 5, confirmLabel: next ? "Continuar" : "Continuar e bloquear", tone: next ? "default" : "danger",
    });
    if (!reason) return;
    tools.sensitive(`${next ? "Liberar" : "Bloquear"} ${m.label} para este seller.`, async () => {
      setPmBusy(m.method);
      try {
        const { data, error } = await supabase.rpc("admin_set_seller_payment_method" as never, { _user_id: p.user_id, _method: m.method, _enabled: next, _reason: reason.trim() } as never);
        if (error) { const m = friendlyError(error, "Não foi possível mudar a forma de pagamento. Nada mudou."); toast.error(m.charAt(0).toUpperCase() + m.slice(1)); return; }
        const r = (data ?? {}) as { products_off?: unknown; links_off?: unknown };
        const result = { label: m.label, enabled: next, productsOff: Number(r.products_off) || 0, linksOff: Number(r.links_off) || 0 };
        setPmResult(result);
        toast.success(paymentMethodResultText(result));
        tools.reload();
      } finally { setPmBusy(null); }
    });
  };

  return (
    <>
      {context}
      <SheetSection title="Cadastro"><InfoList items={items} /></SheetSection>
      <SheetSection title="Respostas do cadastro">
        <InfoList items={[
          { label: "Razão social", value: signupValue(signup.data?.company_name) },
          { label: "O que vende", value: signupValue(optionLabel(SEGMENT_OPTIONS, signup.data?.business_segment)) },
          { label: "Faturamento informado", value: signupValue(optionLabel(REVENUE_OPTIONS, signup.data?.monthly_revenue_band)) },
          { label: "Como conheceu", value: signupValue(optionLabel(REFERRAL_OPTIONS, signup.data?.referral_source)) },
        ]} />
      </SheetSection>
      <SheetSection title="Formas de pagamento" description="Bloquear tira a forma de todos os produtos, links e checkouts do seller. Liberar não religa o que foi desligado.">
        <ul className="ss-rows">
          {METHODS.map((m) => {
            const enabled = p[m.key] ?? m.fallback;
            return (
              <li key={m.key}>
                <span className="ss-row-name">{m.label}</span>
                <StatusBadge tone={enabled ? "good" : "bad"}>{enabled ? "Liberado" : "Bloqueado"}</StatusBadge>
                <AdminButton size="sm" busy={pmBusy === m.method} disabled={!!pmBusy && pmBusy !== m.method} onClick={() => void toggleMethod(m, enabled)}>{enabled ? `Bloquear ${m.short}` : `Liberar ${m.short}`}</AdminButton>
              </li>
            );
          })}
        </ul>
        {pmResult && <div className="ss-pm-result"><Notice tone="info">{paymentMethodResultText(pmResult)}</Notice></div>}
      </SheetSection>
      <SheetSection><SellerKycDocs sellerId={p.user_id} /></SheetSection>
      <SheetSection title="Acessos" description="Os últimos acessos registrados, do mais novo para o mais antigo.">
        <DetailGate detail={detail} label="os acessos">
          {(d) => (
            <DataTable<IpLog> caption="Acessos do seller" columns={ipColumns} rows={allIps ? d.ips : d.ips.slice(0, 5)} rowKey={(h) => `${h.ip}-${h.created_at}`}
              empty={<EmptyState title="Nenhum acesso registrado ainda" />}
              footer={d.ips.length > 5 ? <><span className="au-pager-text">{allIps ? `${count(d.ips.length)} acessos` : `5 de ${count(d.ips.length)}`}</span><AdminButton size="sm" onClick={() => setAllIps((v) => !v)}>{allIps ? "Mostrar menos" : "Mostrar todos"}</AdminButton></> : undefined} />
          )}
        </DetailGate>
      </SheetSection>
    </>
  );
}

/* ═══════════════ Dinheiro ═══════════════ */

const adjustmentColumns: Column<Adjustment>[] = [
  { key: "reason", header: "Motivo", cell: (a) => <IdentityCell primary={a.reason || "Sem motivo"} secondary={fmtDateTime(a.created_at)} /> },
  { key: "amount", header: "Valor", align: "end", card: "aside", cell: (a) => <MoneyCell value={`${a.type === "credit" ? "+" : "−"} ${money(a.amount)}`} tone={a.type === "credit" ? "good" : "bad"} sub={a.type === "credit" ? "Crédito" : "Débito"} /> },
];

export function MoneyPanel({ profile: p, tools, detail, s360 }: { profile: SellerProfile; tools: SheetTools; detail: Detail; s360: Seller360 | null }) {
  const seller = { user_id: p.user_id, name: p.full_name || p.email || "Seller", email: p.email };
  const b = s360?.balance;
  return (
    <>
      <SheetSection title="Saldo">
        {b ? (
          <InfoList items={[
            { label: "Disponível para saque", value: money(b.available), strong: true, tone: b.available < 0 ? "bad" : undefined },
            { label: "Bloqueado em disputas", value: money(b.held_disputes), tone: b.held_disputes > 0 ? "warn" : undefined },
            { label: "Retido (cartão e reserva)", value: money(b.retained) },
            { label: "Em saques pendentes", value: money(b.pending_withdrawals) },
            { label: "Saldo negativo", value: b.negative < 0 ? `${money(b.negative)}, saques travados até quitar` : money(0), tone: b.negative < 0 ? "bad" : undefined },
            { label: "Livro-caixa", value: money(b.ledger) },
          ]} />
        ) : <SkeletonRows rows={3} label="Carregando o saldo" />}
      </SheetSection>
      <SheetSection title="Saques"><SellerWithdrawalsSection userId={p.user_id} onChanged={tools.reload} /></SheetSection>
      <SheetSection title="Ajustar saldo" description="Seu ajuste vale na hora. Pedidos da equipe aparecem aqui para você aprovar.">
        <BalanceAdjustCard userId={p.user_id} onDone={tools.reload} />
      </SheetSection>
      <SheetSection title="Ajustes feitos">
        <DetailGate detail={detail} label="os ajustes">
          {(d) => <DataTable<Adjustment> caption="Ajustes de saldo" columns={adjustmentColumns} rows={d.adjustments} rowKey={(a) => a.id} empty={<EmptyState title="Nenhum ajuste feito nesta conta" />} />}
        </DetailGate>
      </SheetSection>
      <DetailGate detail={detail} label="as taxas">{(d) => <FeesSection key={detail.dataUpdatedAt} userId={p.user_id} initial={d.fees} tools={tools} />}</DetailGate>
      <DetailGate detail={detail} label="o prazo do cartão">{(d) => <ReleaseSection seller={seller} days={d.releaseDays} tools={tools} />}</DetailGate>
      <SellerReserveCard seller={seller} canEdit />
      <SellerCryptoCard seller={seller} canEdit />
      <PixKeysSection userId={p.user_id} tools={tools} />
    </>
  );
}

const FEE_FIELDS: { title: string; fields: { key: FeeKey; label: string; placeholder: string }[] }[] = [
  { title: "Pix", fields: [{ key: "pix_percentage", label: "Pix, percentual (%)", placeholder: "4,99" }, { key: "pix_fixed", label: "Pix, valor fixo (R$)", placeholder: "0,00" }] },
  { title: "Cartão", fields: [{ key: "card_percentage", label: "Cartão, percentual (%)", placeholder: "5,99" }, { key: "card_fixed", label: "Cartão, valor fixo (R$)", placeholder: "0,00" }] },
  { title: "Boleto", fields: [{ key: "boleto_percentage", label: "Boleto, percentual (%)", placeholder: "0,00" }, { key: "boleto_fixed", label: "Boleto, valor fixo (R$)", placeholder: "3,49" }] },
  { title: "Saque e limite", fields: [{ key: "withdrawal_fee", label: "Taxa por saque (R$)", placeholder: "5,00" }, { key: "max_ticket", label: "Limite por venda (R$)", placeholder: "10.000,00" }] },
];

/** Taxas próprias do seller. Campo vazio segue a plataforma. Salvar pede motivo e senha; os tetos são os da plataforma. */
function FeesSection({ userId, initial, tools }: { userId: string; initial: SellerDetail["fees"]; tools: SheetTools }) {
  const { user } = useAuth();
  const [form, setForm] = useState<FeeForm>(() => feesFromRow(initial as Partial<Record<FeeKey, number | null>>));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const ticket = useMaxTicket(userId);
  const problems = feeProblems(form);
  const hasProblem = Object.keys(problems).length > 0;

  const save = async () => {
    setTouched(true);
    if (hasProblem || !user) return;
    const reason = await tools.askReason({ title: "Salvar as taxas deste seller?", description: "Hoje valem a taxa de saque e o limite por venda. As taxas de venda ficam guardadas para quando houver adquirente.", label: "Motivo (fica na auditoria)", minLength: 5, confirmLabel: "Continuar" });
    if (!reason) return;
    tools.sensitive("Salvar as taxas próprias deste seller.", async () => {
      setSaving(true);
      const value = (k: FeeKey) => { const v = parseFee(form[k]); return v === null || Number.isNaN(v) ? null : v; };
      const payload: TablesInsert<"custom_user_fees"> = {
        user_id: userId, admin_user_id: user.id, updated_at: new Date().toISOString(),
        pix_percentage: value("pix_percentage"), pix_fixed: value("pix_fixed"), card_percentage: value("card_percentage"), card_fixed: value("card_fixed"),
        boleto_percentage: value("boleto_percentage"), boleto_fixed: value("boleto_fixed"), withdrawal_fee: value("withdrawal_fee"), max_ticket: value("max_ticket"),
      };
      const { error } = await supabase.from("custom_user_fees").upsert(payload, { onConflict: "user_id" });
      setSaving(false);
      if (error) { toast.error(friendlyError(error, "Não foi possível salvar as taxas. Nada mudou.")); return; }
      // o gatilho do banco já audita a mudança; aqui fica só o motivo, que ele não recebe
      await logAdminAction("update_custom_fees", "custom_user_fees", userId, { reason });
      toast.success("Taxas deste seller salvas.");
      void ticket.refetch();
      tools.reload();
    });
  };

  return (
    <SheetSection title="Taxas deste seller" description="Campo vazio segue a taxa da plataforma. Hoje só a taxa de saque e o limite por venda são cobrados.">
      <div className="ss-fees">
        {FEE_FIELDS.map((g) => (
          <fieldset key={g.title}>
            <legend>{g.title}</legend>
            {g.fields.map((f) => {
              const err = touched ? problems[f.key] : undefined;
              const id = `ss-fee-${f.key}`;
              return (
                <label key={f.key} htmlFor={id}>
                  <span>{f.label.split(", ").pop()}</span>
                  <input id={id} className="au-input" inputMode="decimal" autoComplete="off" placeholder={f.placeholder} aria-label={f.label} aria-invalid={!!err || undefined}
                    value={form[f.key]} onChange={(e) => setForm((v) => ({ ...v, [f.key]: e.target.value }))} />
                  {err && <small role="alert">{err}</small>}
                  {f.key === "max_ticket" && (
                    <small className="ss-soft">
                      {ticket.isError ? <>Em vigor: não foi possível conferir. <button type="button" className="au-link" onClick={() => void ticket.refetch()}>Tentar de novo</button></>
                        : ticket.isPending ? "Em vigor: conferindo" : ticket.data === null ? "Em vigor: sem limite" : `Em vigor: ${money(ticket.data)}`}
                    </small>
                  )}
                </label>
              );
            })}
          </fieldset>
        ))}
      </div>
      <div className="ss-actions">
        <span className="ss-soft">Até {FEE_LIMITS.pix_percentage.max}% e R$ {FEE_LIMITS.pix_fixed.max} por venda; saque até R$ {FEE_LIMITS.withdrawal_fee.max}.</span>
        <AdminButton busy={saving} onClick={() => void save()}>Salvar taxas</AdminButton>
      </div>
    </SheetSection>
  );
}

function ReleaseSection({ seller, days, tools }: { seller: { user_id: string; name: string; email: string | null }; days: number | null; tools: SheetTools }) {
  const platform = usePlatformReleaseDays(true);
  const [edit, setEdit] = useState<{ seller: typeof seller; days: number | null } | null>(null);
  const [clear, setClear] = useState(false);
  const platformText = platform.data ? releaseLabel(platform.data) : platform.isError ? "o padrão de Configurações" : "o padrão";
  return (
    <SheetSection title="Prazo do cartão" description="Quanto tempo uma venda no cartão fica retida antes de virar saldo. Vale para as vendas feitas depois da mudança.">
      <InfoList items={[
        { label: "Prazo deste seller", value: days ? `${releaseLabel(days)}, prazo próprio` : `Segue o padrão da plataforma, ${platformText}`, strong: true },
        { label: "Padrão da plataforma", value: platformText, hidden: !days },
      ]} />
      <div className="ss-actions">
        <AdminButton size="sm" onClick={() => setEdit({ seller, days })}>{days ? "Alterar prazo" : "Definir prazo próprio"}</AdminButton>
        {days ? <AdminButton size="sm" variant="quiet" onClick={() => setClear(true)}>Voltar ao padrão</AdminButton> : null}
      </div>
      <SellerReleaseDialog state={edit} onClose={() => setEdit(null)} globalDays={platform.data ?? null} onSaved={tools.reload} />
      <ReasonDialog open={clear} onClose={() => setClear(false)} icon={<CalendarClock className="h-5 w-5" />} title="Voltar ao prazo padrão?"
        subtitle={seller.name} confirmLabel="Voltar ao padrão" reason="required" presets={REASON_PRESETS.release}
        confirmText={`Remover o prazo próprio de ${seller.name}: ele volta ao prazo padrão da plataforma.`}
        onSubmit={async (reason) => {
          await callRpc("admin_clear_card_release", { _user_id: seller.user_id, _reason: reason });
          toast.success("Prazo próprio removido. O seller foi avisado.");
          tools.reload();
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">As próximas vendas no cartão deste seller seguem o prazo padrão da plataforma ({platformText}), e ele é avisado. As vendas já feitas mantêm a data que tinham.</p>
      </ReasonDialog>
    </SheetSection>
  );
}

const PIX_TYPE: Record<string, string> = { cpf: "CPF", cnpj: "CNPJ", email: "E-mail", phone: "Telefone", random: "Chave aleatória", evp: "Chave aleatória" };

function PixKeysSection({ userId, tools }: { userId: string; tools: SheetTools }) {
  const { reveal, busy } = useReveal(userId, tools);
  const keys = tools.revealed?.pixKeys ?? null;
  const remove = async (k: PixKey) => {
    const ok = await tools.askConfirm({ title: "Remover esta chave Pix?", description: "A chave sai do cadastro do seller. Ele precisa cadastrar outra para sacar.", confirmLabel: "Remover chave" });
    if (!ok) return;
    const { error } = await supabase.from("pix_keys").delete().eq("id", k.id);
    if (error) { toast.error(friendlyError(error, "Não foi possível remover a chave.")); return; }
    await logAdminAction("delete_pix_key", "pix_key", k.id);
    toast.success("Chave Pix removida.");
    tools.setRevealed(tools.revealed ? { ...tools.revealed, pixKeys: tools.revealed.pixKeys.filter((x) => x.id !== k.id) } : null);
  };
  const columns: Column<PixKey>[] = [
    { key: "key", header: "Chave", cell: (k) => <IdentityCell primary={displayPixKey(k.key_value, k.key_type)} secondary={PIX_TYPE[k.key_type?.toLowerCase()] ?? "Chave"} /> },
    { key: "when", header: "Cadastrada em", soft: true, tabular: true, cell: (k) => day(k.created_at) },
    { key: "act", header: "", align: "end", cell: (k) => <AdminButton size="sm" variant="danger" onClick={() => void remove(k)}>Remover</AdminButton> },
  ];
  return (
    <SheetSection title="Chaves Pix" description={keys ? undefined : "As chaves ficam protegidas. Ver as chaves também revela o documento, e a consulta fica na auditoria."}>
      {keys ? (
        <DataTable<PixKey> caption="Chaves Pix do seller" columns={columns} rows={keys} rowKey={(k) => k.id} empty={<EmptyState title="Nenhuma chave Pix cadastrada" />} />
      ) : (
        <AdminButton size="sm" busy={busy} onClick={() => void reveal()}>Ver chaves e documento</AdminButton>
      )}
    </SheetSection>
  );
}

/* ═══════════════ Risco ═══════════════ */

interface Buyer { key: string; name: string; email: string; phone: string; document: string; total: number; count: number; lastAt: string; lastPaid: SellerTx | null }

function buyersOf(txs: SellerTx[]): Buyer[] {
  const map = new Map<string, Buyer>();
  for (const t of txs) {
    const key = t.customer_email?.trim().toLowerCase() || t.customer_document || t.id;
    const b = map.get(key) ?? { key, name: t.customer_name || "", email: t.customer_email || "", phone: t.customer_phone || "", document: t.customer_document || "", total: 0, count: 0, lastAt: "", lastPaid: null };
    if (isApprovedTransaction(t.status)) { b.total += Number(t.amount); b.count += 1; if (!b.lastPaid) b.lastPaid = t; }
    if (!b.lastAt || t.created_at > b.lastAt) b.lastAt = t.created_at;
    map.set(key, b);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

export function RiskPanel({ profile: p, tools, detail, s360 }: { profile: SellerProfile; tools: SheetTools; detail: Detail; s360: Seller360 | null }) {
  const [blacklist, setBlacklist] = useState<BlacklistPreset | null>(null);
  const [allBuyers, setAllBuyers] = useState(false);

  const decide = async (d: SellerDispute, side: "seller" | "buyer") => {
    const reason = await tools.askReason({
      title: side === "seller" ? "Decidir a favor do seller?" : "Decidir a favor do comprador?",
      description: side === "seller" ? "O valor retido volta para o saldo do seller." : "O débito do seller continua. Para cobrar taxa, decida pela tela de Disputas.",
      label: "Justificativa da decisão", minLength: 5, confirmLabel: "Continuar", tone: side === "seller" ? "default" : "danger",
    });
    if (!reason) return;
    tools.sensitive(side === "seller" ? "Liberar o valor retido desta disputa para o seller." : "Fechar a disputa contra o seller, mantendo o débito.", async () => {
      const { error } = await supabase.rpc("admin_resolve_dispute", { _dispute_id: d.id, _outcome: side, _fee: 0, _note: reason.trim() });
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success("Decisão registrada e saldo conciliado.");
      tools.reload();
    });
  };

  const refund = async (t: SellerTx) => {
    const reason = await tools.askReason({ title: `Reembolsar ${money(t.amount)}?`, description: "O valor sai do saldo do seller e o pedido vai para a fila de aprovação manual. Nenhum dinheiro é enviado agora.", label: "Motivo do reembolso", minLength: 5, confirmLabel: "Continuar", tone: "danger" });
    if (!reason) return;
    tools.sensitive(`Reservar ${money(t.amount)} do saldo do seller e enviar o reembolso à fila de aprovação manual.`, async () => {
      const { error } = await supabase.rpc("admin_refund_transaction", { _transaction_id: t.id, _amount: Number(t.amount), _reason: reason.trim() });
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success("Reembolso enviado para a aprovação manual.");
      tools.reload();
    });
  };

  const openDispute = async (t: SellerTx) => {
    const type = disputeTypeFor(t.payment_method);
    if (!type) return;
    const label = type === "medpix" ? "MED Pix" : "chargeback";
    const reason = await tools.askReason({ title: `Abrir ${label} nesta venda?`, description: "O valor da venda fica retido no saldo do seller enquanto a disputa estiver aberta.", label: "O que a adquirente informou", minLength: 5, confirmLabel: "Continuar", tone: "danger" });
    if (!reason) return;
    tools.sensitive(`Abrir ${label} e reter ${money(t.amount)} desta venda, sem devolução automática.`, async () => {
      const { error } = await supabase.rpc("admin_open_dispute", { _transaction_id: t.id, _type: type, _reason: reason.trim(), _deadline_days: 7 });
      if (error) { toast.error(friendlyError(error)); return; }
      toast.success("Disputa aberta, com o valor retido.");
      tools.reload();
    });
  };

  const disputeColumns: Column<SellerDispute>[] = [
    { key: "type", header: "Tipo", cell: (d) => <IdentityCell primary={disputeTypeLabel(d.type)} secondary={d.buyer_name || "Comprador não informado"} /> },
    { key: "status", header: "Situação", cell: (d) => { const s = disputeStatus({ status: d.status, seller_response: d.seller_response }); return <StatusBadge tone={DISPUTE_TONE[s.tone] ?? "neutral"}>{s.label}</StatusBadge>; } },
    { key: "when", header: "Aberta em", soft: true, tabular: true, cell: (d) => day(d.created_at) },
    { key: "amount", header: "Valor", align: "end", card: "aside", cell: (d) => <MoneyCell value={money(d.amount)} /> },
    {
      key: "act", header: "", align: "end", cell: (d) => (
        <RowMenu label={`Mais ações da disputa de ${money(d.amount)}`} items={[
          ...(isOpenDispute(d.status) ? [
            { label: "Decidir a favor do seller", onSelect: () => void decide(d, "seller") },
            { label: "Decidir a favor do comprador", danger: true, onSelect: () => void decide(d, "buyer") },
          ] : []),
          ...(tools.navigate ? [{ label: "Abrir na tela de disputas", separatorBefore: isOpenDispute(d.status), onSelect: () => tools.navigate?.(DISPUTE_TAB[d.type] ?? "medpix") }] : []),
        ]} />
      ),
    },
  ];

  const productColumns = (txs: SellerTx[]): Column<SellerProduct>[] => [
    { key: "name", header: "Produto", cell: (pr) => <IdentityCell primary={pr.name} secondary={`Criado em ${day(pr.created_at)}`} /> },
    { key: "status", header: "Situação", cell: (pr) => <StatusBadge tone={pr.status === "active" ? "good" : pr.status === "pending_review" ? "warn" : "neutral"}>{PRODUCT_STATUS[pr.status] ?? pr.status}</StatusBadge> },
    {
      key: "sales", header: "Vendas", align: "end", tabular: true, cell: (pr) => {
        const mine = txs.filter((t) => t.product_id === pr.id);
        const paid = mine.filter((t) => isApprovedTransaction(t.status));
        return <MoneyCell value={count(paid.length)} sub={money(paid.reduce((n, t) => n + Number(t.amount), 0))} />;
      },
    },
    {
      key: "bad", header: "Estornos e chargebacks", align: "end", cell: (pr) => {
        const mine = txs.filter((t) => t.product_id === pr.id);
        const refunds = mine.filter((t) => REFUND_STATUSES.has(t.status)).length;
        const cbs = mine.filter((t) => CHARGEBACK_STATUSES.has(t.status)).length;
        const text = [refunds ? plural(refunds, "estorno", "estornos") : "", cbs ? plural(cbs, "chargeback", "chargebacks") : ""].filter(Boolean).join(", ");
        return text ? <MoneyCell value={text} tone="bad" /> : <span className="ss-soft">Nenhum</span>;
      },
    },
    { key: "price", header: "Preço", align: "end", card: "aside", cell: (pr) => <MoneyCell value={money(pr.price)} /> },
  ];

  const buyerColumns: Column<Buyer>[] = [
    { key: "who", header: "Cliente", cell: (b) => <IdentityCell primary={b.name || "Sem nome"} secondary={b.email || formatPhone(b.phone || null) || "Sem contato"} /> },
    { key: "doc", header: "Documento", soft: true, tabular: true, cell: (b) => maskDocument(b.document) },
    { key: "count", header: "Compras", align: "end", tabular: true, cell: (b) => <MoneyCell value={count(b.count)} sub={`Última em ${day(b.lastAt)}`} /> },
    { key: "total", header: "Total pago", align: "end", card: "aside", cell: (b) => <MoneyCell value={money(b.total)} /> },
    {
      key: "act", header: "", align: "end", cell: (b) => {
        const last = b.lastPaid;
        const disputeType = last ? disputeTypeFor(last.payment_method) : null;
        const kind = documentKind(b.document);
        return (
          <RowActions><RowMenu label={`Mais ações de ${b.name || b.email || "este cliente"}`} items={[
            { label: "Reembolsar a última compra paga", disabled: !last, onSelect: () => last && void refund(last) },
            { label: disputeType === "medpix" ? "Abrir MED Pix da última compra" : disputeType === "chargeback" ? "Abrir chargeback da última compra" : "Abrir disputa (não vale para boleto)", disabled: !last || !disputeType, onSelect: () => last && void openDispute(last) },
            { label: "Bloquear o e-mail na blacklist", disabled: !b.email, separatorBefore: true, danger: true, onSelect: () => setBlacklist({ type: "email", value: b.email.toLowerCase() }) },
            { label: kind ? `Bloquear o ${kind.toUpperCase()} na blacklist` : "Bloquear o documento na blacklist", disabled: !kind, danger: true, onSelect: () => kind && setBlacklist({ type: kind, value: b.document.replace(/\D/g, "") }) },
          ]} /></RowActions>
        );
      },
    },
  ];

  const r = s360;
  return (
    <>
      <SheetSection title="Reembolsos e disputas">
        {r ? (
          <InfoList items={[
            { label: "Reembolsado", value: `${money(r.sales.refunded_amount)}, ${plural(r.sales.refunded_count, "venda", "vendas")}` },
            { label: "Taxa de reembolso", value: percent(r.refund_rate, 2) },
            { label: "Chargeback e MED", value: percent(r.chargeback_rate, 2), tone: r.chargeback_rate > 1 ? "bad" : undefined },
            { label: "Disputas abertas", value: count(r.disputes.open), tone: r.disputes.open > 0 ? "warn" : undefined },
            { label: "Ganhas e perdidas", value: `${plural(r.disputes.won, "ganha", "ganhas")} e ${plural(r.disputes.lost, "perdida", "perdidas")}, de ${count(r.disputes.total)}` },
          ]} />
        ) : <SkeletonRows rows={3} label="Carregando os números de risco" />}
      </SheetSection>
      <DetailGate detail={detail} label="as disputas, os produtos e os clientes">
        {(d) => {
          const deleted = d.logs.filter((l) => l.action === "product_deleted");
          const buyers = buyersOf(d.transactions);
          return (
            <>
              {d.capped && <div className="ss-gap"><Notice tone="info">Esta conta tem muito histórico: disputas, produtos e clientes contam as {count(LIMITS.transactions)} vendas e as {count(LIMITS.disputes)} disputas mais recentes.</Notice></div>}
              <SheetSection title="Disputas">
                <DataTable<SellerDispute> caption="Disputas do seller" columns={disputeColumns} rows={d.disputes} rowKey={(x) => x.id}
                  rowTone={(x) => (isOpenDispute(x.status) ? "warn" : undefined)} empty={<EmptyState title="Nenhuma disputa nesta conta" />} />
              </SheetSection>
              <SheetSection title="Produtos">
                <DataTable<SellerProduct> caption="Produtos do seller" columns={productColumns(d.transactions)} rows={d.products} rowKey={(x) => x.id} empty={<EmptyState title="Nenhum produto cadastrado" />} />
                {deleted.length > 0 && (
                  <div className="ss-gap">
                    <InfoList items={deleted.slice(0, 20).map((l) => ({
                      label: `Excluído em ${day(l.created_at)}`,
                      value: `${String(l.old_data?.name ?? "Produto sem nome")}, ${money(Number(l.old_data?.price ?? 0))}`,
                    })).map((item, i) => ({ ...item, label: i ? `${item.label} (${i + 1})` : item.label }))} />
                  </div>
                )}
              </SheetSection>
              <SheetSection title="Clientes" description="Agrupados por e-mail. O documento aparece só com o fim; o bloqueio na blacklist usa o documento inteiro.">
                <DataTable<Buyer> caption="Clientes do seller" columns={buyerColumns} rows={allBuyers ? buyers : buyers.slice(0, 10)} rowKey={(x) => x.key}
                  empty={<EmptyState title="Nenhum cliente comprou deste seller ainda" />}
                  footer={buyers.length > 10 ? <><span className="au-pager-text">{allBuyers ? plural(buyers.length, "cliente", "clientes") : `10 de ${count(buyers.length)}`}</span><AdminButton size="sm" onClick={() => setAllBuyers((v) => !v)}>{allBuyers ? "Mostrar menos" : "Mostrar todos"}</AdminButton></> : undefined} />
              </SheetSection>
            </>
          );
        }}
      </DetailGate>
      <AddBlacklistDialog open={!!blacklist} preset={blacklist} onClose={() => setBlacklist(null)} />
    </>
  );
}
const PRODUCT_STATUS: Record<string, string> = { active: "No ar", pending_review: "Em análise", draft: "Rascunho", inactive: "Desativado", paused: "Pausado" };

/* ═══════════════ Histórico ═══════════════ */

const LOG_LABEL: Record<string, string> = {
  product_created: "Produto criado", product_updated: "Produto editado", product_deleted: "Produto excluído",
  course_created: "Curso criado", course_updated: "Curso editado", course_deleted: "Curso excluído", export_sales: "Vendas exportadas",
};
const SECRET = /cpf|cnpj|document|pix|bank|account_number|password|secret|token|api_key/i;
const logValue = (key: string, v: unknown) => (SECRET.test(key) ? "protegido" : v !== null && typeof v === "object" ? "dados estruturados" : String(v ?? "vazio"));

function changesOf(l: ActivityLog): string[] {
  if (l.action.includes("updated") && l.old_data && l.new_data) {
    return Object.keys(l.new_data).filter((k) => l.old_data?.[k] !== l.new_data?.[k] && k !== "updated_at").slice(0, 8)
      .map((k) => `${k}: de ${logValue(k, l.old_data?.[k])} para ${logValue(k, l.new_data?.[k])}`);
  }
  const data = l.action.includes("deleted") ? l.old_data : l.new_data;
  return data ? Object.entries(data).filter(([k]) => ["name", "price", "status", "title"].includes(k)).map(([k, v]) => `${k}: ${logValue(k, v)}`) : [];
}

export function HistoryPanel({ profile: p, detail }: { profile: SellerProfile; tools: SheetTools; detail: Detail }) {
  const productOf = useMemo(() => {
    const map = new Map((detail.data?.products ?? []).map((x) => [x.id, x.name]));
    return (id: string | null) => (id ? map.get(id) ?? `Produto ${id.slice(0, 8)}` : "Sem produto");
  }, [detail.data]);
  return (
    <>
      <SheetSection title="Notas da equipe" description="Ficam para sempre: não se editam nem se apagam. O seller nunca vê."><SellerNotesSection key={p.user_id} userId={p.user_id} /></SheetSection>
      <AdminNotesSection userId={p.user_id} />
      <SheetSection title="Vendas"><SellerTransactionsSection userId={p.user_id} sellerName={p.full_name || p.email || "Seller"} sellerEmail={p.email} productOf={productOf} /></SheetSection>
      <SheetSection title="Adquirentes"><SellerAcquirersSection userId={p.user_id} /></SheetSection>
      <SheetSection title="Premiações" description="Só consulta. Andamento e entrega ficam na tela Premiações."><SellerRewardsSection userId={p.user_id} /></SheetSection>
      <SheetSection title="Alterações em produtos e cursos" description="O que o próprio seller mudou. As ações da equipe ficam na Auditoria.">
        <DetailGate detail={detail} label="as alterações">
          {(d) => d.logs.length === 0 ? <EmptyState title="Nenhuma alteração registrada" /> : (
            <ul className="ss-log">
              {d.logs.slice(0, 60).map((l) => (
                <li key={l.id}>
                  <p><b>{LOG_LABEL[l.action] ?? "Alteração"}</b><span>{fmtDateTime(l.created_at)}</span></p>
                  {changesOf(l).map((c) => <small key={c}>{c}</small>)}
                </li>
              ))}
            </ul>
          )}
        </DetailGate>
      </SheetSection>
    </>
  );
}

/** Observações internas: um texto só, editável, que só a administração vê (`seller_admin_notes`). */
function AdminNotesSection({ userId }: { userId: string }) {
  const notes = useSellerAdminNotes(userId);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (notes.data !== undefined) setText(notes.data); }, [notes.data]);
  const save = async () => {
    if (notes.isError) return;
    setSaving(true);
    const value = text.trim().slice(0, 5000);
    const { error } = await supabase.from("seller_admin_notes").upsert({ user_id: userId, notes: value }, { onConflict: "user_id" });
    setSaving(false);
    if (error) { toast.error(friendlyError(error, "Não foi possível salvar as observações.")); return; }
    toast.success("Observações salvas.");
    await logAdminAction("update_admin_notes", "profile", userId, { length: value.length });
    void notes.refetch();
  };
  return (
    <SheetSection title="Observações internas" description="Um texto só, que a equipe pode reescrever. O seller nunca vê.">
      {notes.isError ? (
        <Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void notes.refetch() }}>As observações salvas não carregaram. Salvar fica travado para não apagar o que existe.</Notice>
      ) : (
        <>
          <textarea className="au-input" rows={5} maxLength={5000} aria-label="Observações internas sobre o seller" value={text} disabled={notes.isPending}
            placeholder="Combinados com o seller, histórico de contato…" onChange={(e) => setText(e.target.value)} />
          <div className="ss-actions">
            <span className="ss-soft">{count(text.length)} de 5.000 caracteres</span>
            <AdminButton size="sm" busy={saving} disabled={notes.isPending || text === (notes.data ?? "")} onClick={() => void save()}>Salvar observações</AdminButton>
          </div>
        </>
      )}
    </SheetSection>
  );
}

