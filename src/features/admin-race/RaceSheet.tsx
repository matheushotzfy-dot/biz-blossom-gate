import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Eye, EyeOff, Flag, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useConfirm, useReason } from "@/components/seller-ui/confirm";
import { useSensitiveConfirm } from "@/features/admin-finance/useSensitiveConfirm";
import { AdminButton, DetailSheet, ErrorState, Notice, RowMenu, SkeletonRows, ViewTabs, money, useLastValue } from "@/features/admin-ui";
import type { SellerHit } from "@/features/admin-referrals/referralsModel";
import { LIST_REFRESH_MS, niceError } from "@/features/admin-corridas/shared";
import "@/features/admin-corridas/corridas.css";
import { AssetThumb } from "./AssetField";
import { EntryDialog } from "./EntryDialog";
import { PrizeDialog } from "./PrizeDialog";
import { RaceDialog } from "./RaceDialog";
import { EntriesPanel, PrizesPanel, RaceHistory, RankingPanel, WinnersPanel } from "./racePanels";
import { DETAIL_KEY, callRpc, removeRaceFiles, useRefreshRace } from "./raceApi";
import {
  LIMITS, brl2, parseRaceDetail, periodText, phaseLine, phaseOf, plural, raceTag, shortDate,
  type BoardRow, type EntryItem, type PrizeItem, type RaceDetail, type RaceItem,
} from "./raceModel";

type View = "ranking" | "fixos" | "premios" | "premiados" | "historico";
const VIEW_LABEL: Record<View, string> = { ranking: "Ranking", fixos: "Valores fixos", premios: "Prêmios", premiados: "Quem leva", historico: "Histórico" };

