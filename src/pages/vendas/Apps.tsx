/**
 * Apps: conecta ferramentas de terceiros (UTMify, Z-API, Notazz, áreas de membros…).
 * Cada conexão fica em `app_integrations` (segredos criptografados no banco) e pode cobrir um produto ou todos.
 * O banco enfileira um envio em `app_deliveries` a cada evento marcado; o worker entrega com 5 tentativas.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, ListChecks, PauseCircle, Plug, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { useAppIntegrations, useInvalidateAll, useProducts } from "@/hooks/useQueryData";
import { Seo } from "@/components/Seo";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { SearchField } from "@/components/seller-ui/SearchField";
import { EmptyPanel } from "@/components/seller-ui/EmptyPanel";
import { Pager } from "@/components/seller-ui/Pager";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AppCard } from "@/components/integrations/AppCard";
import { ConnectDialog, type ConnectSave, type ConnectSaveResult, type ConnectTarget } from "@/components/integrations/ConnectDialog";
import { IntegrationHead } from "@/components/integrations/IntegrationHead";
import { ConnectionsList, type ConnectionHealth } from "@/components/integrations/ConnectionsList";
import { TestAppDialog, type TestTarget } from "@/components/integrations/TestAppDialog";
import { DeliveryLedger } from "@/components/integrations/DeliveryLedger";
import { DeliveryDialog } from "@/components/integrations/DeliveryDialog";
import { APPS, CATEGORIES, DARK_LOGO_APPS, appById, appDeliveryOutcome, appErrorMessage, readTestResult, type AppConnection, type AppDef, type TestResult } from "@/components/integrations/appCatalog";
import { deliveryKind, type DeliveryRow } from "@/components/integrations/webhookMeta";
import { ConfirmDialog } from "@/components/seller-ui/confirm";

type View = "catalog" | "mine" | "activity";
type StatusFilter = "all" | "success" | "open" | "failed";

const LIST_LIMIT = 200;
const PAGE_SIZE = 10;
const DAY = 86_400_000;
const COLUMNS = "id, integration_id, transaction_id, event, attempt, status, response_status, error, next_retry_at, delivered_at, created_at";
const OPEN = ["queued", "sending", "retrying"];

export default function Apps() {
  const { user } = useAuth();
  const invalidateAll = useInvalidateAll();
  const { data: products = [] } = useProducts();
  const { data: raw = [], isLoading, isError, refetch } = useAppIntegrations();
  const connections = raw as unknown as AppConnection[];

  // A visão fica em estado local: escrever `?view=` na URL fazia o DashboardLayout remontar a página (a chave dele é
  // `pathname + search`), e o filtro de "Ver atividade", a busca e o que acabou de ser salvo se perdiam. `?view=` só
  // vale como link de entrada. Sem ele, a visão espera as conexões carregarem (antes o catálogo piscava).
  const [params] = useSearchParams();
  const [picked, setView] = useState<View | null>(() => {
    const r = params.get("view");
    return r === "mine" || r === "activity" || r === "catalog" ? r : null;
  });
  const view: View | null = picked ?? (isLoading ? null : connections.length > 0 ? "mine" : "catalog");

  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(true);
  const [deliveriesError, setDeliveriesError] = useState(false);

  const [q, setQ] = useState("");
  const [category, setCategory] = useState("all");
  const [connectTarget, setConnectTarget] = useState<ConnectTarget | null>(null);
  const [testTarget, setTestTarget] = useState<TestTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AppConnection | null>(null);
  const [confirmPause, setConfirmPause] = useState<AppConnection | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [open, setOpen] = useState<DeliveryRow | null>(null);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [connFilter, setConnFilter] = useState("all");
  const [page, setPage] = useState(1);

  const loadDeliveries = useCallback(async () => {
    if (!user) return;
    const list = await supabase.from("app_deliveries").select(COLUMNS).eq("user_id", user.id).order("created_at", { ascending: false }).limit(LIST_LIMIT);
    if (list.error) { setDeliveriesError(true); } else {
      // Mesmo formato das entregas de webhook: o "destino" aqui é a conexão.
      setDeliveries(((list.data ?? []) as Array<DeliveryRow & { integration_id: string }>).map((d) => ({ ...d, webhook_config_id: d.integration_id })));
      setDeliveriesError(false);
    }
    setLoadingDeliveries(false);
  }, [user]);

  useEffect(() => { void loadDeliveries(); }, [loadDeliveries]);

  const hasOpen = useMemo(() => deliveries.some((d) => OPEN.includes(deliveryKind(d))), [deliveries]);
  const loadRef = useRef(loadDeliveries);
  loadRef.current = loadDeliveries;
  useEffect(() => {
    if (!hasOpen || view === "catalog") return;
    const id = window.setInterval(() => { if (!document.hidden) void loadRef.current(); }, 5000);
    return () => window.clearInterval(id);
  }, [hasOpen, view]);

  useEffect(() => { setPage(1); }, [status, connFilter]);

  const productName = useCallback((id: string | null) => (id ? products.find((p) => p.id === id)?.name ?? "Produto removido" : "Todos os produtos"), [products]);

  const labelById = useMemo(() => new Map(connections.map((c) => [c.id, `${appById(c.app_name)?.name ?? c.app_name} (${productName(c.product_id)})`])), [connections, productName]);

  const health = useMemo(() => {
    const map = new Map<string, ConnectionHealth>();
    const dayAgo = Date.now() - DAY;
    for (const d of deliveries) {
      const cur = map.get(d.webhook_config_id) ?? { last: null, failed: 0 };
      if (!cur.last) cur.last = d;
      if (deliveryKind(d) === "exhausted" && new Date(d.created_at).getTime() >= dayAgo) cur.failed += 1;
      map.set(d.webhook_config_id, cur);
    }
    return map;
  }, [deliveries]);

  const byApp = useMemo(() => {
    const map = new Map<string, { total: number; active: number }>();
    for (const c of connections) { const cur = map.get(c.app_name) ?? { total: 0, active: 0 }; cur.total += 1; if (c.is_active) cur.active += 1; map.set(c.app_name, cur); }
    return map;
  }, [connections]);

  const catalog = useMemo(() => {
    const term = q.trim().toLowerCase();
    return APPS.filter((a) => !a.comingSoon && (category === "all" || a.category === category) && (!term || a.name.toLowerCase().includes(term) || a.desc.toLowerCase().includes(term) || a.category.toLowerCase().includes(term)));
  }, [q, category]);
  // Apps que o dispatcher ainda não entrega: fora da grade, num bloco discreto e sem "Em breve" (que seria promessa).
  const later = useMemo(() => APPS.filter((a) => a.comingSoon && (category === "all" || a.category === category)), [category]);
  const usedCategories = useMemo(() => CATEGORIES.filter((c) => APPS.some((a) => !a.comingSoon && a.category === c)), []);

  const counts = useMemo(() => ({
    all: deliveries.length,
    success: deliveries.filter((d) => deliveryKind(d) === "success").length,
    open: deliveries.filter((d) => OPEN.includes(deliveryKind(d))).length,
    failed: deliveries.filter((d) => deliveryKind(d) === "exhausted").length,
  }), [deliveries]);

  const shown = useMemo(() => deliveries.filter((d) => {
    const k = deliveryKind(d);
    if (status === "success" && k !== "success") return false;
    if (status === "open" && !OPEN.includes(k)) return false;
    if (status === "failed" && k !== "exhausted") return false;
    return connFilter === "all" || d.webhook_config_id === connFilter;
  }), [deliveries, status, connFilter]);
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const refresh = async () => { invalidateAll(["app_integrations"]); await refetch(); };

  const saveConnection = async (values: ConnectSave): Promise<ConnectSaveResult> => {
    if (!user || !connectTarget) return { ok: false, message: "Sessão expirada. Entre de novo." };
    const { app, connection } = connectTarget;
    const urlField = app.fields.find((f) => f.target === "api_url");
    const secretValue = (target: "api_key" | "webhook_url") => { const f = app.fields.find((x) => x.target === target); return f ? (values.fields[f.key] ?? "").trim() : ""; };

    const config: Record<string, unknown> = { ...(connection?.config ?? {}) };
    for (const f of app.fields.filter((x) => x.target === "config")) {
      const raw = (values.fields[f.key] ?? "").trim();
      const v = f.kind === "cep" ? raw.replace(/\D/g, "") : f.kind === "uf" ? raw.toUpperCase() : raw;
      // Mensagem de um evento desmarcado não é guardada: ela não seria usada.
      if (v && (!f.event || values.events.includes(f.event))) config[f.key] = v; else delete config[f.key];
    }

    const base = {
      product_id: values.productId, events: values.events, config: config as Json,
      api_url: urlField ? (values.fields[urlField.key] ?? "").trim() || null : null,
    };
    const apiKey = secretValue("api_key"); const clientToken = secretValue("webhook_url");

    if (connection) {
      const patch: { api_key?: string; webhook_url?: string } & typeof base = { ...base };
      if (apiKey) patch.api_key = apiKey;
      if (clientToken) patch.webhook_url = clientToken;
      const { error } = await supabase.from("app_integrations").update(patch).eq("id", connection.id).eq("user_id", user.id);
      if (error) return { ok: false, message: appErrorMessage(error, "Não foi possível salvar a conexão.") };
      toast.success(`${app.name} atualizado.`);
    } else {
      // id gerado aqui: a leitura é pela view segura, e o id serve para oferecer o teste logo depois
      const id = crypto.randomUUID();
      const { error } = await supabase.from("app_integrations").insert({ id, user_id: user.id, app_name: app.id, is_active: true, ...base, api_key: apiKey || null, webhook_url: clientToken || null });
      if (error) return { ok: false, message: appErrorMessage(error, "Não foi possível criar a conexão.") };
      await refresh();
      setView("mine"); setQ("");
      // o popup continua aberto e mostra "Conectado" com o próximo passo
      return { ok: true, connectionId: id };
    }
    setConnectTarget(null);
    await refresh();
    return { ok: true };
  };

  const toggle = async (c: AppConnection, confirmed = false) => {
    if (!user || busyId) return;
    // pausar descarta os eventos do período (o banco só enfileira para conexão ativa): pede confirmação
    if (c.is_active && !confirmed) { setConfirmPause(c); return; }
    setBusyId(c.id);
    const { error } = await supabase.from("app_integrations").update({ is_active: !c.is_active }).eq("id", c.id).eq("user_id", user.id);
    setBusyId(null);
    if (error) { toast.error(c.is_active ? "Não foi possível pausar a conexão." : "Não foi possível reativar a conexão."); return; }
    toast.success(c.is_active ? "Conexão pausada." : "Conexão reativada. Os próximos eventos já saem para ela.");
    await refresh();
  };

  const runDelete = async () => {
    if (!confirmDelete || !user) return;
    setConfirmBusy(true);
    const { error } = await supabase.from("app_integrations").delete().eq("id", confirmDelete.id).eq("user_id", user.id);
    setConfirmBusy(false);
    if (error) { toast.error("Não foi possível remover a conexão."); return; }
    toast.success("Conexão removida.");
    setConfirmDelete(null);
    await Promise.all([refresh(), loadDeliveries()]);
  };

  const runTest = async (connectionId: string): Promise<TestResult> => {
    const { data, error } = await supabase.functions.invoke("apps-dispatcher", { body: { action: "test", integration_id: connectionId } });
    if (!error && data) return readTestResult(data);
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx && typeof ctx.json === "function") { try { return readTestResult(await ctx.json(), ctx.status ?? 0); } catch { /* corpo ilegível */ } }
    return { ok: false, status: 0, message: "Não foi possível falar com o servidor. Confira sua conexão e tente de novo.", detail: "" };
  };

  const connect = (app: AppDef) => { if (!app.comingSoon && app.id !== "webhooks") setConnectTarget({ app }); };
  const manage = (app: AppDef) => { setConnFilter("all"); setView("mine"); setQ(app.name); };
  const activityOf = (c: Pick<AppConnection, "id">) => { setConnFilter(c.id); setStatus("all"); setPage(1); setView("activity"); };
  const testOf = (c: AppConnection) => { const app = appById(c.app_name); if (app) setTestTarget({ app, connectionId: c.id, productLabel: productName(c.product_id) }); };

  const mineShown = useMemo(() => {
    const term = view === "mine" ? q.trim().toLowerCase() : "";
    return term ? connections.filter((c) => (appById(c.app_name)?.name ?? c.app_name).toLowerCase().includes(term) || productName(c.product_id).toLowerCase().includes(term)) : connections;
  }, [connections, q, view, productName]);

  const siblings = connectTarget ? connections.filter((c) => c.app_name === connectTarget.app.id && c.is_active && c.id !== connectTarget.connection?.id) : [];

  const healthState = loadingDeliveries ? "loading" : deliveriesError ? "error" : "ready";
  const skeleton = (n: number, h: string) => <div className="space-y-3" aria-busy="true">{Array.from({ length: n }, (_, i) => <div key={i} className={`vp-skel ${h} !rounded-[22px]`} />)}</div>;

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Apps | Vemprapay" description="Conecte suas ferramentas e envie cada venda automaticamente." path="/integracoes?tab=apps" noindex />

      <IntegrationHead title="Apps" text="Envie cada venda para as ferramentas que você já usa: rastreio de origem, WhatsApp e nota fiscal." />

      {isError ? (
        <section className="vp-sheet">
          <EmptyPanel icon={<AlertCircle className="h-7 w-7" strokeWidth={1.8} />} title="Não foi possível carregar suas conexões" text="Confira sua conexão e tente de novo. Suas conexões continuam salvas." action={<button type="button" className="vp-ghost" onClick={() => { void refetch(); }}>Tentar de novo</button>} />
        </section>
      ) : !view ? skeleton(3, "h-[84px]") : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <FilterPills<View>
              label="Visão dos apps" value={view} onChange={(v) => { setView(v); setQ(""); }}
              options={[{ value: "catalog", label: "Catálogo" }, { value: "mine", label: "Minhas conexões", count: connections.length }, { value: "activity", label: "Atividade" }]}
            />
            {view === "catalog" && <SearchField label="Buscar app" value={q} onChange={setQ} placeholder="Buscar por nome ou categoria" className="lg:w-[320px]" />}
          </div>

          {view === "catalog" && (
            <>
              <FilterPills<string> label="Filtrar apps por categoria" value={category} onChange={setCategory} options={[{ value: "all", label: "Todos" }, ...usedCategories.map((c) => ({ value: c, label: c }))]} />
              {catalog.length === 0 ? (
                <section className="vp-sheet"><EmptyPanel icon={<Search className="h-7 w-7" strokeWidth={1.8} />} title="Nenhum app encontrado" text="Tente outro nome ou limpe os filtros. Se a sua ferramenta não está aqui, ela ainda pode receber as vendas por webhook." action={<button type="button" className="vp-ghost" onClick={() => { setQ(""); setCategory("all"); }}>Limpar filtros</button>} /></section>
              ) : (
                <ul className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]" aria-label="Apps disponíveis">
                  {catalog.map((a) => (
                    <li key={a.id}><AppCard app={a} connected={byApp.get(a.id)?.total ?? 0} active={(byApp.get(a.id)?.active ?? 0) > 0} onConnect={connect} onManage={manage} /></li>
                  ))}
                </ul>
              )}
              {later.length > 0 && !q.trim() && (
                <section aria-labelledby="apps-later" className="pt-2">
                  <h2 id="apps-later" className="text-[15px] font-bold text-foreground">Ainda não disponíveis</h2>
                  <p className="mt-0.5 max-w-[64ch] text-[13.5px] leading-snug text-muted-foreground">
                    Estes apps ainda não recebem as suas vendas daqui. Se você usa um deles, dá para ligar agora por um <Link to="/integracoes?tab=webhooks" className="font-semibold text-primary hover:underline">webhook</Link>.
                  </p>
                  <ul className="ig-later mt-3" aria-label="Apps ainda não disponíveis">
                    {later.map((a) => (
                      <li key={a.id}>
                        <span className="ig-later-logo" data-dark={DARK_LOGO_APPS.has(a.id)}><img src={a.logo} alt="" width={52} height={30} loading="lazy" decoding="async" /></span>
                        <span className="min-w-0">
                          <span className="block truncate text-[13.5px] font-semibold text-foreground">{a.name}</span>
                          <span className="block truncate text-[12.5px] text-muted-foreground">{a.category}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {view === "mine" && (
            isLoading ? skeleton(3, "h-[84px]")
            : connections.length === 0 ? (
              <section className="vp-sheet">
                <EmptyPanel icon={<Plug className="h-7 w-7" strokeWidth={1.8} />} title="Você ainda não conectou nenhum app" text="Escolha uma ferramenta no catálogo, cole a chave dela e marque o que enviar. Leva um minuto." action={<button type="button" className="vp-cta" onClick={() => setView("catalog")}>Ver catálogo</button>} />
              </section>
            ) : (
              <>
                {(connections.length > 4 || q) && <SearchField label="Buscar conexão" value={q} onChange={setQ} placeholder="App ou produto" className="sm:w-[320px]" />}
                {mineShown.length === 0 ? (
                  <section className="vp-sheet"><EmptyPanel title="Nenhuma conexão encontrada" text="Tente outro nome." action={<button type="button" className="vp-ghost" onClick={() => setQ("")}>Limpar busca</button>} /></section>
                ) : (
                  <ConnectionsList
                    rows={mineShown} productName={productName} health={health} healthState={healthState} busyId={busyId}
                    onTest={testOf}
                    onEdit={(c) => { const app = appById(c.app_name); if (app) setConnectTarget({ app, connection: c }); }}
                    onToggle={(c) => void toggle(c)} onActivity={activityOf} onDelete={setConfirmDelete}
                  />
                )}
              </>
            )
          )}

          {view === "activity" && (
            deliveriesError ? (
              <section className="vp-sheet"><EmptyPanel icon={<AlertCircle className="h-7 w-7" strokeWidth={1.8} />} title="Não foi possível carregar a atividade" text="Confira sua conexão e tente de novo." action={<button type="button" className="vp-ghost" onClick={() => { setLoadingDeliveries(true); void loadDeliveries(); }}>Tentar de novo</button>} /></section>
            ) : loadingDeliveries ? skeleton(4, "h-[72px]")
            : deliveries.length === 0 ? (
              <section className="vp-sheet"><EmptyPanel icon={<ListChecks className="h-7 w-7" strokeWidth={1.8} />} title="Nada enviado ainda" text="Assim que uma venda disparar um evento marcado nas suas conexões, cada envio aparece aqui com a resposta do app." /></section>
            ) : (
              <>
                <div className="flex flex-col gap-3">
                  <FilterPills<StatusFilter> label="Filtrar envios por situação" value={status} onChange={setStatus} options={[{ value: "all", label: "Todos", count: counts.all }, { value: "success", label: "Entregues", count: counts.success }, { value: "open", label: "Em andamento", count: counts.open }, { value: "failed", label: "Falharam", count: counts.failed }]} />
                  {connections.length > 1 && (
                    <Select value={connFilter} onValueChange={setConnFilter}>
                      <SelectTrigger aria-label="Filtrar por conexão" className="vp-r16 h-11 lg:h-[38px] sm:w-[300px]"><SelectValue /></SelectTrigger>
                      <SelectContent collisionPadding={16}>
                        <SelectItem value="all">Todas as conexões</SelectItem>
                        {connections.map((c) => <SelectItem key={c.id} value={c.id}>{labelById.get(c.id)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                </div>
                {shown.length === 0 ? (
                  <section className="vp-sheet"><EmptyPanel title="Nenhum envio encontrado" text={connFilter !== "all" ? "Essa conexão ainda não enviou nada nesse filtro." : "Tente outro filtro."} action={<button type="button" className="vp-ghost" onClick={() => { setStatus("all"); setConnFilter("all"); }}>Limpar filtros</button>} /></section>
                ) : (
                  <div className="space-y-3">
                    <DeliveryLedger rows={pageRows} hostById={labelById} onOpen={setOpen} targetHeader="Conexão" targetGone="Conexão removida" describe={appDeliveryOutcome} footer={<Pager page={page} pageSize={PAGE_SIZE} total={shown.length} onPage={setPage} />} />
                    {deliveries.length >= LIST_LIMIT && <p className="px-1 text-[13px] text-muted-foreground">Mostrando os {LIST_LIMIT} envios mais recentes.</p>}
                  </div>
                )}
              </>
            )
          )}
        </>
      )}

      <ConnectDialog
        target={connectTarget} products={products.map((p) => ({ id: p.id, name: p.name, image: p.image_url, price: p.price, paused: p.status !== "active" }))} siblings={siblings}
        onOpenChange={(o) => { if (!o) setConnectTarget(null); }} onSave={saveConnection}
        onTest={(id) => { const app = connectTarget?.app; setConnectTarget(null); if (app) setTestTarget({ app, connectionId: id, productLabel: productName(connections.find((c) => c.id === id)?.product_id ?? null) }); }}
        onActivity={(id) => { setConnectTarget(null); activityOf({ id }); }}
      />
      <TestAppDialog target={testTarget} onClose={() => setTestTarget(null)} onRun={runTest} onActivity={(id) => { setTestTarget(null); activityOf({ id }); }} />
      <DeliveryDialog delivery={open ? deliveries.find((d) => d.id === open.id) ?? open : null} source="app" target={open ? labelById.get(open.webhook_config_id) ?? "Conexão removida" : ""} onClose={() => setOpen(null)} />

      <ConfirmDialog
        open={!!confirmPause} onOpenChange={(o) => { if (!o) setConfirmPause(null); }} tone="default" icon={<PauseCircle className="h-5 w-5" />}
        title={`Pausar ${confirmPause ? appById(confirmPause.app_name)?.name ?? "a conexão" : "a conexão"}?`} confirmLabel="Pausar conexão" busyLabel="Pausando…"
        description="Enquanto estiver pausada, as vendas não são enviadas para o app, e as desse período não ficam guardadas para depois. A chave e as escolhas continuam salvas."
        onConfirm={async () => { const c = confirmPause; if (!c) return; await toggle(c, true); setConfirmPause(null); }}
      />
      <ConfirmDialog
        open={!!confirmDelete} onOpenChange={(o) => { if (!o) setConfirmDelete(null); }} busy={confirmBusy} busyLabel="Removendo…"
        title={`Remover ${confirmDelete ? appById(confirmDelete.app_name)?.name : "a conexão"}?`} confirmLabel="Remover conexão"
        description="A conexão deixa de receber eventos e o histórico de envios dela é apagado. Se quiser só dar um tempo, pause em vez de remover. Isso não pode ser desfeito."
        onConfirm={runDelete}
      />
    </div>
  );
}
