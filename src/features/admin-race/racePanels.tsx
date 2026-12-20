import { Copy, Gift, Pencil, Pin, Plus, Trash2 } from "lucide-react";
import { copyText } from "@/components/seller-ui/copy";
import { AdminButton, EmptyState, Notice, RowMenu, StatusBadge, count } from "@/features/admin-ui";
import { HistoryLog, Lede, List, ListRow, PanelHead, SideValue } from "@/features/admin-corridas/parts";
import { AssetThumb } from "./AssetField";
import { HistoryHead, HistoryMore } from "./historyMore";
import { useHistoryPages } from "./historyPages";
import {
  boardCut, brl2, historyEntry, phaseOf, plural, prizeHolders, prizeHoldersOf, prizeLabel, shortDate, winnersText,
  type BoardRow, type EntryItem, type PrizeItem, type RaceDetail,
} from "./raceModel";

/** O valor fixo que mexe nesta linha do ranking (com conta pelo seller; sem conta pelo nome exibido). */
export function entryOf(row: BoardRow, entries: EntryItem[]): EntryItem | null {
  if (row.seller_id) return entries.find((e) => e.seller_id === row.seller_id) ?? null;
  return entries.find((e) => !e.seller_id && e.display_name === row.name) ?? null;
}

/* ───────── Ranking ───────── */

export function RankingPanel({ detail, onFix, onEdit, onRemove }: {
  detail: RaceDetail; onFix: (row: BoardRow) => void; onEdit: (e: EntryItem) => void; onRemove: (e: EntryItem) => void;
}) {
  const { board, entries } = detail;
  if (board.length === 0) {
    return <EmptyState icon={Gift} title="Ninguém no ranking ainda" text="Aparece quando houver vendas pagas dentro do período ou um valor fixo." />;
  }
  return (
    <>
      <PanelHead>Valores exatos. Os sellers veem o valor dos outros arredondado de mil em mil.{boardCut(board) && (detail.board_total && detail.board_total > board.length ? ` Mostrando os ${count(board.length)} primeiros de ${count(detail.board_total)}.` : " Mostrando os 100 primeiros.")}</PanelHead>
      <List ordered label="Ranking da corrida">
        {board.map((b) => {
          const e = entryOf(b, entries);
          const items = e
            ? [{ label: "Editar valor fixo", icon: Pencil, onSelect: () => onEdit(e) }, { label: e.seller_id ? "Remover valor fixo" : "Tirar do ranking", icon: Trash2, danger: true, separatorBefore: true, onSelect: () => onRemove(e) }]
            : b.seller_id && b.has_account ? [{ label: "Fixar valor", icon: Pin, onSelect: () => onFix(b) }] : [];
          return (
            <ListRow key={`${b.rank}-${b.seller_id ?? b.name}`} lead={`${b.rank}º`} title={b.name}
              tags={<>{!b.has_account && <StatusBadge tone="warn">Sem conta</StatusBadge>}{b.has_account && b.is_manual && <StatusBadge tone="info">Valor fixo</StatusBadge>}</>}
              sub={b.email ?? (b.has_account ? undefined : "Sem e-mail nem endereço para entregar prêmio")}
              side={<SideValue value={brl2(b.revenue_cents)} sub={plural(b.sales_count, "venda", "vendas")} />}
              tools={<RowMenu items={items} label={`Mais ações de ${b.name}`} />} />
          );
        })}
      </List>
    </>
  );
}

/* ───────── Valores fixos ───────── */

