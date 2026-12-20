import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { IdCard, SearchX } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  AdminButton, AdminPage, DataTable, EmptyState, Notice, Pager, ResultCount, SearchInput, Stat, StatRow, Toolbar, ViewTabs, count, percent,
} from "@/features/admin-ui";
import { SellerSheet } from "@/features/admin-finance/SellerSheet";
import { friendlyError } from "@/lib/friendlyError";
import { uniqueChannelName } from "@/lib/realtime";
import { QUEUE_FILTERS, waitingLabel, type QueueFilter, type QueueItem } from "@/features/kyc/kycReviewModel";
import { PAGE_SIZE, asFilter, day, managerOutcome, nextPending, pageAfterShrink, searchHelp } from "./kycAdmin";
import { fetchQueue, kycQueueKey, useKycQueue } from "./kycAdminApi";
import { isShort, kycCardMeta, kycColumns } from "./kycColumns";
import { KycReviewSheet, type DecisionResult } from "./KycReviewSheet";
import "./adminKyc.css";

const hhmm = (ts: number) => new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * Verificações: a fila de documentos que os sellers enviaram para liberar a conta. Só administrador (a casca só monta
 * a aba com `isAdmin`). Situação e verificação aberta ficam na URL (`situacao`, `verificacao`), para recarregar e
 * mandar o link.
 */
