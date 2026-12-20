/**
 * Webhooks: o sistema do vendedor recebe cada evento (pagamento, reembolso, saque) assinado com HMAC.
 * Endpoints vivem em `webhook_configs`; o histórico vem de `webhook_deliveries`, que o worker (a cada minuto)
 * preenche com 5 tentativas e esperas crescentes. Teste e reenvio passam por RPCs (enqueue_test_webhook,
 * resend_webhook_delivery, resend_failed_webhook_deliveries): o vendedor não escreve na fila direto.
 *
 * A tela (revisão de 2026-12-09): cabeçalho com o que é e "Novo endpoint"; à esquerda os endpoints, cada um com a
 * situação numa etiqueta; à direita o endpoint aberto em três abas (Entregas, Testar, Configurações). No celular a
 * lista e o endpoint se alternam.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, KeyRound, PauseCircle, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useInvalidateAll, useWebhooks } from "@/hooks/useQueryData";
import { Seo } from "@/components/Seo";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { EndpointDialog, WebhookSecretDialog, type EndpointSaveResult, type EndpointTarget, type EndpointValues, type RevealedSecret } from "@/components/integrations/EndpointDialog";
import { DeliveryDialog } from "@/components/integrations/DeliveryDialog";
import { IntegrationHead } from "@/components/integrations/IntegrationHead";
import { EndpointList } from "@/components/integrations/EndpointList";
import { EndpointDetail, type EndpointTab } from "@/components/integrations/EndpointDetail";
import { DeliveryLog } from "@/components/integrations/DeliveryLog";
import { TestTracker } from "@/components/integrations/TestTracker";
import { WebhookWelcome } from "@/components/integrations/WebhookWelcome";
import { LOG_PAGE, useDeliveryLog, usePulses } from "@/components/integrations/useWebhookFeed";
import { ConfirmDialog } from "@/components/seller-ui/confirm";
import {
  DEFAULT_TEST_EVENT, MAX_ENDPOINTS, endpointHealth, generateWebhookSecret, hostOf, webhookErrorMessage,
  type DeliveryRow, type WebhookRow,
} from "@/components/integrations/webhookMeta";

type Confirm = { kind: "rotate" | "delete" | "pause" | "resendAll"; w: WebhookRow } | null;
interface Tracked { id: string; endpointId: string; event: string; verb: "Teste" | "Reenvio" }

const CONFIRM_TEXT: Record<NonNullable<Confirm>["kind"], { title: (w: WebhookRow, failed: number) => string; text: (failed: number) => string; cta: string; busy: string }> = {
  rotate: {
    title: () => "Gerar uma nova chave de assinatura?",
    text: () => "A chave atual para de valer na hora. Os próximos envios, inclusive os que estão na fila, já saem com a nova: atualize o seu servidor logo depois de copiá-la.",
    cta: "Gerar nova chave", busy: "Gerando…",
  },
  delete: {
    title: (w) => `Excluir ${hostOf(w.url)}?`,
    text: () => "O endpoint deixa de receber eventos e o histórico de entregas dele é apagado. Isso não pode ser desfeito.",
    cta: "Excluir endpoint", busy: "Excluindo…",
  },
  pause: {
    title: (w) => `Pausar ${hostOf(w.url)}?`,
    text: () => "Enquanto estiver pausado, os eventos não são enviados para ele, e os desse período não ficam guardados para depois. Quando reativar, só os próximos chegam.",
    cta: "Pausar endpoint", busy: "Pausando…",
  },
  resendAll: {
    title: (_w, failed) => (failed === 1 ? "Reenviar a entrega que falhou?" : "Reenviar as entregas que falharam?"),
    text: (failed) => `${failed > 25 ? "As 25 mais recentes" : failed === 1 ? "Ela" : `As ${failed}`} ${failed === 1 ? "sai" : "saem"} de novo em até 1 minuto, com o mesmo ID de entrega e as tentativas zeradas. Corrija o seu servidor antes, senão ${failed === 1 ? "ela volta" : "elas voltam"} a falhar.`,
    cta: "Reenviar", busy: "Reenviando…",
  },
};

export default function Webhooks() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const invalidateAll = useInvalidateAll();
  const { data: configs = [], isLoading: loadingConfigs, isError: configsError, refetch: refetchConfigs } = useWebhooks();
  const hooks = configs as unknown as WebhookRow[];

  // O endpoint aberto fica em estado local: o DashboardLayout remonta a página a cada mudança na URL (`pathname + search`),
  // o que apagaria o acompanhamento de um teste em andamento. `?e=<id>` só vale como link de entrada.
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get("e"));
  const selected = hooks.find((h) => h.id === selectedId) ?? hooks[0] ?? null;
  // No celular a lista e o endpoint se alternam: `opened` diz se a pessoa abriu um (no computador os dois aparecem).
  const [opened, setOpened] = useState<boolean>(() => !!params.get("e"));
  const [tab, setTab] = useState<EndpointTab>("deliveries");
  const select = useCallback((id: string) => { setSelectedId(id); setOpened(true); }, []);

  const ids = useMemo(() => hooks.map((h) => h.id), [hooks]);
  const pulses = usePulses(user?.id, ids);
  const [limit, setLimit] = useState(LOG_PAGE);
  const log = useDeliveryLog(user?.id, selected?.id ?? null, limit);

  const [target, setTarget] = useState<EndpointTarget | null>(null);
  const [revealed, setRevealed] = useState<(RevealedSecret & { endpointId?: string }) | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // a última versão da entrega aberta (a lista relê a cada 3 s com fila, então o popup acompanha ao vivo)
  const [openSnapshot, setOpenSnapshot] = useState<DeliveryRow | null>(null);
  const [tracked, setTracked] = useState<Tracked | null>(null);

  useEffect(() => { setLimit(LOG_PAGE); setOpenId(null); setTab("deliveries"); }, [selected?.id]);

  const refreshFeed = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["webhook-pulses"] });
    void qc.invalidateQueries({ queryKey: ["webhook-log"] });
  }, [qc]);
  const refreshConfigs = async () => { invalidateAll(["webhooks"]); await refetchConfigs(); };

  const saveEndpoint = async (values: EndpointValues): Promise<EndpointSaveResult> => {
    if (!user) return { ok: false, message: "Sessão expirada. Entre de novo." };
    if (target?.mode === "edit" && target.id) {
      const { error } = await supabase.from("webhook_configs").update({ url: values.url, events: values.events }).eq("id", target.id).eq("user_id", user.id);
      if (error) return { ok: false, message: webhookErrorMessage(error, "Não foi possível salvar o endpoint.") };
      setTarget(null); toast.success("Endpoint atualizado.");
    } else {
      const secret = generateWebhookSecret();
      const id = crypto.randomUUID(); // a leitura da tabela é pela view segura: gerar o id aqui evita depender de um SELECT logo após o insert
      const { error } = await supabase.from("webhook_configs").insert({ id, user_id: user.id, url: values.url, events: values.events, secret, is_active: true });
      if (error) return { ok: false, message: webhookErrorMessage(error, "Não foi possível criar o endpoint.") };
      // o popup continua aberto e passa a mostrar a chave; o endpoint novo já fica aberto atrás dele
      select(id);
      await refreshConfigs();
      return { ok: true, secret, endpointId: id };
    }
    await refreshConfigs();
    return { ok: true };
  };

  const toggle = async (w: WebhookRow) => {
    if (!user || busyId) return;
    // pausar descarta os eventos do período (o banco só enfileira para endpoint ativo): pede confirmação
    if (w.is_active && confirm?.kind !== "pause") { setConfirm({ kind: "pause", w }); return; }
    setBusyId(w.id);
    const { error } = await supabase.from("webhook_configs").update({ is_active: !w.is_active }).eq("id", w.id).eq("user_id", user.id);
    setBusyId(null);
    if (error) { toast.error(w.is_active ? "Não foi possível pausar o endpoint." : "Não foi possível reativar o endpoint."); return; }
    toast.success(w.is_active ? "Endpoint pausado." : "Endpoint reativado. Os próximos eventos já saem para ele.");
    await refreshConfigs();
  };

  const sendTest = async (endpointId: string, event: string = DEFAULT_TEST_EVENT) => {
    if (busyId) return;
    setBusyId(endpointId);
    // O evento padrão vai sem o segundo argumento: assim a tela também funciona com a versão antiga da função.
    const args = event === DEFAULT_TEST_EVENT ? { _config_id: endpointId } : { _config_id: endpointId, _event: event };
    const { data, error } = await supabase.rpc("enqueue_test_webhook", args);
    setBusyId(null);
    if (error || !data) { toast.error(webhookErrorMessage(error, "Não foi possível enviar o teste.")); return; }
    if (selected?.id !== endpointId) select(endpointId);
    setTracked({ id: String(data), endpointId, event, verb: "Teste" });
    refreshFeed();
  };

  const resend = async (d: DeliveryRow) => {
    if (resendingId) return;
    setResendingId(d.id);
    const { error } = await supabase.rpc("resend_webhook_delivery", { _delivery_id: d.id });
    setResendingId(null);
    if (error) { toast.error(webhookErrorMessage(error, "Não foi possível reenviar essa entrega.")); return; }
    setTracked({ id: d.id, endpointId: d.webhook_config_id, event: d.event, verb: "Reenvio" });
    refreshFeed();
  };

  const resendFailed = async (w: WebhookRow) => {
    if (bulkBusy) return;
    setBulkBusy(true);
    const { data, error } = await supabase.rpc("resend_failed_webhook_deliveries", { _config_id: w.id });
    setBulkBusy(false);
    if (error) { toast.error(webhookErrorMessage(error, "Não foi possível reenviar as entregas.")); return; }
    const n = Number(data ?? 0);
    toast.success(n === 0 ? "Não havia entregas falhadas para reenviar." : n === 1 ? "1 entrega reenviada. Ela sai em até 1 minuto." : `${n} entregas reenviadas. Elas saem em até 1 minuto.`);
    refreshFeed();
  };

  const runConfirm = async () => {
    if (!confirm || !user) return;
    const { kind, w } = confirm;
    setConfirmBusy(true);
    if (kind === "pause") {
      await toggle(w);
      setConfirmBusy(false); setConfirm(null);
      return;
    }
    if (kind === "resendAll") {
      setConfirmBusy(false); setConfirm(null);
      await resendFailed(w);
      return;
    }
    if (kind === "rotate") {
      const secret = generateWebhookSecret();
      const { error } = await supabase.from("webhook_configs").update({ secret }).eq("id", w.id).eq("user_id", user.id);
      setConfirmBusy(false);
      if (error) { toast.error("Não foi possível gerar a nova chave. A anterior continua valendo."); return; }
      setConfirm(null); setRevealed({ url: w.url, secret, rotated: true, endpointId: w.is_active ? w.id : undefined });
    } else {
      const { error } = await supabase.from("webhook_configs").delete().eq("id", w.id).eq("user_id", user.id);
      setConfirmBusy(false);
      if (error) { toast.error("Não foi possível excluir o endpoint."); return; }
      setConfirm(null); toast.success("Endpoint excluído.");
      setSelectedId(null); setOpened(false);
      refreshFeed();
    }
    await refreshConfigs();
  };

  const openDelivery = (d: DeliveryRow) => { setOpenId(d.id); setOpenSnapshot(d); };
  const openTracked = () => {
    if (!tracked) return;
    const row = (log.data ?? []).find((r) => r.id === tracked.id);
    if (row) openDelivery(row);
  };
  const openRow = openId ? (log.data ?? []).find((r) => r.id === openId) ?? (openSnapshot?.id === openId ? openSnapshot : null) : null;

  const noEndpoints = !loadingConfigs && !configsError && hooks.length === 0;
  const activeTracked = tracked && selected && tracked.endpointId === selected.id ? tracked : null;
  const trackedRow = activeTracked ? (log.data ?? []).find((r) => r.id === activeTracked.id) ?? null : null;

  const pulseFor = (id: string) => pulses.data?.[id];
  const selectedFailed = selected ? endpointHealth(pulseFor(selected.id), true).failed : 0;
  const canCreate = hooks.length < MAX_ENDPOINTS;

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Webhooks | Vemprapay" description="Receba pagamentos, reembolsos e saques no seu sistema, em tempo real." path="/integracoes?tab=webhooks" noindex />

      {!noEndpoints && (
        <IntegrationHead
          title="Webhooks"
          text="A cada venda, reembolso ou saque, avisamos o endereço que você cadastrar. Se ele não responder, tentamos de novo."
          actions={canCreate
            ? <button type="button" className="vp-cta" onClick={() => setTarget({ mode: "create" })}><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Novo endpoint</button>
            : <p className="text-[13px] text-muted-foreground">Limite de {MAX_ENDPOINTS} endpoints atingido. Exclua um para criar outro.</p>}
        />
      )}
      {noEndpoints && <h1 className="sr-only">Webhooks</h1>}

      {configsError ? (
        <section className="vp-sheet">
          <EmptyPanel icon={<AlertCircle className="h-7 w-7" strokeWidth={1.8} />} title="Não foi possível carregar os endpoints" text="Confira sua conexão e tente de novo. Seus endpoints continuam salvos." action={<button type="button" className="vp-ghost" onClick={() => { void refetchConfigs(); }}>Tentar de novo</button>} />
        </section>
      ) : loadingConfigs ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[340px_minmax(0,1fr)]" aria-busy="true">
          <div className="vp-skel h-[220px] !rounded-[22px]" />
          <div className="vp-skel h-[420px] !rounded-[22px]" />
        </div>
      ) : noEndpoints ? (
        <WebhookWelcome onCreate={() => setTarget({ mode: "create" })} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
          <div className={opened ? "hidden xl:block xl:sticky xl:top-4" : "xl:sticky xl:top-4"}>
            <EndpointList rows={hooks} pulses={pulses.data} selectedId={selected?.id ?? null} onSelect={select} />
          </div>

          <div className={opened ? "min-w-0" : "hidden min-w-0 xl:block"}>
          {selected && (
            <EndpointDetail
              key={selected.id}
              w={selected} health={endpointHealth(pulseFor(selected.id), selected.is_active)}
              tab={tab} onTab={setTab} busy={busyId === selected.id}
              onBack={() => setOpened(false)}
              onToggle={() => void toggle(selected)}
              onTest={(event) => void sendTest(selected.id, event)}
              onEdit={() => setTarget({ mode: "edit", id: selected.id, url: selected.url, events: selected.events ?? [] })}
              onRotate={() => setConfirm({ kind: "rotate", w: selected })}
              onDelete={() => setConfirm({ kind: "delete", w: selected })}
              onResendFailed={() => setConfirm({ kind: "resendAll", w: selected })} bulkBusy={bulkBusy}
              tracker={activeTracked ? <TestTracker row={trackedRow} event={activeTracked.event} verb={activeTracked.verb} onOpen={openTracked} onDismiss={() => setTracked(null)} /> : undefined}
            >
              <DeliveryLog
                rows={log.data ?? []} loading={log.isLoading} error={log.isError} onRetry={() => { void log.refetch(); }}
                endpoint={selected} onOpen={openDelivery} openId={openId} trackedId={activeTracked?.id ?? null}
                limit={limit} onLoadMore={() => setLimit((n) => n + LOG_PAGE)}
                onTest={() => setTab("test")}
              />
            </EndpointDetail>
          )}
          </div>
        </div>
      )}

      <EndpointDialog
        target={target}
        existingUrls={hooks.filter((w) => w.id !== target?.id).map((w) => w.url)}
        onOpenChange={(o) => { if (!o) setTarget(null); }}
        onSave={saveEndpoint}
        onTest={(id) => { setTarget(null); setTab("test"); void sendTest(id); }}
      />
      <DeliveryDialog
        delivery={openRow} source="webhook" target={selected ? hostOf(selected.url) : "o endpoint"}
        onClose={() => setOpenId(null)}
        onResend={(d) => void resend(d)} resending={!!openRow && resendingId === openRow.id}
        resendBlocked={selected && !selected.is_active ? "Reative o endpoint para reenviar." : null}
      />
      <WebhookSecretDialog
        value={revealed}
        onClose={() => setRevealed(null)}
        onTest={revealed?.endpointId ? () => { const id = revealed.endpointId!; setRevealed(null); setTab("test"); void sendTest(id); } : undefined}
      />

      <ConfirmDialog
        open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }} busy={confirmBusy}
        tone={confirm?.kind === "delete" ? "danger" : "default"}
        icon={confirm?.kind === "rotate" ? <KeyRound className="h-5 w-5" /> : confirm?.kind === "pause" ? <PauseCircle className="h-5 w-5" /> : confirm?.kind === "resendAll" ? <RefreshCw className="h-5 w-5" /> : undefined}
        title={confirm ? CONFIRM_TEXT[confirm.kind].title(confirm.w, selectedFailed) : ""}
        confirmLabel={confirm ? CONFIRM_TEXT[confirm.kind].cta : "Confirmar"}
        busyLabel={confirm ? CONFIRM_TEXT[confirm.kind].busy : "Aguarde…"}
        description={confirm ? CONFIRM_TEXT[confirm.kind].text(selectedFailed) : ""}
        onConfirm={runConfirm}
      />
    </div>
  );
}
