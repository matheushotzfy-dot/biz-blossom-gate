import { useState } from "react";
import { useMutation, type UseQueryResult } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { DataTable, EmptyState, IdentityCell, Notice, RowActions, RowMenu, StatusBadge, count, type Column } from "@/features/admin-ui";
import { friendlyError } from "@/lib/friendlyError";
import { safeNavigationUrl } from "@/lib/safeUrl";
import { callRpc, useRefreshRewards } from "./rewardsApi";
import { brl0, tierOrderProblem, type TierItem } from "./rewardsModel";

const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

function Thumb({ url, name }: { url: string | null; name: string }) {
  const [broken, setBroken] = useState(false);
  const safe = url ? safeNavigationUrl(url) : null;
  return (
    <span className="apr-thumb" aria-hidden>
      {safe && !broken ? <img src={safe} alt={`Imagem de ${name}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <Trophy />}
    </span>
  );
}

/** As peças da página de Premiações dos sellers: meta, quem chegou nela, pedidos e se aparecem. Clicar edita. */
export function TiersPanel({ q, onEdit }: { q: UseQueryResult<TierItem[]>; onEdit: (t: TierItem) => void }) {
  const refresh = useRefreshRewards();
  const { ask, dialog: confirmDialog } = useConfirm();
  const sensitive = useSensitiveConfirm("Confirme sua senha");
  const [serverError, setServerError] = useState<string | null>(null);

  const save = (t: TierItem, active: boolean) => callRpc("admin_save_award_tier", {
    _id: t.id, _create: false, _title: t.title, _tier: t.tier, _value: t.value, _description: t.description, _phrase: t.phrase, _rewards: t.rewards, _image_url: t.image_url, _is_active: active,
  });

  const move = useMutation({
    mutationFn: (a: { id: string; dir: "up" | "down" }) => callRpc("admin_move_award_tier", { _id: a.id, _dir: a.dir }),
    onSuccess: () => refresh(),
    onError: (e) => setServerError(friendlyError(e, "Não foi possível mudar a ordem.")),
  });
  const hide = useMutation({
    mutationFn: (t: TierItem) => save(t, false),
    onSuccess: (_d, t) => { toast.success(`“${t.title}” ficou oculta. Os sellers não veem mais esta peça.`); refresh(); },
    onError: (e) => setServerError(friendlyError(e, "Não foi possível ocultar a peça.")),
  });
  const show = useMutation({
    mutationFn: (t: TierItem) => save(t, true),
    onSuccess: (_d, t) => { toast.success(`“${t.title}” está no ar para os sellers.`); refresh(); },
    onError: (e) => setServerError(friendlyError(e, "Não foi possível mostrar a peça.")),
  });
  const remove = useMutation({
    mutationFn: (t: TierItem) => callRpc("admin_delete_award_tier", { _id: t.id }),
    onSuccess: (_d, t) => { toast.success(`“${t.title}” foi apagada.`); refresh(); },
    onError: (e) => setServerError(friendlyError(e, "Não foi possível apagar a peça.")),
  });

  const items = q.data ?? [];
  const busy = move.isPending || hide.isPending || show.isPending || remove.isPending;
  const live = items.filter((t) => t.is_active);
  const order = tierOrderProblem(items);

  const onHide = async (t: TierItem) => {
    setServerError(null);
    const last = live.length === 1 && live[0].id === t.id;
    const base = t.claims.open > 0
      ? `${plural(t.claims.open, "pedido em andamento segue", "pedidos em andamento seguem")} normalmente, mas ninguém novo consegue pedir esta peça.`
      : "Os sellers deixam de ver e de pedir esta peça. Os pedidos já feitos não mudam.";
    const ok = await ask({
      title: `Ocultar “${t.title}”?`, tone: "warning", confirmLabel: "Ocultar peça", icon: <EyeOff className="h-5 w-5" />,
      description: last ? `${base} Esta é a última peça no ar: sem nenhuma, a página do seller volta a mostrar as sete peças padrão do app, e o pedido delas é recusado.` : base,
    });
    if (ok) hide.mutate(t);
  };
  const onShow = (t: TierItem) => {
    setServerError(null);
    const who = t.reached > 0 ? ` ${plural(t.reached, "seller já bateu esta meta e passa", "sellers já bateram esta meta e passam")} a poder pedir.` : " Nenhum seller bateu esta meta ainda.";
    sensitive.confirm(`Ligar “${t.title}” (meta ${brl0(t.value)}) para todos os sellers.${who}`, async () => { await show.mutateAsync(t).catch(() => undefined); });
  };
  const onDelete = (t: TierItem) => {
    setServerError(null);
    sensitive.confirm(`Apagar “${t.title}” de vez. Isso não pode ser desfeito.`, async () => { await remove.mutateAsync(t).catch(() => undefined); });
  };

  const columns: Column<TierItem>[] = [
    {
      key: "tier", header: "Peça", cell: (t) => (
        <span className="apr-piece"><Thumb url={t.image_url} name={t.title} /><IdentityCell primary={t.title} secondary={t.tier || undefined} /></span>
      ),
    },
    { key: "value", header: "Meta", align: "end", tabular: true, card: "aside", cell: (t) => brl0(t.value) },
    { key: "reached", header: "Bateram a meta", align: "end", tabular: true, cell: (t) => count(t.reached) },
    {
      key: "waiting", header: "Ainda não pediram", align: "end", tabular: true,
      cell: (t) => <span className="apr-num" data-tone={t.is_active && t.waiting_to_claim > 0 ? "warn" : undefined}>{count(t.waiting_to_claim)}</span>,
    },
    { key: "claims", header: "Pedidos", align: "end", tabular: true, cell: (t) => (t.claims.open > 0 ? `${count(t.claims.total)}, ${count(t.claims.open)} em andamento` : count(t.claims.total)) },
    { key: "state", header: "Situação", card: "hide", cell: (t) => <StatusBadge tone={t.is_active ? "good" : "neutral"}>{t.is_active ? "No ar" : "Oculta"}</StatusBadge> },
    {
      key: "act", header: "", align: "end", cell: (t) => {
        const i = items.indexOf(t);
        return (
          <RowActions>
            <RowMenu label={`Mais ações de ${t.title}`} items={[
              { label: "Editar peça", icon: Pencil, onSelect: () => onEdit(t) },
              t.is_active ? { label: "Ocultar peça", icon: EyeOff, disabled: busy, onSelect: () => void onHide(t) } : { label: "Mostrar peça", icon: Eye, disabled: busy, onSelect: () => onShow(t) },
              { label: "Subir na ordem", icon: ArrowUp, separatorBefore: true, disabled: busy || i === 0, onSelect: () => { setServerError(null); move.mutate({ id: t.id, dir: "up" }); } },
              { label: "Descer na ordem", icon: ArrowDown, disabled: busy || i === items.length - 1, onSelect: () => { setServerError(null); move.mutate({ id: t.id, dir: "down" }); } },
              { label: t.claims.total > 0 ? "Apagar peça: tem pedidos, só dá para ocultar" : "Apagar peça", icon: Trash2, danger: true, separatorBefore: true, disabled: busy || t.claims.total > 0, onSelect: () => onDelete(t) },
            ]} />
          </RowActions>
        );
      },
    },
  ];

  return (
    <>
      {serverError && <Notice tone="bad">{serverError}</Notice>}
      {q.isError && q.data && <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não foi possível atualizar as peças. A lista é da última leitura.</Notice>}
      {items.length > 0 && live.length === 0 && (
        <Notice tone="warn" details="Sem nenhuma peça no ar, a página do seller cai nas sete peças padrão do app, com as metas e os textos fixos do código. Quem bateu uma dessas metas vê o botão de resgatar e o pedido é recusado, porque a peça não existe aqui.">
          Nenhuma peça está no ar: os sellers veem as sete peças padrão do app, e o pedido delas é recusado.
        </Notice>
      )}
      {order && <Notice tone="warn">“{order.piece}” tem meta menor que “{order.after}” e aparece depois dela. O seller vê a próxima peça pela ordem da lista: use Subir no menu da peça.</Notice>}

      <DataTable<TierItem>
        caption="Peças de premiação"
        columns={columns}
        rows={items}
        rowKey={(t) => t.id}
        onRowClick={onEdit}
        rowLabel={(t) => `Editar a peça ${t.title}`}
        cardMeta={(t) => <StatusBadge tone={t.is_active ? "good" : "neutral"}>{t.is_active ? "No ar" : "Oculta"}</StatusBadge>}
        loading={q.isPending}
        stale={q.isPlaceholderData}
        error={q.isError && !q.data ? { title: "Não foi possível carregar as peças.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
        empty={<EmptyState icon={Trophy} title="Nenhuma peça cadastrada" text="Os sellers veem as sete peças padrão do app. Use “Nova peça” para passar a controlar a lista." />}
      />
      {confirmDialog}
      {sensitive.dialog}
    </>
  );
}