export default function KycCenter(_props: { isAdmin?: boolean } = {}) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = asFilter(params.get("situacao"));
  const openId = params.get("verificacao");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [seed, setSeed] = useState<QueueItem | null>(null);
  const [result, setResult] = useState<DecisionResult | null>(null);
  const [sellerSheet, setSellerSheet] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const setParam = useCallback((key: string, value: string | null) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  }, [setParams]);

  const q = useKycQueue(view, debounced, page);
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const total = q.data?.total ?? 0;
  const s = q.data?.summary;

  // Realtime: qualquer envio ou decisão relê a fila (a ficha aberta não, porque reler grava auditoria).
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(t); t = setTimeout(() => { void qc.invalidateQueries({ queryKey: ["admin-kyc"] }); }, 800); };
    const ch = supabase.channel(uniqueChannelName("admin-kyc-center"))
      .on("postgres_changes", { event: "*", schema: "public", table: "kyc_submissions" }, bump)
      .subscribe();
    return () => { clearTimeout(t); void supabase.removeChannel(ch); };
  }, [qc]);

  // A página ficou vazia porque a fila encolheu: volta para a última que existe.
  useEffect(() => {
    if (!q.data || q.isPlaceholderData) return;
    const fix = pageAfterShrink(page, q.data.items.length, q.data.total);
    if (fix) setPage(fix);
  }, [q.data, q.isPlaceholderData, page]);

  // "Abrir análise" na ficha do seller (aberta aqui mesmo) troca a URL: a ficha do seller fecha e abre a verificação.
  useEffect(() => { if (openId) setSellerSheet(null); }, [openId]);

  // O resultado da decisão só vale para a verificação que foi decidida. Ele não é apagado junto com a troca da URL
  // (a URL pode chegar um instante depois): sem isso a ficha relia a análise de quem acabou de ser decidido, e cada
  // leitura grava na auditoria.
  const shownResult = result && result.sellerId === openId ? result : null;
  useEffect(() => { if (!openId) setResult(null); }, [openId]);
  const open = (r: QueueItem) => { if (result?.sellerId === r.userId) setResult(null); setSeed(r); setParam("verificacao", r.userId); };
  const close = () => setParam("verificacao", null);
  const changeView = (v: QueueFilter) => { setParam("situacao", v === "pending_review" ? null : v); setPage(1); };

  const analyzeOldest = async () => {
    setOpening(true);
    try {
      const first = await qc.fetchQuery({ queryKey: kycQueueKey("pending_review", "", 1), queryFn: () => fetchQueue("pending_review", "", 1), staleTime: 10_000 });
      const item = first.items.find((i) => i.status === "pending_review");
      if (item) open(item); else toast.info("Nenhuma verificação esperando análise.");
    } catch (err) {
      toast.error(friendlyError(err, "Não foi possível abrir a fila. Tente de novo."));
    } finally {
      setOpening(false);
    }
  };

  const onDecided: Parameters<typeof KycReviewSheet>[0]["onDecided"] = (kind, info) => {
    const managerText = kind === "approved" && info.approve ? managerOutcome(info.approve.option, info.approve) : null;
    setResult({ kind, sellerId: info.sellerId, name: info.name, managerText, next: nextPending(items, info.sellerId) });
    toast.success(kind === "approved" ? "Verificação aprovada. O seller foi avisado." : "Verificação reprovada. O seller recebeu o motivo.");
    void qc.invalidateQueries({ queryKey: ["admin-kyc"] });
    void qc.invalidateQueries({ queryKey: ["admin-queues"] });
  };

  const openSeller = (id: string) => { close(); setSellerSheet(id); };
  // Outra pessoa decidiu antes: a fila e as contagens do menu são relidas (a ficha não, porque reler grava auditoria).
  const onStale = () => {
    void qc.invalidateQueries({ queryKey: ["admin-kyc"] });
    void qc.invalidateQueries({ queryKey: ["admin-queues"] });
  };

  const columns = kycColumns({ onAnalyze: open });
  const failedWithData = q.isError && !!q.data;
  const pendingHint = q.isError && !s ? "Indisponível" : "Carregando";
  const decided = s?.decided7d ?? 0;
  const approved = s?.approved7d ?? 0;
  const searching = !!debounced;

  const empty = searching
    ? <EmptyState icon={SearchX} title="Ninguém com essa busca" text={searchHelp(debounced)} action={{ label: "Limpar busca", onClick: () => setSearch("") }} />
    : view === "pending_review"
      ? <EmptyState icon={IdCard} title="Fila em dia" text="Quando um seller enviar os documentos, ele aparece aqui." />
      : <EmptyState icon={IdCard} title="Nenhuma conta nesta situação" />;

  return (
    <AdminPage
      title="Verificações"
      description="Documentos que os sellers enviaram para liberar a conta."
      actions={<AdminButton variant="primary" busy={opening} disabled={!s || s.pendingReview === 0} onClick={() => void analyzeOldest()}>Analisar a mais antiga</AdminButton>}
    >
      <StatRow cols={4}>
        <Stat label="Esperando análise" value={s ? count(s.pendingReview) : "—"} hint={s ? "com documentos enviados" : pendingHint} />
        <Stat label="Mais antiga na fila" value={s?.oldestWaitingAt ? waitingLabel(s.oldestWaitingAt).replace(/^há /, "") : "—"}
          hint={s ? (s.oldestWaitingAt ? `enviada em ${day(s.oldestWaitingAt)}` : "ninguém esperando") : pendingHint} />
        <Stat label="Decididas em 7 dias" value={s ? count(decided) : "—"} hint={s ? `${count(Math.max(0, decided - approved))} ${decided - approved === 1 ? "reprovada" : "reprovadas"}` : pendingHint} />
        <Stat label="Aprovadas em 7 dias" value={s ? count(approved) : "—"} hint={s ? (decided > 0 ? `${percent((approved / decided) * 100)} das decididas` : "nenhuma decidida") : pendingHint} />
      </StatRow>

      {failedWithData && (
        <Notice tone="warn" action={{ label: "Tentar de novo", onClick: () => void q.refetch(), busy: q.isFetching }}>
          A fila não atualizou. A lista abaixo é de {hhmm(q.dataUpdatedAt)}.
        </Notice>
      )}

      <ViewTabs<QueueFilter> label="Situação da verificação" value={view} onChange={changeView} panelId="ak-lista"
        tabs={QUEUE_FILTERS.map((f) => ({
          value: f.value, label: f.label,
          // "Todas" = `summary.all` (inclui as bloqueadas). Servidor sem esse campo: sem número em vez de um número errado.
          count: !s ? null : f.value === "pending_review" ? s.pendingReview : f.value === "pending" ? s.pending : f.value === "rejected" ? s.rejected : f.value === "approved" ? s.approved : s.all,
        }))} />

      <Toolbar end={<ResultCount>{q.data ? `${count(total)} ${total === 1 ? "conta" : "contas"}` : ""}</ResultCount>}>
        <SearchInput label="Buscar verificação" placeholder="Nome, e-mail, CPF ou CNPJ" value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
      </Toolbar>

      <div id="ak-lista" role="tabpanel">
        <DataTable<QueueItem>
          caption="Contas na fila de verificação"
          columns={columns}
          rows={items}
          rowKey={(r) => r.userId}
          onRowClick={open}
          rowLabel={(r) => `Abrir a verificação de ${r.name}`}
          rowTone={(r) => (r.status === "pending_review" && isShort(r) ? "warn" : undefined)}
          cardMeta={kycCardMeta}
          loading={q.isPending}
          stale={q.isPlaceholderData}
          error={q.isError && !q.data ? { title: "Não foi possível carregar a fila.", text: friendlyError(q.error, "Tente de novo em instantes."), onRetry: () => void q.refetch(), retrying: q.isFetching } : null}
          empty={empty}
          footer={<Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} busy={q.isFetching} noun={total === 1 ? "conta" : "contas"} />}
        />
      </div>

      <KycReviewSheet sellerId={openId} seed={seed?.userId === openId ? seed : items.find((i) => i.userId === openId) ?? null} result={shownResult}
        onClose={close} onOpenSeller={openSeller} onDecided={onDecided} onNext={open} onStale={onStale} />
      <SellerSheet userId={sellerSheet} onClose={() => { setSellerSheet(null); void qc.invalidateQueries({ queryKey: ["admin-kyc"] }); }} />
    </AdminPage>
  );
}
