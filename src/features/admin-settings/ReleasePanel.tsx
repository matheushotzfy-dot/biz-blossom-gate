import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FieldLabel } from "@/components/seller-ui/form";
import {
  AdminButton, DataTable, EmptyState, IdentityCell, RowActions, RowMenu, Section, Segmented, SettingRow, count, type Column,
} from "@/features/admin-ui";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { Chip } from "./Chip";
import { ReasonDialog } from "./ReasonDialog";
import { SellerPicker } from "./SellerPicker";
import { SETTINGS_KEY, callRpc } from "./settingsApi";
import { RELEASE_OPTIONS, REASON_PRESETS, changedBy, releaseLabel, whenLabel, type ReleaseOverride, type SettingsData } from "./settingsModel";
import "./settings.css";

const RELEASE_SEGMENTS = RELEASE_OPTIONS.map((d) => ({ value: String(d), label: releaseLabel(d) }));

/** Prazo padrão do cartão: uma linha de configuração. Trocar o prazo pede motivo e senha. */
export function ReleaseDefaultRow({ data }: { data: SettingsData }) {
  const qc = useQueryClient();
  const r = data.release;
  const [pick, setPick] = useState<number | null>(null);
  // guarda o último alvo para o texto não sumir durante a animação de fechar
  const [lastPick, setLastPick] = useState<number>(r.globalDays);
  return (
    <>
      <SettingRow label="Prazo padrão"
        hint={<>Quanto tempo a venda no cartão fica retida antes de virar saldo. Vale para as vendas feitas depois da mudança. {r.updatedAt ? changedBy("Alterado", r.updatedAt, r.updatedBy) : "Prazo de fábrica, ainda não alterado."}</>}
        control={<Segmented label="Prazo padrão do cartão" value={String(r.globalDays)} options={RELEASE_SEGMENTS}
          onChange={(v) => { const d = Number(v); if (d !== r.globalDays) { setLastPick(d); setPick(d); } }} />} />
      <ReasonDialog open={pick !== null} onClose={() => setPick(null)} icon={<CalendarClock className="h-5 w-5" />} title="Mudar o prazo padrão?"
        subtitle={`De ${releaseLabel(r.globalDays)} para ${releaseLabel(lastPick)}`} confirmLabel="Mudar prazo" reason="required" presets={REASON_PRESETS.release}
        confirmText={`Prazo padrão do cartão: de ${releaseLabel(r.globalDays)} para ${releaseLabel(lastPick)}. Vale para as vendas feitas daqui para frente, em todos os sellers sem prazo próprio.`}
        onSubmit={async (reason) => {
          await callRpc("admin_set_card_release", { _user_id: null, _days: lastPick, _reason: reason });
          toast.success(`Prazo padrão agora é ${releaseLabel(lastPick)}.`);
          await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">
          As próximas vendas no cartão ficam retidas por {lastPick === 1 ? "1 dia" : `${lastPick} dias`}. Sellers com prazo próprio não mudam, e as vendas já feitas mantêm a data de liberação que tinham.
        </p>
      </ReasonDialog>
    </>
  );
}

const sellerOf = (o: ReleaseOverride): SellerHit => ({ user_id: o.user_id, name: o.name, email: o.email });

/** Exceções de prazo: tabela com os sellers que têm prazo próprio. A linha abre a ficha do seller. */
export function ReleaseExceptions({ data, onOpenSeller }: { data: SettingsData; onOpenSeller: (userId: string) => void }) {
  const qc = useQueryClient();
  const r = data.release;
  const [edit, setEdit] = useState<{ seller: SellerHit | null; days: number | null } | null>(null);
  const [remove, setRemove] = useState<ReleaseOverride | null>(null);
  const [lastRemove, setLastRemove] = useState<ReleaseOverride | null>(null);

  const columns: Column<ReleaseOverride>[] = [
    { key: "who", header: "Seller", cell: (o) => <IdentityCell primary={o.name} secondary={o.email && o.email !== o.name ? o.email : undefined} /> },
    { key: "days", header: "Prazo", tabular: true, card: "aside", cell: (o) => <span className="cfg-value" aria-label={`Prazo de ${o.name}: ${releaseLabel(o.days)}`}>{releaseLabel(o.days)}</span> },
    { key: "since", header: "Desde", tabular: true, soft: true, cell: (o) => (o.updated_at ? whenLabel(o.updated_at) : "Sem data") },
    {
      key: "act", header: "", align: "end", cell: (o) => (
        <RowActions>
          <AdminButton size="sm" aria-label={`Alterar prazo de ${o.name}`} onClick={() => setEdit({ seller: sellerOf(o), days: o.days })}>Alterar</AdminButton>
          <RowMenu label={`Mais ações do prazo de ${o.name}`} items={[
            { label: "Abrir ficha do seller", onSelect: () => onOpenSeller(o.user_id) },
            { label: "Remover prazo próprio", danger: true, separatorBefore: true, onSelect: () => { setLastRemove(o); setRemove(o); } },
          ]} />
        </RowActions>
      ),
    },
  ];

  return (
    <Section title="Prazo do cartão próprio" count={count(r.overridesTotal)}
      description={r.overridesTotal === 0 ? `Todos seguem ${releaseLabel(r.globalDays)}.` : `No lugar do padrão, ${releaseLabel(r.globalDays)}.`}
      action={<AdminButton size="sm" onClick={() => setEdit({ seller: null, days: null })}>Adicionar exceção</AdminButton>}>
      <DataTable<ReleaseOverride> caption="Sellers com prazo do cartão próprio" columns={columns} rows={r.overrides} rowKey={(o) => o.user_id}
        onRowClick={(o) => onOpenSeller(o.user_id)} rowLabel={(o) => `Abrir ficha de ${o.name}`}
        empty={<EmptyState icon={CalendarClock} title="Nenhum seller com prazo próprio" text={`Todos seguem ${releaseLabel(r.globalDays)}.`} />}
        footer={r.overridesTotal > r.overrides.length ? <span className="au-pager-text">Mostrando os {r.overrides.length} mais recentes de {count(r.overridesTotal)}.</span> : undefined} />

      <SellerDialog state={edit} onClose={() => setEdit(null)} globalDays={r.globalDays} />
      <ReasonDialog open={!!remove} onClose={() => setRemove(null)} icon={<Trash2 className="h-5 w-5" />} title="Remover o prazo próprio?"
        subtitle={lastRemove?.name} confirmLabel="Remover prazo" danger reason="required" presets={REASON_PRESETS.release}
        confirmText={`Remover o prazo próprio de ${lastRemove?.name ?? "este seller"}: ele volta ao padrão, ${releaseLabel(r.globalDays)}.`}
        onSubmit={async (reason) => {
          await callRpc("admin_clear_card_release", { _user_id: lastRemove!.user_id, _reason: reason });
          toast.success("Prazo próprio removido. O seller foi avisado.");
          await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
        }}>
        <p className="text-[14px] leading-relaxed text-foreground/90">
          {lastRemove?.name} volta ao prazo padrão ({releaseLabel(r.globalDays)}) nas próximas vendas e é avisado. As vendas já feitas mantêm a data que tinham.
        </p>
      </ReasonDialog>
    </Section>
  );
}

const ChipRow = ({ value, onPick, label }: { value: number | null; onPick: (d: number) => void; label: string }) => (
  <div role="group" aria-label={label} className="flex flex-wrap gap-2">
    {RELEASE_OPTIONS.map((d) => <Chip key={d} active={d === value} onClick={() => onPick(d)} className="min-w-[72px] tabular-nums">{releaseLabel(d)}</Chip>)}
  </div>
);

/** Prazo próprio de um seller (também usado na ficha do seller, em Sellers). */
export function SellerDialog({ state, onClose, globalDays, onSaved }: { state: { seller: SellerHit | null; days: number | null } | null; onClose: () => void; globalDays: number | null; onSaved?: () => void }) {
  const qc = useQueryClient();
  const open = !!state;
  const editing = !!state?.seller;
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (state) { setSeller(state.seller); setDays(state.days); setTouched(false); } }, [state]);

  // O servidor recusa o mesmo prazo ("esse já é o prazo deste seller"): avisa antes de pedir motivo e senha.
  const same = editing && state?.days !== null && days === state?.days;
  const problem = !seller ? "Escolha o seller." : days === null ? "Escolha o prazo." : same ? "Esse já é o prazo deste seller." : null;
  return (
    <ReasonDialog open={open} onClose={onClose} icon={<CalendarClock className="h-5 w-5" />} title={editing ? "Alterar o prazo do seller" : "Adicionar exceção de prazo"}
      subtitle="Vale só para ele, nas próximas vendas no cartão." confirmLabel="Salvar prazo" reason="required" presets={REASON_PRESETS.release}
      extraProblem={problem} onTouched={() => setTouched(true)}
      confirmText={`Prazo do cartão de ${seller?.name ?? "seller"}: ${days === null ? "" : releaseLabel(days)}. Vale para as vendas feitas daqui para frente.`}
      onSubmit={async (reason) => {
        await callRpc("admin_set_card_release", { _user_id: seller!.user_id, _days: days, _reason: reason });
        toast.success(`Prazo de ${seller!.name} agora é ${releaseLabel(days!)}. O seller foi avisado.`);
        await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
        onSaved?.();
      }}>
      {editing ? (
        <div>
          <FieldLabel>Seller</FieldLabel>
          <p className="text-[14.5px] font-bold text-foreground">{seller?.name}</p>
          {seller?.email && <p className="text-[13px] text-muted-foreground">{seller.email}</p>}
        </div>
      ) : (
        <SellerPicker id="settings-release-seller" value={seller} onChange={setSeller} error={touched && !seller ? "Escolha o seller." : null} />
      )}
      <div>
        <FieldLabel hint={globalDays ? `O padrão da plataforma é ${releaseLabel(globalDays)}.` : undefined}>Prazo</FieldLabel>
        <ChipRow value={days} label="Prazo do seller" onPick={setDays} />
        {touched && days === null && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">Escolha o prazo.</p>}
        {touched && same && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">Esse já é o prazo deste seller.</p>}
      </div>
    </ReasonDialog>
  );
}
