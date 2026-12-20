import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Landmark, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ChoiceGrid, FieldLabel } from "@/components/seller-ui/form";
import {
  AdminButton, AdminPage, DataTable, DetailSheet, EmptyState, IdentityCell, InfoList, MoneyCell, Notice, ResultCount, Segmented, SheetSection, Stat, StatRow,
  StatusBadge, Toolbar, count, money, percent, useLastValue, type Column, type Tone,
} from "@/features/admin-ui";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { ReasonDialog } from "@/features/admin-settings/ReasonDialog";
import { SellerPicker } from "@/features/admin-settings/SellerPicker";
import { friendlyError } from "@/lib/friendlyError";
import type { Tables } from "@/integrations/supabase/types";
import { rpcErrorMessage } from "./types";

export interface AcqRow { id: string; name: string; is_active: boolean; priority: number | null; allow_failover: boolean; health_status: string | null; is_default: boolean; fee_percent: number; fee_fixed: number; sellers: number; tx_total: number; tx_paid: number; gross: number; acquirer_fee: number }
interface Overview { default_id: string | null; sellers_on_default: number; acquirers: AcqRow[] }
interface SellerAcq { current: { id?: string; name: string } | null }

/** Janela fixa da tabela (a função recebe o período; a tela usa sempre os últimos 30 dias e diz isso). */
export const ACQ_WINDOW_DAYS = 30;

const HEALTH: Record<string, { label: string; tone: Tone }> = {
  online: { label: "Online", tone: "good" },
  degraded: { label: "Instável", tone: "warn" },
  offline: { label: "Fora do ar", tone: "bad" },
  maintenance: { label: "Em manutenção", tone: "neutral" },
};
/** Situação mostrada na tabela: desligada vence a saúde reportada; valor que o banco não conhece não aparece cru. */
export function acquirerStatus(a: Pick<AcqRow, "is_active" | "health_status">): { label: string; tone: Tone } {
  if (!a.is_active) return { label: "Desligada", tone: "neutral" };
  return HEALTH[a.health_status ?? "online"] ?? { label: "Situação desconhecida", tone: "neutral" };
}
/** Papel na ordem: a padrão é a primeira ativa da lista; "reserva" é a marcação `allow_failover` da adquirente ativa. */
export const acquirerRole = (a: Pick<AcqRow, "is_default" | "is_active" | "allow_failover">) =>
  a.is_default ? "Padrão agora" : a.is_active && a.allow_failover ? "Reserva" : null;
export const conversion = (paid: number, total: number) => (total > 0 ? (paid * 100) / total : 0);

type Filter = "all" | "active" | "off";

