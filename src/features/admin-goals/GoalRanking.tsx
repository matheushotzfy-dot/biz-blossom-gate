import { useState } from "react";
import { Copy } from "lucide-react";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, RowMenu, Segmented, StatusBadge, count } from "@/features/admin-ui";
import { HistoryLog, List, ListRow, PanelHead, SideValue } from "@/features/admin-corridas/parts";
import { HistoryHead, HistoryMore } from "@/features/admin-race/historyMore";
import { useHistoryPages } from "@/features/admin-race/historyPages";
import { awardSteps, awardTag, brl, dateLabel, historyEntry, pctOf, plural, reachedText, type AwardStep, type GoalDetail, type RankRow } from "./goalsModel";

type Who = "reached" | "all";

/**
 * Quem bateu a meta e o que foi feito com o prêmio de cada um. Abre só com quem bateu (antes eram até 500 linhas
 * com barra de progresso para achar meia dúzia); "Todos com venda" mostra o resto, com a porcentagem em texto.
 */
export function GoalRanking({ detail, busy, onStep }: { detail: GoalDetail; busy: boolean; onStep: (row: RankRow, step: AwardStep) => void }) {
  const { goal, ranking } = detail;
  const hit = ranking.items.filter((r) => r.reached || r.award);
  const [who, setWho] = useState<Who>(hit.length > 0 ? "reached" : "all");
  const rows = who === "reached" ? hit : ranking.items;
  const reached = ranking.items.filter((r) => r.reached).length;

  return (
    <>
      <PanelHead action={<AdminButton size="sm" icon={Copy} onClick={() => void copyText(reachedText(goal, ranking.items), "Lista copiada.")}>Copiar quem bateu</AdminButton>}>
        Valor líquido das vendas pagas no período, sem vendas simuladas. {plural(reached, "seller bateu", "sellers bateram")} a meta.
      </PanelHead>
      {ranking.items.length > 0 && (
        <div className="co-gap">
          <Segmented<Who> label="Quem aparece" value={who} onChange={setWho}
            options={[{ value: "reached", label: "Bateram", count: count(hit.length) }, { value: "all", label: "Todos com venda", count: count(ranking.total) }]} />
        </div>
      )}
      {ranking.items.length === 0 ? <p className="co-none">Ninguém pontuou ainda. Aparece quando houver vendas pagas dentro do período da meta.</p>
        : rows.length === 0 ? <p className="co-none">Ninguém bateu a meta ainda.</p> : (
          <List ordered label="Ranking da meta">
            {rows.map((r) => {
              const tag = awardTag(r);
              const steps = r.reached || r.award ? awardSteps(r.award?.status ?? null) : [];
              const main = steps.find((s) => s.to === "paid");
              const rest = steps.filter((s) => s !== main);
              const a = r.award;
              const note = a ? `${a.status === "paid" && a.paid_at ? `Entregue em ${dateLabel(a.paid_at)}` : a.status === "cancelled" ? "Cancelado" : "Registrado como a entregar"}${a.note ? `: ${a.note}` : ""}` : undefined;
              return (
                <ListRow key={r.seller_id} lead={`${ranking.items.indexOf(r) + 1}º`} title={r.name} tags={tag ? <StatusBadge tone={tag.tone}>{tag.label}</StatusBadge> : undefined}
                  sub={r.email ?? undefined} note={note}
                  side={<SideValue value={brl(r.revenue)} sub={r.reached ? `Meta batida, ${plural(r.sales, "venda", "vendas")}` : `${pctOf(r.revenue, goal.target)}% da meta`} />}
                  tools={steps.length > 0 ? <>
                    {main && <AdminButton size="sm" disabled={busy} onClick={() => onStep(r, main)} aria-label={`${main.label}: ${r.name}`}>{main.label}</AdminButton>}
                    {!main && rest[0] && <AdminButton size="sm" disabled={busy} onClick={() => onStep(r, rest[0])} aria-label={`${rest[0].label}: ${r.name}`}>{rest[0].label}</AdminButton>}
                    {main && rest.length > 0 && <RowMenu label={`Mais ações de ${r.name}`} items={rest.map((s) => ({ label: s.label, danger: s.tone === "danger", disabled: busy, onSelect: () => onStep(r, s) }))} />}
                  </> : undefined} />
              );
            })}
          </List>
        )}
      {ranking.total > ranking.items.length && who === "all" && <p className="co-more">Mostrando os {count(ranking.items.length)} primeiros de {count(ranking.total)}.</p>}
    </>
  );
}

export function GoalHistory({ detail }: { detail: GoalDetail }) {
  const h = useHistoryPages({ rpc: "get_admin_goal_history", idArg: "_goal_id", id: detail.goal.id, items: detail.history, hasMore: detail.history_has_more });
  const items = h.items.map((x, i) => ({ key: `${x.at}-${i}`, at: x.at, by: x.by, ...historyEntry(x) }));
  return (
    <>
      <HistoryHead shown={items.length} hasMore={h.hasMore} legacyCut={h.legacyCut} />
      <HistoryLog items={items} label="Histórico da meta" empty="Nenhuma alteração registrada. Criar, editar, ativar ou tratar um prêmio aparece aqui." />
      <HistoryMore hasMore={h.hasMore} busy={h.busy} error={h.error} onMore={() => void h.loadMore()} />
    </>
  );
}
