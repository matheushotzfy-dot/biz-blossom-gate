import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Power, PowerOff, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useReason } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { AdminButton, DetailSheet, ErrorState, InfoList, Notice, RowMenu, SkeletonRows, ViewTabs, count, money, useLastValue } from "@/features/admin-ui";
import { LIST_REFRESH_MS, niceError } from "@/features/admin-corridas/shared";
import "@/features/admin-corridas/corridas.css";
import { GoalDialog } from "./GoalDialog";
import { GoalHistory, GoalRanking } from "./GoalRanking";
import { DETAIL_KEY, callRpc, useRefreshGoals } from "./goalsApi";
import { LIMITS, brl, goalTag, parseGoalDetail, periodText, phaseLine, phaseOf, plural, type AwardStep, type GoalCore, type GoalDetail, type RankRow } from "./goalsModel";

type View = "ranking" | "historico";
const DONE: Record<string, string> = { paid: "Prêmio marcado como entregue.", cancelled: "Prêmio cancelado.", pending: "Prêmio reaberto." };

/** Ficha da meta: valor, prêmio, quem bateu (com a entrega de cada um) e o histórico. */
export function GoalSheet({ id, open, seed, now, onClose, onDeleted }: {
  id: string; open: boolean; seed: GoalCore | null; now: number; onClose: () => void; onDeleted: (id: string) => void;
}) {
  const refresh = useRefreshGoals();
  const [view, setView] = useState<View>("ranking");
  const [problem, setProblem] = useState<string | null>(null);
  // Apagada: a ficha desliza para fora sem reler o que acabou de sumir (bug B15).
  const [gone, setGone] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const { ask, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm("Confirme sua senha");

  const q = useQuery({
    queryKey: [...DETAIL_KEY, id],
    queryFn: async () => parseGoalDetail(await callRpc("get_admin_goal_detail", { _id: id })),
    enabled: !gone,
    refetchInterval: open && !gone ? LIST_REFRESH_MS : false,
  });
  const d: GoalDetail | null = useLastValue(q.data ?? null);
  const goal = d?.goal ?? seed;
  const fail = (fallback: string) => (e: unknown) => setProblem(niceError(e, fallback));

  const setActive = useMutation({
    mutationFn: (active: boolean) => callRpc("admin_set_goal_active", { _id: id, _active: active }),
    onSuccess: (_d, active) => { toast.success(active ? "Meta ativada." : "Meta desativada."); refresh(); },
    onError: fail("Não foi possível mudar a situação da meta. Nada mudou."),
  });
  const remove = useMutation({
    mutationFn: (reason: string) => callRpc("admin_delete_goal", { _id: id, _reason: reason }),
    onSuccess: () => { toast.success(`“${goal?.title ?? "Meta"}” foi apagada.`); setGone(true); onDeleted(id); },
    onError: fail("Não foi possível apagar a meta. Nada mudou."),
  });
  const apply = useMutation({
    mutationFn: (a: { row: RankRow; to: string; note: string }) => callRpc("admin_set_goal_award", { _goal_id: id, _seller_id: a.row.seller_id, _status: a.to, _note: a.note }),
    onSuccess: (_d, a) => { toast.success(DONE[a.to] ?? "Prêmio atualizado."); refresh(); },
    onError: fail("Não foi possível registrar. Nada mudou."),
  });

  if (!goal) {
    return (
      <DetailSheet open={open} onClose={onClose} wide title="Meta">
        {q.isError ? <div className="co-gap"><ErrorState title="Não foi possível carregar a meta." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
          : <div className="co-gap"><SkeletonRows rows={6} label="Carregando a meta" /></div>}
      </DetailSheet>
    );
  }

  const tag = goalTag(goal, now);
  const phase = phaseOf(goal, now);
  const hasAwards = !!d && d.ranking.items.some((r) => r.award);
  const toDeliver = d ? d.ranking.items.filter((r) => r.reached && (!r.award || r.award.status === "pending")).length : 0;
  const deleteBlock = goal.is_active ? "Desative a meta antes de apagar." : hasAwards ? "Tem prêmios registrados: mantenha inativa em vez de apagar." : null;
  const busy = setActive.isPending || remove.isPending;

  const onDelete = async () => {
    setProblem(null);
    if (deleteBlock) { setProblem(`Esta meta não pode ser apagada. ${deleteBlock}`); return; }
    const reason = await ask({ title: `Apagar “${goal.title}”?`, tone: "danger", minLength: LIMITS.reasonMin, maxLength: LIMITS.reason, confirmLabel: "Continuar", placeholder: "Por que está apagando?",
      description: "A meta some de vez. Isso não pode ser desfeito; o motivo fica na auditoria." });
    if (!reason) return;
    sensitive.confirm(`Apagar “${goal.title}” de vez.`, async () => { await remove.mutateAsync(reason).catch(() => undefined); });
  };
  const onStep = async (row: RankRow, step: AwardStep) => {
    setProblem(null);
    const note = await ask({ title: step.title(row.name), description: step.description(goal.reward_title), tone: step.tone, label: step.field, minLength: LIMITS.reasonMin, maxLength: LIMITS.reason, confirmLabel: step.confirm, placeholder: step.placeholder });
    if (!note) return;
    sensitive.confirm(step.password(row.name, goal.reward_title, goal.title), async () => { await apply.mutateAsync({ row, to: step.to, note }).catch(() => undefined); });
  };

  const notices: JSX.Element[] = [];
  if (problem) notices.push(<Notice key="err" tone="bad">{problem}</Notice>);
  if (toDeliver > 0) notices.push(<Notice key="owe" tone="warn">{plural(toDeliver, "seller bateu a meta e ainda não tem", "sellers bateram a meta e ainda não têm")} o prêmio registrado como entregue.{phase === "running" ? " Mais gente pode bater até o fim." : ""}</Notice>);
  if (q.isError && d) notices.push(<Notice key="stale" tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não conseguimos atualizar agora; o que está na tela pode estar desatualizado.</Notice>);

  return (
    <>
      <DetailSheet open={open} onClose={onClose} wide title={goal.title} subtitle={`${periodText(goal)}, horário de Brasília`} badge={{ tone: tag.tone, label: tag.label }}
        menu={<RowMenu label="Mais ações da meta" items={[{ label: "Apagar meta", icon: Trash2, danger: true, disabled: busy || !d, onSelect: () => void onDelete() }]} />}
        footer={<>
          {goal.is_active
            ? <AdminButton icon={PowerOff} busy={setActive.isPending} disabled={busy || !d} onClick={() => { setProblem(null); setActive.mutate(false); }}>Desativar meta</AdminButton>
            : <AdminButton icon={Power} busy={setActive.isPending} disabled={busy || !d} onClick={() => { setProblem(null); setActive.mutate(true); }}>Ativar meta</AdminButton>}
          <AdminButton variant="primary" icon={Pencil} disabled={busy || !d} onClick={() => setEditOpen(true)}>Editar meta</AdminButton>
        </>}>
        <div className="au-sheet-hero">
          <div><p>Meta de faturamento</p><b>{money(goal.target)}</b></div>
          <p>{phaseLine(goal, now)}</p>
        </div>
        {notices.length > 0 && <div className="co-stack">{notices}</div>}
        <div className="co-gap">
          <InfoList items={[
            { label: "Prêmio", value: goal.reward_title, strong: true },
            { label: "Detalhes do prêmio", value: goal.reward_description, hidden: !goal.reward_description },
            { label: "Sellers com venda", value: d ? count(d.totals.sellers) : "—" },
            { label: "Faturamento no período", value: d ? `${brl(d.totals.revenue)} em ${plural(d.totals.sales, "venda", "vendas")}` : "—" },
            { label: "Entregar o prêmio", value: "Só registra aqui: não credita saldo nem avisa o seller. Avise pelas Notificações." },
          ]} />
        </div>
        {goal.description && <p className="co-desc">{goal.description}</p>}

        {!d ? (
          q.isError
            ? <div className="co-gap"><ErrorState title="Não foi possível carregar a meta." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
            : <div className="co-gap"><SkeletonRows rows={5} label="Carregando a meta" /></div>
        ) : (
          <>
            <div className="co-gap">
              <ViewTabs<View> label="Assuntos da meta" value={view} onChange={setView} panelId="goal-panel"
                tabs={[{ value: "ranking", label: "Quem bateu", count: d.ranking.items.filter((r) => r.reached).length }, { value: "historico", label: "Histórico" }]} />
            </div>
            <div id="goal-panel" role="tabpanel" aria-label={view === "ranking" ? "Quem bateu" : "Histórico"}>
              {view === "ranking" ? <GoalRanking detail={d} busy={apply.isPending} onStep={(r, s) => void onStep(r, s)} /> : <GoalHistory detail={d} />}
            </div>
          </>
        )}
      </DetailSheet>

      {d && <GoalDialog goal={d.goal} locked={hasAwards} open={editOpen} onClose={() => setEditOpen(false)} onDone={() => refresh()} />}
      {reasonDialog}
      {sensitive.dialog}
    </>
  );
}
