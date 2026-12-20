import "./staffAdmin.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  AdminButton, DetailSheet, EmptyState, ErrorState, InfoList, Notice, RowMenu, SheetSection, SkeletonRows, count, useAdminShell, useLastValue, type RowMenuItem,
} from "@/features/admin-ui";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { parsePercent } from "@/features/admin-withdrawals/withdrawalsModel";
import { actionLabel, entityLabel } from "@/features/admin-audit/auditModel";
import { logAdminAction } from "@/lib/auditLog";
import { STAFF_COMMISSION_MAX, validStaffLimits } from "./staffPolicy";
import { ROLE_LABEL, day, describeStaffChanges, permissionCountText, staffServerError, when, type StaffMember } from "./staffModel";
import { LimitsFields, PermissionsEditor, limitsDraft, parseLimitsDraft, type LimitsDraft } from "./StaffFields";
import { ManagerPortfolio } from "./StaffAssignment";
import { staffTeamKey } from "./useStaffTeam";

const HISTORY_PAGE = 20;

/** O que a conta fez e o que foi feito com ela (congelar, trocar senha, mudar permissão), juntos e por data. */
export function StaffHistory({ userId }: { userId: string }) {
  const q = useInfiniteQuery({
    queryKey: ["staff-audit", userId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.from("staff_audit_log").select("id, staff_user_id, action, entity_type, entity_id, created_at")
        .or(`staff_user_id.eq.${userId},entity_id.eq.${userId}`).order("created_at", { ascending: false }).range(pageParam, pageParam + HISTORY_PAGE - 1);
      if (error) throw error;
      return (data ?? []) as Pick<Tables<"staff_audit_log">, "id" | "staff_user_id" | "action" | "entity_type" | "entity_id" | "created_at">[];
    },
    getNextPageParam: (last, all) => (last.length === HISTORY_PAGE ? all.length * HISTORY_PAGE : undefined),
  });
  if (q.isPending) return <SkeletonRows rows={3} label="Carregando o histórico" />;
  if (q.isError) return <ErrorState title="Não foi possível carregar o histórico desta conta." text={staffServerError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  const rows = q.data.pages.flat();
  if (rows.length === 0) return <EmptyState icon={History} title="Nenhuma ação registrada" text="O que a conta fizer, e o que for feito com ela, aparece aqui." />;
  return (
    <div className="ae-stack">
      <ul className="ae-list" aria-label="Histórico da conta">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="ae-list-main">
              <b>{actionLabel(r.action, r.entity_type ?? "")}</b>
              <span>{when(r.created_at)}, {r.staff_user_id === userId ? `feito pela conta${r.entity_type && r.entity_id !== userId ? ` em ${entityLabel(r.entity_type).toLowerCase()}` : ""}` : "feito com esta conta"}</span>
            </div>
          </li>
        ))}
      </ul>
      {q.isFetchNextPageError && <p className="ae-error" role="alert">Não foi possível carregar mais. Tente de novo.</p>}
      {q.hasNextPage && <div><AdminButton size="sm" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Mostrar mais</AdminButton></div>}
    </div>
  );
}

interface Draft { permissions: string[]; limits: LimitsDraft; pct: string }
const draftOf = (m: StaffMember): Draft => ({ permissions: [...m.permissions].sort(), limits: limitsDraft(m.limits), pct: String(m.pct).replace(".", ",") });
const draftKey = (d: Draft) => JSON.stringify(d);

/**
 * Ficha da conta da equipe. Permissões, pisos e comissão saem juntos em "Salvar alterações" (uma RPC só,
 * `admin_configure_staff`), com a senha do admin e o resumo do que muda. Acesso (senha, congelar) no menu.
 */
