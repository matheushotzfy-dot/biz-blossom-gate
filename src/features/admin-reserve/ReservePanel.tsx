import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AdminButton, DataTable, EmptyState, IdentityCell, Notice, RowActions, RowMenu, Section, SettingGroup, SettingRow, SkeletonRows, count, money, type Column,
} from "@/features/admin-ui";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { callRpc } from "@/features/admin-settings/settingsApi";
import { changedBy } from "@/features/admin-settings/settingsModel";
import { friendlyError } from "@/lib/friendlyError";
import { RESERVE_KEY, useAdminReserve } from "./reserveApi";
import { ReserveDialog, type ReserveDialogState } from "./ReserveDialog";
import { RESERVE_METHODS, holdLabel, lastGlobalChange, resolve, ruleSummary, type ReserveRule, type ReserveSeller } from "./reserveModel";
import "@/features/admin-settings/settings.css";

/** O servidor corta a lista de regras próprias aqui; o total vem em `sellers_total`. */
export const RESERVE_LIST_CAP = 100;

/** "Alterada…": quem mudou vem da própria regra (`updated_by_name`); sem o campo, da última mudança no histórico. */
function globalChangeText(d: NonNullable<ReturnType<typeof useAdminReserve>["data"]>): string {
  const g = d.global;
  if (g.updated_by !== undefined) {
    if (!g.updated_by) return "Ainda não alterada. Vale para quem não tem regra própria.";
    return g.updated_at ? changedBy("Alterada", g.updated_at, g.updated_by_name ?? null) : "Vale para quem não tem regra própria.";
  }
  const last = lastGlobalChange(d.history);
  return last ? changedBy("Alterada", last.created_at, last.admin) : "Vale para quem não tem regra própria.";
}

/**
 * Retenção de saldo da plataforma: a regra geral e uma linha por forma de pagamento, quanto está retido agora e
 * "Alterar regra". "Alterada há…, por X" vem de `global.updated_by_name`; sem `updated_by`, "Ainda não alterada" (a
 * linha nasce com a data da migration preenchida).
 */
export function ReservePanel() {
  const q = useAdminReserve();
  const [edit, setEdit] = useState<ReserveDialogState | null>(null);
  const d = q.data;

  return (
    <SettingGroup title="Retenção de saldo"
      description="Uma parte de cada venda fica retida por alguns dias antes de cair no saldo, como reserva para reembolsos e disputas. Vale para as vendas feitas depois da mudança."
      footer={d ? <>
        <p className="cfg-foot-lead">{globalChangeText(d)}</p>
        <AdminButton onClick={() => setEdit({ target: "global", seller: null, rule: d.global })}>Alterar regra</AdminButton>
      </> : undefined}>
      {!d ? (
        q.isError
          ? <div className="cfg-box-pad"><Notice tone="bad" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível carregar a retenção de saldo. {friendlyError(q.error, "")}</Notice></div>
          : <SkeletonRows rows={3} label="Carregando a regra" />
      ) : (
        <>
          <SettingRow label="Regra geral" hint="Vale para toda forma de pagamento sem regra própria." control={<span className="cfg-value">{holdLabel(d.global.general_pct, d.global.general_days)}</span>} />
          {RESERVE_METHODS.map((m) => {
            const r = resolve(d.global, m.id);
            return <SettingRow key={m.id} label={m.label} hint={m.id === "card" ? "No cartão a venda inteira já espera o prazo de liberação; a retenção só acrescenta algo se durar mais." : undefined}
              control={r.own ? <span className="cfg-value">{holdLabel(r.pct, r.days)}</span> : <span className="cfg-value" data-soft="true">Segue a geral</span>} />;
          })}
          <SettingRow label="Retido agora" hint="Soma de todas as regras, inclusive as próprias de cada seller."
            control={<span className="cfg-value" data-soft={d.heldCount === 0 ? "true" : undefined}>{d.heldCount === 0 ? "Nada retido" : `${money(d.heldTotal)} em ${count(d.heldCount)} ${d.heldCount === 1 ? "venda" : "vendas"}`}</span>} />
          {d.keptCount > 0 && (
            <SettingRow label="Contas na regra anterior" hint="Ficaram com a regra de antes na última mudança feita só para contas novas."
              control={<span className="cfg-value">{count(d.keptCount)} {d.keptCount === 1 ? "conta" : "contas"}</span>} />
          )}
          <ReserveDialog state={edit} onClose={() => setEdit(null)} keptCount={d.keptCount} />
        </>
      )}
    </SettingGroup>
  );
}