export function EntriesPanel({ detail, onNew, onEdit, onRemove }: { detail: RaceDetail; onNew: () => void; onEdit: (e: EntryItem) => void; onRemove: (e: EntryItem) => void }) {
  const { entries } = detail;
  return (
    <>
      <PanelHead action={<AdminButton size="sm" icon={Plus} onClick={onNew}>Novo valor fixo</AdminButton>}>
        Trocam o faturamento de um seller no ranking ou põem alguém sem conta. Cada mudança pede motivo e senha.
      </PanelHead>
      {entries.length === 0 ? <p className="co-none">Nenhum valor fixo. O ranking está só com as vendas reais.</p> : (
        <List label="Valores fixos da corrida">
          {entries.map((e) => (
            <ListRow key={e.id} title={e.display_name}
              tags={<StatusBadge tone={e.seller_id ? "info" : "warn"}>{e.seller_id ? "Seller" : "Sem conta"}</StatusBadge>}
              sub={e.seller ? (e.seller.email ?? e.seller.name ?? "Seller") : "Sem e-mail nem endereço para entregar prêmio"}
              note={e.seller_id ? `Real na corrida: ${brl2(e.real_revenue_cents)}` : undefined}
              side={<SideValue value={brl2(e.revenue_cents)} sub={plural(e.sales_count, "venda", "vendas")} />}
              tools={<>
                <AdminButton size="sm" onClick={() => onEdit(e)} aria-label={`Editar ${e.display_name}`}>Editar</AdminButton>
                <RowMenu label={`Mais ações de ${e.display_name}`} items={[{ label: e.seller_id ? "Remover valor fixo" : "Tirar do ranking", icon: Trash2, danger: true, onSelect: () => onRemove(e) }]} />
              </>} />
          ))}
        </List>
      )}
    </>
  );
}

/* ───────── Prêmios ───────── */

export function PrizesPanel({ detail, busy, onNew, onEdit, onMove, onDelete }: {
  detail: RaceDetail; busy: boolean; onNew: () => void; onEdit: (p: PrizeItem) => void; onMove: (p: PrizeItem, dir: "up" | "down") => void; onDelete: (p: PrizeItem) => void;
}) {
  const { prizes, board } = detail;
  return (
    <>
      <PanelHead action={<AdminButton size="sm" icon={Plus} onClick={onNew}>Novo prêmio</AdminButton>}>
        {prizes.length === 0 ? "Sem prêmios, os sellers disputam sem saber o que ganham." : "Na ordem em que o seller vê."}
      </PanelHead>
      {prizes.length === 0 ? <p className="co-none">Nenhum prêmio cadastrado.</p> : (
        <List label="Prêmios da corrida">
          {prizes.map((p, i) => {
            const { holders, total } = prizeHoldersOf(p, board, detail.goal_winners);
            const today = p.kind === "place"
              ? (holders[0] ? `Hoje: ${holders[0].name}` : "Ninguém nesta posição ainda")
              : (total === 0 ? "Ninguém bateu a meta ainda" : `${count(total)} ${total === 1 ? "participante bateu" : "participantes bateram"}`);
            return (
              <ListRow key={p.id} media={<AssetThumb url={p.image_url} alt="" className="co-thumb" icon={<Gift aria-hidden />} />}
                title={p.title} tags={<StatusBadge tone="neutral">{prizeLabel(p)}</StatusBadge>} sub={p.description || undefined} note={today}
                tools={<>
                  <AdminButton size="sm" disabled={busy} onClick={() => onEdit(p)} aria-label={`Editar ${p.title}`}>Editar</AdminButton>
                  <RowMenu label={`Mais ações de ${p.title}`} items={[
                    { label: "Mover para cima", disabled: busy || i === 0, onSelect: () => onMove(p, "up") },
                    { label: "Mover para baixo", disabled: busy || i === prizes.length - 1, onSelect: () => onMove(p, "down") },
                    { label: "Apagar prêmio", icon: Trash2, danger: true, separatorBefore: true, disabled: busy, onSelect: () => onDelete(p) },
                  ]} />
                </>} />
            );
          })}
        </List>
      )}
    </>
  );
}

/* ───────── Quem leva ───────── */

const SHOWN = 8;