export function StaffSheet({ member, managers, profiles, onClose, onPassword, onToggleFreeze, accessBusy, onAddSeller }: {
  member: StaffMember | null;
  managers: StaffMember[];
  profiles: Tables<"profiles">[];
  onClose: () => void;
  onPassword: (m: StaffMember) => void;
  onToggleFreeze: (m: StaffMember) => void;
  accessBusy: boolean;
  onAddSeller: (managerId: string) => void;
}) {
  const m = useLastValue(member);
  const shell = useAdminShell();
  const qc = useQueryClient();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const base = useMemo(() => (m ? draftOf(m) : null), [m]);
  const baseKey = base ? draftKey(base) : "";
  const [draft, setDraft] = useState<Draft | null>(base);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  // Volta ao que está salvo quando a conta muda ou quando o servidor devolve valores novos (depois de salvar).
  useEffect(() => { setDraft(base); setTouched(false); }, [m?.user_id, baseKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!m || !draft || !base) return null;
  const isManager = m.role === "manager";
  const isPartner = m.role === "partner";
  const dirty = draftKey({ ...draft, permissions: [...draft.permissions].sort() }) !== baseKey;
  const parsed = parseLimitsDraft(draft.limits);
  const pct = isManager ? parsePercent(draft.pct) : m.pct;
  const pctError = isManager && (pct === null || pct > STAFF_COMMISSION_MAX) ? `A comissão vai de 0 a ${STAFF_COMMISSION_MAX}%, com até 2 casas.` : null;
  const invalid = !!pctError || Object.values(parsed.errors).some(Boolean) || !validStaffLimits(parsed.value, pct ?? -1);

  const save = () => {
    if (running.current) return;
    setTouched(true);
    if (invalid || pct === null) return;
    const after = { permissions: draft.permissions, limits: parsed.value, pct };
    const changes = describeStaffChanges({ permissions: m.permissions, limits: m.limits, pct: m.pct }, after, m.role);
    if (m.legacyPermissions > 0) changes.push(`${m.legacyPermissions} ${m.legacyPermissions === 1 ? "permissão antiga sem efeito sai" : "permissões antigas sem efeito saem"}`);
    if (changes.length === 0) { setDraft(base); return; }
    sensitive.confirm(`${m.name}: ${changes.join("; ")}.`, async () => {
      running.current = true; setSaving(true);
      try {
        const { error } = await supabase.rpc("admin_configure_staff", {
          _user_id: m.user_id, _permissions: after.permissions, _percentage: after.limits.min_transaction_percentage,
          _fixed: after.limits.min_transaction_fixed, _withdrawal: after.limits.min_withdrawal_fee, _commission: after.pct,
        });
        if (error) { toast.error(staffServerError(error)); return; }
        if (isManager && after.pct !== m.pct) await logAdminAction("update_staff_commission_pct", "staff", m.user_id, { from: m.pct, pct: after.pct });
        toast.success("Alterações salvas.");
        void qc.invalidateQueries({ queryKey: staffTeamKey(m.role) });
        void qc.invalidateQueries({ queryKey: ["staff-commissions"] });
        void qc.invalidateQueries({ queryKey: ["staff-audit", m.user_id] });
      } finally { running.current = false; setSaving(false); }
    });
  };

  const menu: RowMenuItem[] = [
    { label: "Trocar senha", onSelect: () => onPassword(m), disabled: accessBusy },
    { label: m.frozen ? "Descongelar acesso" : "Congelar acesso", onSelect: () => onToggleFreeze(m), danger: !m.frozen, disabled: accessBusy, separatorBefore: true },
  ];

  return (
    <>
      <DetailSheet open={!!member} onClose={onClose} wide={isManager} title={m.name} subtitle={m.email ?? ROLE_LABEL[m.role]}
        badge={m.frozen ? { tone: "info", label: "Congelada" } : { tone: "good", label: "Ativa" }}
        menu={<RowMenu label={`Mais ações de ${m.name}`} items={menu} />}
        footer={isPartner ? undefined : <>
          {dirty && <AdminButton variant="quiet" disabled={saving} onClick={() => { setDraft(base); setTouched(false); }}>Descartar</AdminButton>}
          <AdminButton variant="primary" busy={saving} disabled={!dirty} onClick={save}>Salvar alterações</AdminButton>
        </>}>
        {m.missingProfile && <div style={{ paddingTop: 16 }}><Notice tone="warn">O perfil desta conta não foi encontrado: sem nome e e-mail.</Notice></div>}
        <SheetSection title="Conta">
          <InfoList items={[
            { label: "Tipo", value: ROLE_LABEL[m.role] },
            { label: "E-mail", value: m.email ?? "", copy: m.email, hidden: !m.email },
            { label: "Conta criada em", value: day(m.created_at), hidden: !m.created_at },
            { label: "Sellers na carteira", value: count(m.sellers), hidden: !isManager },
            { label: "Entrada", value: isPartner ? "/socio" : "/gerentes" },
          ]} />
        </SheetSection>

        {isManager && (
          <SheetSection title="Comissão">
            <div className="ae-field" style={{ maxWidth: 260 }}>
              <label htmlFor="sheet-pct">Comissão (% da taxa de cada venda)</label>
              <div className="ae-affix" data-side="end">
                <input id="sheet-pct" className="au-input" inputMode="decimal" value={draft.pct} onChange={(e) => setDraft({ ...draft, pct: e.target.value })} aria-invalid={(touched && !!pctError) || undefined} />
                <span aria-hidden>%</span>
              </div>
              {touched && pctError ? <p className="ae-error" role="alert">{pctError}</p> : <p className="ae-hint">Com 20%, uma venda que gerou R$ 6,99 de taxa paga R$ 1,40.</p>}
            </div>
            {shell.navigate && <p className="ae-hint" style={{ marginTop: 10 }}><button type="button" className="au-link" onClick={() => shell.navigate?.("staff-commissions")}>Ver saldo e extrato em Comissões</button></p>}
          </SheetSection>
        )}

        {!isPartner && (
          <SheetSection title="Permissões" description={`${permissionCountText(draft.permissions.length)} ligadas. Valem assim que você salvar.`}>
            {m.legacyPermissions > 0 && <div style={{ marginBottom: 12 }}><Notice tone="info">Esta conta tem {m.legacyPermissions} {m.legacyPermissions === 1 ? "permissão antiga" : "permissões antigas"} sem efeito. Salvar remove.</Notice></div>}
            <PermissionsEditor role={m.role} value={draft.permissions} onChange={(permissions) => setDraft({ ...draft, permissions })} disabled={saving} heading={false} />
          </SheetSection>
        )}

        {!isPartner && (
          <SheetSection title="Pisos de taxa">
            <LimitsFields idPrefix={`sheet-${m.user_id}`} value={draft.limits} onChange={(limits) => setDraft({ ...draft, limits })} errors={touched ? parsed.errors : {}} disabled={saving} />
          </SheetSection>
        )}

        {isManager && (
          <SheetSection title="Carteira">
            <ManagerPortfolio manager={m} managers={managers} profiles={profiles} onAdd={() => onAddSeller(m.user_id)} />
          </SheetSection>
        )}

        <SheetSection title="Histórico">
          <StaffHistory userId={m.user_id} />
        </SheetSection>
      </DetailSheet>
      {sensitive.dialog}
    </>
  );
}