/** Regras próprias de retenção: tabela com os sellers, "Alterar" e menu com "Remover regra própria". A linha abre a ficha do seller. */
export function ReserveExceptions({ onOpenSeller }: { onOpenSeller: (userId: string) => void }) {
  const qc = useQueryClient();
  const q = useAdminReserve();
  const [edit, setEdit] = useState<ReserveDialogState | null>(null);
  const [remove, setRemove] = useState<ReserveSeller | null>(null);
  const [lastRemove, setLastRemove] = useState<ReserveSeller | null>(null);
  const d = q.data;
  const rows = d?.sellers ?? [];
  const total = d ? d.sellersTotal ?? rows.length : 0;
  // Servidor com o total: corta só quando o total passa da lista. Sem o total: lista cheia pode ter mais.
  const capped = d?.sellersTotal != null ? total > rows.length : rows.length >= RESERVE_LIST_CAP;

  const columns: Column<ReserveSeller>[] = [
    { key: "who", header: "Seller", cell: (s) => <IdentityCell primary={s.name} secondary={s.email && s.email !== s.name ? s.email : undefined} /> },
    { key: "rule", header: "Regra", cell: (s) => ruleSummary(s) },
    {
      key: "act", header: "", align: "end", cell: (s) => (
        <RowActions>
          <AdminButton size="sm" aria-label={`Alterar regra de ${s.name}`} onClick={() => setEdit({ target: "seller", seller: { user_id: s.user_id, name: s.name, email: s.email }, rule: s, own: true })}>Alterar</AdminButton>
          <RowMenu label={`Mais ações da regra de ${s.name}`} items={[
            { label: "Abrir ficha do seller", onSelect: () => onOpenSeller(s.user_id) },
            { label: "Remover regra própria", danger: true, separatorBefore: true, onSelect: () => { setLastRemove(s); setRemove(s); } },
          ]} />
        </RowActions>
      ),
    },
  ];

  return (
    <Section title="Retenção própria" count={d ? (d.sellersTotal == null && capped ? `${RESERVE_LIST_CAP}+` : count(total)) : undefined}
      description="Sellers com uma regra definida pela equipe, no lugar da regra da plataforma."
      action={d ? <AdminButton size="sm" onClick={() => setEdit({ target: "seller", seller: null, rule: d.global })}>Adicionar regra própria</AdminButton> : undefined}>
      <DataTable<ReserveSeller> caption="Sellers com retenção própria" columns={columns} rows={rows} rowKey={(s) => s.user_id}
        onRowClick={(s) => onOpenSeller(s.user_id)} rowLabel={(s) => `Abrir ficha de ${s.name}`}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar a retenção de saldo.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={<EmptyState icon={ShieldCheck} title="Nenhum seller com regra própria" text="Todos seguem a regra da plataforma." />}
        footer={capped ? <span className="au-pager-text">{d?.sellersTotal != null
          ? `Mostrando ${count(rows.length)} de ${count(total)}, as mudadas por último.`
          : `Mostrando as ${RESERVE_LIST_CAP} mudadas por último. Pode haver mais.`}</span> : undefined} />
      {d && <>
        <ReserveDialog state={edit} onClose={() => setEdit(null)} keptCount={d.keptCount} existing={d.sellers} />
        <RemoveReserveDialog seller={remove} last={lastRemove} onClose={() => setRemove(null)} globalRule={d.global} onDone={() => void qc.invalidateQueries({ queryKey: RESERVE_KEY })} />
      </>}
    </Section>
  );
}

/** Tira a regra própria de um seller (também usado na ficha do seller). */
export function RemoveReserveDialog({ seller, last, onClose, globalRule, onDone }: { seller: { user_id: string; name: string } | null; last: { user_id: string; name: string } | null; onClose: () => void; globalRule: ReserveRule; onDone?: () => void }) {
  const who = (seller ?? last)?.name ?? "este seller";
  return (
    <ReasonDialog open={!!seller} onClose={onClose} icon={<Trash2 className="h-5 w-5" />} title="Remover a regra própria?" subtitle={who}
      confirmLabel="Remover regra" danger reason="required" presets={["Voltar ao padrão", "Regra não é mais necessária"]}
      confirmText={`Remover a regra própria de retenção de ${who}: ele volta para a regra da plataforma (${ruleSummary(globalRule)}).`}
      onSubmit={async (reason) => {
        await callRpc("admin_clear_reserve", { _user_id: (seller ?? last)!.user_id, _reason: reason });
        toast.success("Regra própria removida. O seller foi avisado.");
        onDone?.();
      }}>
      <p className="text-[14px] leading-relaxed text-foreground/90">
        {who} volta a seguir a regra da plataforma ({ruleSummary(globalRule)}) nas próximas vendas e é avisado. O que já está retido mantém a data que tinha.
      </p>
    </ReasonDialog>
  );
}