/** Ficha da corrida: situação, avisos, ações e as cinco abas. A lista dá o começo (`seed`) enquanto o detalhe carrega. */
export function RaceSheet({ id, open, seed, now, onClose, onDeleted }: {
  id: string; open: boolean; seed: RaceItem | null; now: number; onClose: () => void; onDeleted: (id: string) => void;
}) {
  const refresh = useRefreshRace();
  const [view, setView] = useState<View>("ranking");
  const [problem, setProblem] = useState<string | null>(null);
  // Apagada: a ficha desliza para fora sem reler o que acabou de sumir (bug B15).
  const [gone, setGone] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [entryDlg, setEntryDlg] = useState<{ entry: EntryItem | null; seller: SellerHit | null } | null>(null);
  const [prizeDlg, setPrizeDlg] = useState<{ prize: PrizeItem | null } | null>(null);
  // O conteúdo dos diálogos continua na tela enquanto eles fecham.
  const entryShown = useLastValue(entryDlg);
  const prizeShown = useLastValue(prizeDlg);
  const { ask, dialog: confirmDialog } = useConfirm();
  const { ask: askReason, dialog: reasonDialog } = useReason();
  const sensitive = useSensitiveConfirm("Confirme sua senha");

  const q = useQuery({
    queryKey: [...DETAIL_KEY, id],
    queryFn: async () => parseRaceDetail(await callRpc("get_admin_race_detail", { _id: id })),
    enabled: !gone,
    refetchInterval: open && !gone ? LIST_REFRESH_MS : false,
  });
  const d: RaceDetail | null = useLastValue(q.data ?? null);
  const race = d?.race ?? seed;
  const fail = (fallback: string) => (e: unknown) => setProblem(niceError(e, fallback));

  const setActive = useMutation({
    mutationFn: (a: { active: boolean; replace: boolean }) => callRpc("admin_set_race_active", { _id: id, _active: a.active, _replace: a.replace }),
    onSuccess: (_d, a) => { toast.success(a.active ? "Corrida no ar. Os sellers já veem." : "Corrida tirada do ar."); refresh(); },
    onError: fail("Não foi possível mudar a situação da corrida. Nada mudou."),
  });
  const remove = useMutation({
    mutationFn: () => callRpc("admin_delete_race", { _id: id }),
    onSuccess: () => { toast.success(`“${race?.title ?? "Corrida"}” foi apagada.`); void removeRaceFiles(id); setGone(true); onDeleted(id); },
    onError: fail("Não foi possível apagar a corrida. Nada mudou."),
  });
  const removeEntry = useMutation({
    mutationFn: (a: { entry: EntryItem; reason: string }) => callRpc("admin_delete_race_entry", { _id: a.entry.id, _reason: a.reason }),
    onSuccess: (_d, a) => { toast.success(a.entry.seller_id ? "Valor fixo removido. O ranking voltou a usar o faturamento real." : "Participante tirado do ranking."); refresh(); },
    onError: fail("Não foi possível remover. Nada mudou."),
  });
  const move = useMutation({
    mutationFn: (a: { id: string; dir: "up" | "down" }) => callRpc("admin_move_race_prize", { _id: a.id, _dir: a.dir }),
    onSuccess: () => refresh(),
    onError: fail("Não foi possível mudar a ordem dos prêmios."),
  });
  const removePrize = useMutation({
    mutationFn: (p: PrizeItem) => callRpc("admin_delete_race_prize", { _id: p.id }),
    onSuccess: (_d, p) => { toast.success(`“${p.title}” foi apagado.`); refresh(); },
    onError: fail("Não foi possível apagar o prêmio. Nada mudou."),
  });

  if (!race) {
    return (
      <DetailSheet open={open} onClose={onClose} wide title="Corrida">
        {q.isError ? <div className="co-gap"><ErrorState title="Não foi possível carregar a corrida." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
          : <div className="co-gap"><SkeletonRows rows={6} label="Carregando a corrida" /></div>}
      </DetailSheet>
    );
  }

  const tag = raceTag(race, now);
  const phase = phaseOf(race, now);
  const started = Date.parse(race.starts_at) <= now;
  const fictional = d ? d.entries.filter((e) => !e.seller_id).length : race.fictional;
  const otherLive = d?.live_title && !race.is_live ? d.live_title : null;
  const deleteBlock = race.is_active ? "Tire a corrida do ar antes de apagar."
    : d && d.totals.sales > 0 ? `Tem ${plural(d.totals.sales, "venda real", "vendas reais")} no período: oculte em vez de apagar.` : null;
  const busy = setActive.isPending || remove.isPending;

  const putLive = async () => {
    if (!d) return;
    setProblem(null);
    const description = [
      otherLive ? `Já existe uma corrida no ar: “${otherLive}”. Ela sai do ar para esta entrar, porque os sellers só veem uma por vez.` : "Os sellers passam a ver esta corrida, com ranking e prêmios.",
      phase === "ended" ? ` Atenção: esta corrida já terminou em ${shortDate(race.ends_at)}.` : phase === "upcoming" ? ` Ela começa em ${shortDate(race.starts_at)}; até lá o ranking fica zerado.` : "",
      d.prizes.length === 0 ? " Ela ainda não tem prêmios." : "",
      fictional > 0 ? ` O ranking tem ${plural(fictional, "participante sem conta", "participantes sem conta")} que os sellers verão como pessoas reais.` : "",
    ].join("");
    const ok = await ask({ title: otherLive ? `Trocar a corrida no ar por “${race.title}”?` : `Colocar “${race.title}” no ar?`, tone: "warning", confirmLabel: otherLive ? "Trocar corrida" : "Colocar no ar", icon: <Eye className="h-5 w-5" />, description });
    if (ok) setActive.mutate({ active: true, replace: otherLive !== null });
  };
  const takeDown = async () => {
    setProblem(null);
    const ok = await ask({ title: `Tirar “${race.title}” do ar?`, tone: "warning", confirmLabel: "Tirar do ar", icon: <EyeOff className="h-5 w-5" />,
      description: "Os sellers deixam de ver esta corrida. Ranking, prêmios e valores fixos ficam guardados; dá para colocar no ar de novo." });
    if (ok) setActive.mutate({ active: false, replace: false });
  };
  const onDelete = () => {
    setProblem(null);
    if (deleteBlock) { setProblem(`Esta corrida não pode ser apagada. ${deleteBlock}`); return; }
    sensitive.confirm(`Apagar “${race.title}” de vez, com ${plural(d?.prizes.length ?? race.prizes, "prêmio", "prêmios")} e ${plural(d?.entries.length ?? race.entries, "valor fixo", "valores fixos")}. Isso não pode ser desfeito.`,
      async () => { await remove.mutateAsync().catch(() => undefined); });
  };
  const onRemoveEntry = async (e: EntryItem) => {
    setProblem(null);
    const reason = await askReason({
      title: e.seller_id ? `Remover o valor fixo de ${e.display_name}?` : `Tirar ${e.display_name} do ranking?`, tone: "danger", minLength: LIMITS.reasonMin, maxLength: LIMITS.reason, confirmLabel: "Continuar",
      description: e.seller_id ? `O ranking volta a usar o faturamento real dele na corrida (${brl2(e.real_revenue_cents)}).` : "Esta pessoa sai do ranking e deixa de disputar os prêmios.",
      placeholder: "Por que isso está sendo removido?",
    });
    if (!reason) return;
    sensitive.confirm(`Remover “${e.display_name}” do ranking de “${race.title}”. Isso pode mudar quem recebe os prêmios.`, async () => { await removeEntry.mutateAsync({ entry: e, reason }).catch(() => undefined); });
  };
  const onDeletePrize = async (p: PrizeItem) => {
    setProblem(null);
    if (started) {
      sensitive.confirm(`Apagar o prêmio “${p.title}” de uma corrida que já começou. Os sellers deixam de vê-lo e isso não pode ser desfeito.`, async () => { await removePrize.mutateAsync(p).catch(() => undefined); });
      return;
    }
    const ok = await ask({ title: `Apagar “${p.title}”?`, tone: "danger", confirmLabel: "Apagar prêmio", icon: <Trash2 className="h-5 w-5" />, description: "O prêmio some da corrida. Isso não pode ser desfeito." });
    if (ok) removePrize.mutate(p);
  };
  const fix = (row: BoardRow) => setEntryDlg({ entry: null, seller: row.seller_id ? { user_id: row.seller_id, name: row.name, email: row.email } : null });

  const notices: JSX.Element[] = [];
  if (race.is_live) {
    if (phase === "ended") notices.push(<Notice key="ended" tone="warn">Terminou em {shortDate(race.ends_at)} e continua visível para os sellers. Tire do ar ou coloque a próxima.</Notice>);
    if (fictional > 0) notices.push(<Notice key="fic" tone="warn">{plural(fictional, "participante sem conta aparece", "participantes sem conta aparecem")} no ranking como pessoas reais.</Notice>);
    if (d && d.prizes.length === 0) notices.push(<Notice key="np" tone="warn">A corrida está no ar sem nenhum prêmio.</Notice>);
  } else if (fictional > 0) {
    notices.push(<Notice key="fic" tone="info">{plural(fictional, "participante sem conta", "participantes sem conta")} no ranking. Se for ao ar assim, os sellers verão como pessoas reais.</Notice>);
  }
  if (q.isError && d) notices.push(<Notice key="stale" tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>Não conseguimos atualizar agora; o que está na tela pode estar desatualizado.</Notice>);
  if (problem) notices.unshift(<Notice key="err" tone="bad">{problem}</Notice>);

  const counts: Partial<Record<View, number>> = d ? { ranking: d.board.length, fixos: d.entries.length, premios: d.prizes.length } : {};
  const taken = d ? d.prizes.filter((p) => p.kind === "place" && p.id !== prizeShown?.prize?.id).map((p) => p.position as number) : [];
  let next = 1;
  while (d && d.prizes.some((p) => p.kind === "place" && p.position === next)) next += 1;

  return (
    <>
      <DetailSheet open={open} onClose={onClose} wide title={race.title} subtitle={`${periodText(race)}, horário de Brasília`} badge={{ tone: tag.tone, label: tag.label, pulse: tag.tone === "good" }}
        menu={<RowMenu label="Mais ações da corrida" items={[{ label: "Apagar corrida", icon: Trash2, danger: true, disabled: busy || !d, onSelect: onDelete }]} />}
        footer={<>
          <AdminButton icon={Pencil} disabled={busy || !d} onClick={() => setEditOpen(true)}>Editar corrida</AdminButton>
          {race.is_active
            ? <AdminButton icon={EyeOff} busy={setActive.isPending} disabled={busy || !d} onClick={() => void takeDown()}>Tirar do ar</AdminButton>
            : <AdminButton variant="primary" icon={Eye} busy={setActive.isPending} disabled={busy || !d} onClick={() => void putLive()}>Colocar no ar</AdminButton>}
        </>}>
        <div className="co-hero">
          <AssetThumb url={race.logo_url} alt={`Logo de ${race.title}`} className="co-thumb" icon={<Flag aria-hidden />} />
          <div className="au-sheet-hero">
            <div>
              <p>Faturamento no período</p>
              <b>{d ? money(d.totals.revenue_cents / 100) : money(race.revenue_cents / 100)}</b>
            </div>
            <p>{d ? `${plural(d.totals.participants, "participante real", "participantes reais")}, ${plural(d.totals.sales, "venda", "vendas")}` : phaseLine(race, now)}</p>
          </div>
        </div>
        {race.description && <p className="co-desc">{race.description}</p>}
        {notices.length > 0 && <div className="co-stack">{notices}</div>}

        {!d ? (
          q.isError
            ? <div className="co-gap"><ErrorState title="Não foi possível carregar a corrida." text={niceError(q.error, "Tente de novo em instantes.")} onRetry={() => void q.refetch()} retrying={q.isFetching} /></div>
            : <div className="co-gap"><SkeletonRows rows={6} label="Carregando a corrida" /></div>
        ) : (
          <>
            <div className="co-gap">
              <ViewTabs<View> label="Assuntos da corrida" value={view} onChange={setView} panelId="race-panel"
                tabs={(Object.keys(VIEW_LABEL) as View[]).map((v) => ({ value: v, label: VIEW_LABEL[v], count: counts[v] }))} />
            </div>
            <div id="race-panel" role="tabpanel" aria-label={VIEW_LABEL[view]}>
              {view === "ranking" && <RankingPanel detail={d} onFix={fix} onEdit={(e) => setEntryDlg({ entry: e, seller: null })} onRemove={(e) => void onRemoveEntry(e)} />}
              {view === "fixos" && <EntriesPanel detail={d} onNew={() => setEntryDlg({ entry: null, seller: null })} onEdit={(e) => setEntryDlg({ entry: e, seller: null })} onRemove={(e) => void onRemoveEntry(e)} />}
              {view === "premios" && <PrizesPanel detail={d} busy={move.isPending || removePrize.isPending} onNew={() => setPrizeDlg({ prize: null })} onEdit={(p) => setPrizeDlg({ prize: p })}
                onMove={(p, dir) => { setProblem(null); move.mutate({ id: p.id, dir }); }} onDelete={(p) => void onDeletePrize(p)} />}
              {view === "premiados" && <WinnersPanel detail={d} now={now} />}
              {view === "historico" && <RaceHistory detail={d} />}
            </div>
          </>
        )}
      </DetailSheet>

      {d && <RaceDialog race={d.race} open={editOpen} onClose={() => setEditOpen(false)} onDone={() => refresh()} />}
      {d && <EntryDialog entry={entryShown?.entry ?? null} presetSeller={entryShown?.seller ?? null} takenSellers={d.entries.map((e) => e.seller_id).filter((s): s is string => !!s)}
        raceId={id} raceTitle={race.title} open={!!entryDlg} onClose={() => setEntryDlg(null)} onDone={refresh} />}
      {d && <PrizeDialog prize={prizeShown?.prize ?? null} raceId={id} raceStarted={started} taken={taken} nextPosition={next} open={!!prizeDlg} onClose={() => setPrizeDlg(null)} onDone={refresh} />}
      {confirmDialog}
      {reasonDialog}
      {sensitive.dialog}
    </>
  );
}