/** Adquirentes: ordem, situação e desempenho dos últimos 30 dias, e a troca da adquirente de um seller. */
export default function AcquirersPanel(_props: { profiles?: Tables<"profiles">[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<AcqRow | null>(null);
  const [swap, setSwap] = useState(false);

  const q = useQuery({ queryKey: ["acq-overview"], staleTime: 30_000, queryFn: async () => {
    const to = new Date(); const from = new Date(Date.now() - ACQ_WINDOW_DAYS * 86400000);
    const { data, error } = await supabase.rpc("get_acquirer_overview", { _from: from.toISOString(), _to: to.toISOString() });
    if (error) throw new Error(rpcErrorMessage(error));
    return data as unknown as Overview;
  } });

  const all = q.data?.acquirers ?? [];
  const active = all.filter((a) => a.is_active);
  const rows = filter === "active" ? active : filter === "off" ? all.filter((a) => !a.is_active) : all;
  const paid = all.reduce((n, a) => n + a.tx_paid, 0);
  const tries = all.reduce((n, a) => n + a.tx_total, 0);
  const def = all.find((a) => a.is_default);
  const dash = q.isError ? "Indisponível" : "Carregando";

  const columns: Column<AcqRow>[] = [
    { key: "name", header: "Adquirente", cell: (a) => <IdentityCell primary={a.name} secondary={acquirerRole(a) ?? undefined} /> },
    { key: "order", header: "Ordem", tabular: true, card: "hide", cell: (a) => (a.priority ?? "Sem ordem") },
    { key: "status", header: "Situação", card: "hide", cell: (a) => { const s = acquirerStatus(a); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    { key: "sellers", header: "Sellers", align: "end", tabular: true, cell: (a) => count(a.sellers) },
    { key: "paid", header: "Aprovadas", align: "end", tabular: true, cell: (a) => `${count(a.tx_paid)} de ${count(a.tx_total)}` },
    { key: "conv", header: "Conversão", align: "end", tabular: true, cell: (a) => percent(conversion(a.tx_paid, a.tx_total)) },
    { key: "gross", header: "Volume", align: "end", card: "aside", cell: (a) => <MoneyCell value={money(a.gross)} tone={a.gross === 0 ? "soft" : undefined} /> },
  ];

  return (
    <AdminPage title="Adquirentes" description="Por onde as vendas são processadas. A padrão é a primeira ativa da lista."
      actions={all.length > 0 ? <AdminButton variant="primary" icon={Shuffle} onClick={() => setSwap(true)}>Trocar adquirente de um seller</AdminButton> : undefined}>
      <StatRow cols={4} label="Adquirentes">
        <Stat label="Ativas" value={q.data ? count(active.length) : "—"} hint={q.data ? `de ${count(all.length)} ${all.length === 1 ? "cadastrada" : "cadastradas"}` : dash} tone={q.data && active.length === 0 ? "warn" : "neutral"} />
        <Stat label="Padrão agora" value={q.data ? def?.name ?? "Nenhuma" : "—"} hint={q.data ? "primeira ativa da lista" : dash} />
        <Stat label="Sellers na padrão" value={q.data ? count(q.data.sellers_on_default) : "—"} hint={q.data ? "sem adquirente própria" : dash} />
        <Stat label="Conversão" value={q.data ? percent(conversion(paid, tries)) : "—"} hint={q.data ? `${count(paid)} aprovadas de ${count(tries)} em ${ACQ_WINDOW_DAYS} dias` : dash} />
      </StatRow>

      <Toolbar label="Filtrar adquirentes" end={<ResultCount>Desempenho dos últimos {ACQ_WINDOW_DAYS} dias</ResultCount>}>
        <Segmented<Filter> label="Situação" value={filter} onChange={setFilter} options={[
          { value: "all", label: "Todas", count: q.data ? all.length : null },
          { value: "active", label: "Ativas", count: q.data ? active.length : null },
          { value: "off", label: "Desligadas", count: q.data ? all.length - active.length : null },
        ]} />
      </Toolbar>

      <DataTable<AcqRow> caption="Adquirentes, em ordem" columns={columns} rows={rows} rowKey={(a) => a.id}
        onRowClick={setOpen} rowLabel={(a) => `Abrir ${a.name}`}
        cardMeta={(a) => <><StatusBadge tone={acquirerStatus(a).tone}>{acquirerStatus(a).label}</StatusBadge><span>Ordem {a.priority ?? "sem ordem"}</span></>}
        loading={q.isPending}
        error={q.isError ? { title: "Não foi possível carregar as adquirentes.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={all.length === 0
          ? <EmptyState icon={Landmark} title="Nenhuma adquirente cadastrada ainda" text="Sem adquirente os checkouts ficam indisponíveis e nenhuma cobrança é processada." />
          : <EmptyState icon={Landmark} title="Nenhuma adquirente nesta situação" action={{ label: "Ver todas", onClick: () => setFilter("all") }} />} />

      <AcquirerSheet row={open} onClose={() => setOpen(null)} />
      <SwapDialog open={swap} onClose={() => setSwap(false)} acquirers={all} />
    </AdminPage>
  );
}

function AcquirerSheet({ row, onClose }: { row: AcqRow | null; onClose: () => void }) {
  const a = useLastValue(row);
  if (!a) return null;
  const s = acquirerStatus(a);
  return (
    <DetailSheet open={!!row} onClose={onClose} title={a.name} subtitle={acquirerRole(a) ?? (a.is_active ? "Ativa" : "Desligada")} badge={{ tone: s.tone, label: s.label }}>
      <div className="au-sheet-hero"><div><p>Volume aprovado em {ACQ_WINDOW_DAYS} dias</p><b>{money(a.gross)}</b></div></div>
      <SheetSection title="Desempenho">
        <InfoList items={[
          { label: "Aprovadas", value: `${count(a.tx_paid)} de ${count(a.tx_total)}` },
          { label: "Conversão", value: percent(conversion(a.tx_paid, a.tx_total)) },
          { label: "Custo no período", value: money(a.acquirer_fee) },
        ]} />
      </SheetSection>
      <SheetSection title="Cadastro">
        <InfoList items={[
          { label: "Ordem", value: a.priority ?? "Sem ordem" },
          { label: "Taxa", value: `${Number(a.fee_percent ?? 0).toLocaleString("pt-BR")}% mais ${money(a.fee_fixed)}` },
          { label: "Marcada como reserva", value: a.allow_failover ? "Sim" : "Não" },
          { label: "Sellers com ela", value: count(a.sellers) },
        ]} />
      </SheetSection>
      <SheetSection>
        <Notice tone="info">Ligar, desligar, mudar a ordem e a taxa de uma adquirente ainda não são feitos por esta tela.</Notice>
      </SheetSection>
    </DetailSheet>
  );
}

const PRESETS = ["Muitas recusas na adquirente atual", "Pedido do seller", "Teste de adquirente"] as const;

/**
 * Trocar a adquirente de um seller: busca no servidor (antes só os 2.000 perfis carregados pela casca), adquirente de
 * hoje lida na hora (`get_seller_acquirer_history`, antes vinha do cache da casca e ficava velha depois de salvar),
 * a mesma adquirente é recusada antes da senha, e motivo e senha passam pelo `ReasonDialog`.
 */
function SwapDialog({ open, onClose, acquirers }: { open: boolean; onClose: () => void; acquirers: AcqRow[] }) {
  const qc = useQueryClient();
  const [seller, setSeller] = useState<SellerHit | null>(null);
  const [target, setTarget] = useState("default");
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (open) { setSeller(null); setTarget("default"); setTouched(false); } }, [open]);

  const cur = useQuery({
    queryKey: ["acq-seller-current", seller?.user_id], enabled: open && !!seller, staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_seller_acquirer_history", { _user_id: seller!.user_id });
      if (error) throw new Error(rpcErrorMessage(error));
      return (data ?? { current: null }) as unknown as SellerAcq;
    },
  });
  // sem adquirente própria = "default"; resposta sem id cai no nome (nunca supõe que é a padrão)
  const current = cur.data?.current ?? null;
  const currentId = !cur.data ? null : !current ? "default" : current.id ?? acquirers.find((a) => a.name === current.name)?.id ?? null;
  const active = acquirers.filter((a) => a.is_active);
  const options = useMemo(() => [
    { value: "default", label: "Padrão da plataforma", description: currentId === "default" ? "É a que ele usa hoje." : "Segue a primeira ativa da lista." },
    ...active.map((a) => ({ value: a.id, label: a.name, description: currentId === a.id ? "É a que ele usa hoje." : acquirerStatus(a).label })),
  ], [active, currentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetName = target === "default" ? "a padrão da plataforma" : acquirers.find((a) => a.id === target)?.name ?? "a nova adquirente";
  const problem = !seller ? "Escolha o seller." : cur.isPending ? "Carregando a adquirente atual." : cur.isError ? "Não foi possível ler a adquirente atual." : target === currentId ? "Esse seller já usa essa adquirente." : null;

  return (
    <ReasonDialog open={open} onClose={onClose} icon={<Shuffle className="h-5 w-5" />} title="Trocar adquirente de um seller"
      subtitle="As vendas antigas continuam marcadas na adquirente em que foram feitas." confirmLabel="Salvar troca" reason="required" presets={PRESETS}
      extraProblem={problem} onTouched={() => setTouched(true)}
      confirmText={`Trocar a adquirente de ${seller?.name ?? "seller"} para ${targetName}. Vendas antigas continuam marcadas na adquirente em que foram feitas.`}
      onSubmit={async (reason) => {
        const { error } = await supabase.rpc("admin_set_seller_acquirer", { _seller_id: seller!.user_id, _new_acquirer_id: target === "default" ? undefined : target, _reason: reason });
        if (error) throw new Error(rpcErrorMessage(error));
        toast.success(`Adquirente de ${seller!.name} trocada para ${targetName}.`);
        await Promise.all([qc.invalidateQueries({ queryKey: ["acq-overview"] }), qc.invalidateQueries({ queryKey: ["seller-acq"] }), qc.invalidateQueries({ queryKey: ["acq-seller-current"] })]);
      }}>
      <SellerPicker id="acq-seller" value={seller} onChange={setSeller} error={touched && !seller ? "Escolha o seller." : null} />
      {seller && (
        <div>
          <FieldLabel hint={cur.isError ? undefined : cur.data ? `Hoje: ${cur.data.current?.name ?? "padrão da plataforma"}.` : "Lendo a adquirente de hoje."}>Nova adquirente</FieldLabel>
          {cur.isError
            ? <p role="alert" className="text-[13px] font-medium text-destructive">Não foi possível ler a adquirente atual. <button type="button" className="underline" onClick={() => void cur.refetch()}>Tentar de novo</button></p>
            : <ChoiceGrid label="Nova adquirente" columns={1} value={target} onChange={setTarget} options={options} />}
          {touched && problem && !cur.isError && !cur.isPending && <p role="alert" className="mt-1.5 text-[12.5px] font-medium text-destructive">{problem}</p>}
        </div>
      )}
    </ReasonDialog>
  );
}