export function WinnersPanel({ detail, now }: { detail: RaceDetail; now: number }) {
  const { race, prizes, board } = detail;
  // prêmio por meta vem de `goal_winners` (ranking inteiro); só o servidor antigo deixa a conta no ranking de 100
  const rows = prizeHolders(prizes, board, detail.goal_winners);
  const ended = phaseOf(race, now) === "ended";
  const orphan = rows.filter((r) => r.holders.some((h) => !h.has_account)).length;
  const cut = rows.some((r) => r.partial);
  const capped = rows.filter((r) => r.total > r.holders.length);
  if (prizes.length === 0) return <EmptyState icon={Gift} title="Nenhum prêmio cadastrado" text="Crie os prêmios na aba Prêmios para ver quem leva cada um." />;
  return (
    <>
      <PanelHead action={<AdminButton size="sm" icon={Copy} onClick={() => void copyText(winnersText(race.title, rows, cut), "Lista copiada.")}>Copiar lista</AdminButton>}>
        {ended ? `Resultado pelo ranking de agora; a corrida terminou em ${shortDate(race.ends_at)}.` : `Resultado parcial. A corrida vai até ${shortDate(race.ends_at)}.`}
      </PanelHead>
      {(orphan > 0 || cut || capped.length > 0) && (
        <div className="co-stack">
          {orphan > 0 && <Notice tone="warn">{orphan === 1 ? "Um prêmio está" : `${orphan} prêmios estão`} com alguém sem conta: não há para quem entregar. Ajuste em Valores fixos.</Notice>}
          {cut && <Notice tone="info" details="O ranking chega ao painel cortado nos 100 primeiros. Prêmio por meta vale para todo mundo que bateu, então quem bateu e está abaixo do 100º não aparece aqui nem na lista copiada.">Quem bateu uma meta fora dos 100 primeiros não aparece aqui.</Notice>}
          {capped.length > 0 && <Notice tone="info">{capped.length === 1 ? `“${capped[0].prize.title}” tem` : `${capped.length} prêmios têm`} mais de {count(capped[0].holders.length)} pessoas que bateram a meta: a lista traz as {count(capped[0].holders.length)} primeiras do ranking.</Notice>}
        </div>
      )}
      {rows.map(({ prize, holders, total }) => (
        <section key={prize.id} className="co-prize" aria-label={prize.title}>
          <div className="co-prize-head"><b>{prize.title}</b><StatusBadge tone="neutral">{prizeLabel(prize)}</StatusBadge></div>
          {holders.length === 0 ? <Lede>{prize.kind === "place" ? "Ninguém nesta posição ainda." : "Ninguém bateu a meta ainda."}</Lede> : (
            <>
              <List label={`Quem leva ${prize.title}`}>
                {holders.slice(0, SHOWN).map((h) => (
                  <ListRow key={`${h.rank}-${h.seller_id ?? h.name}`} lead={`${h.rank}º`} title={h.name}
                    tags={!h.has_account ? <StatusBadge tone="warn">Sem conta, ninguém para receber</StatusBadge> : undefined}
                    sub={h.email ?? undefined} side={<SideValue value={brl2(h.revenue_cents)} />} />
                ))}
              </List>
              {total > SHOWN && <p className="co-more">E mais {count(total - SHOWN)}; a lista copiada traz {total > holders.length ? `os ${count(holders.length)} primeiros` : `os ${count(holders.length)}`}.</p>}
            </>
          )}
        </section>
      ))}
    </>
  );
}

/* ───────── Histórico ───────── */

export function RaceHistory({ detail }: { detail: RaceDetail }) {
  const h = useHistoryPages({ rpc: "get_admin_race_history", idArg: "_race_id", id: detail.race.id, items: detail.history, hasMore: detail.history_has_more });
  const items = h.items.map((x, i) => ({ key: `${x.at}-${i}`, at: x.at, by: x.by, ...historyEntry(x) }));
  return (
    <>
      <HistoryHead shown={items.length} hasMore={h.hasMore} legacyCut={h.legacyCut} />
      <HistoryLog items={items} label="Histórico da corrida" empty="Nenhuma alteração registrada. Criar, editar, colocar no ar ou mexer no ranking aparece aqui." />
      <HistoryMore hasMore={h.hasMore} busy={h.busy} error={h.error} onMore={() => void h.loadMore()} />
    </>
  );
}
