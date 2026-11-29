import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useProducts } from "@/hooks/useQueryData";
import { AlertCircle, Info, Plus } from "lucide-react";
import { toast } from "sonner";
import { friendlyError } from "@/lib/friendlyError";
import { Seo } from "@/components/Seo";
import { Money } from "@/components/home/Money";
import { PageHead } from "@/components/seller-ui/PageHead";
import { StatBand } from "@/components/seller-ui/StatBand";
import { SectionTabs } from "@/components/seller-ui/SectionTabs";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import { SearchField } from "@/components/seller-ui/SearchField";
import { PlansGrid } from "@/components/subscriptions/PlansGrid";
import { SubscribersLedger } from "@/components/subscriptions/SubscribersLedger";
import { NewPlanDialog } from "@/components/subscriptions/NewPlanDialog";
import { estimatedMonthly, planErrorMessage, trialDays, validatePlan } from "@/components/subscriptions/planMeta";
import { parseBRL } from "@/components/seller-ui/money";
import { isHeldPlan, type Plan, type PlanFormValues, type Subscription } from "@/components/subscriptions/types";

type TabId = "plans" | "subscribers";
const PLANS_LIMIT = 200;
const SUBS_LIMIT = 1000;

export default function Assinaturas() {
  const { user } = useAuth();
  const { data: products } = useProducts();
  const [tab, setTab] = useState<TabId>("plans");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");

  const [failed, setFailed] = useState(false);
  const [subsTotal, setSubsTotal] = useState(0);
  const request = useRef(0);

  // Leituras com teto: a tela mostra as mais recentes e avisa quando há mais do que carregou.
  const fetchData = useCallback(async () => {
    if (!user?.id) return;
    const id = ++request.current;
    setLoading(true);
    const [plansRes, subsRes] = await Promise.all([
      supabase.from("subscription_plans").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(PLANS_LIMIT),
      supabase.from("subscriptions").select("*", { count: "exact" }).eq("seller_user_id", user.id).order("created_at", { ascending: false }).limit(SUBS_LIMIT),
    ]);
    if (id !== request.current) return;
    if (plansRes.error || subsRes.error) {
      console.error("[Assinaturas] falha ao carregar:", plansRes.error ?? subsRes.error);
      setFailed(true);
    } else {
      setFailed(false);
      setPlans((plansRes.data ?? []) as Plan[]);
      setSubs((subsRes.data ?? []) as Subscription[]);
      setSubsTotal(subsRes.count ?? subsRes.data?.length ?? 0);
    }
    setLoading(false);
  }, [user?.id]);

  useEffect(() => { void fetchData(); }, [fetchData]);

  const handleCreate = async (v: PlanFormValues): Promise<boolean> => {
    const problem = Object.values(validatePlan(v))[0];
    if (problem) { toast.error(problem); return false; }
    const price = parseBRL(v.price);

    const { error } = await supabase.from("subscription_plans").insert({
      user_id: user!.id,
      name: v.name.trim(),
      description: v.description.trim() || null,
      price,
      interval: v.interval,
      trial_days: trialDays(v.trial),
      product_id: v.product && v.product !== "none" ? v.product : null,
    });
    if (error) { toast.error(planErrorMessage(error, friendlyError(error))); return false; }
    toast.success("Plano criado!");
    setShowCreate(false);
    await fetchData();
    return true;
  };

  const togglePlan = async (plan: Plan) => {
    if (!user) return;
    if (isHeldPlan(plan)) { toast.error("A equipe pausou este plano. Fale com o suporte para liberar."); return; }
    const { error } = await supabase.from("subscription_plans").update({ is_active: !plan.is_active }).eq("id", plan.id).eq("user_id", user.id);
    if (error) { toast.error(planErrorMessage(error, "Não foi possível mudar o plano. Nada foi alterado.")); void fetchData(); return; }
    toast.success(plan.is_active ? "Plano pausado" : "Plano ativado");
    void fetchData();
  };

  const activeSubs = subs.filter(s => s.status === "active" || s.status === "trialing");
  const trialingCount = subs.filter(s => s.status === "trialing").length;
  const pastDueCount = subs.filter(s => s.status === "past_due").length;
  const canceledCount = subs.filter(s => s.status === "canceled").length;
  const activePlans = plans.filter(p => p.is_active && !isHeldPlan(p)).length;
  const orphanSubsCount = subs.filter(s => !plans.some(p => p.id === s.plan_id)).length;

  const monthly = estimatedMonthly(subs, plans);

  const q = search.trim().toLowerCase();
  const shownPlans = plans.filter((p) => p.name.toLowerCase().includes(q));
  const shownSubs = subs.filter((x) => x.subscriber_email.toLowerCase().includes(q) || (x.subscriber_name || "").toLowerCase().includes(q));
  const payingCount = activeSubs.length - trialingCount;
  const firstLoad = loading && plans.length === 0 && subs.length === 0;

  return (
    <div className="vp-fade space-y-5 pb-6 md:space-y-6">
      <Seo title="Assinaturas | Vemprapay" description="Planos recorrentes e assinantes." path="/vendas/assinaturas" noindex />

      <SectionTabs section="sales" />
      <PageHead
        title="Assinaturas"
        subtitle="Monte os planos de cobrança recorrente e acompanhe quem assina cada um."
        actions={<button type="button" className="vp-cta" onClick={() => setShowCreate(true)}><Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />Novo plano</button>}
      />

      <NewPlanDialog open={showCreate} onOpenChange={setShowCreate} products={products ?? []} onCreate={handleCreate} />

      <p role="note" className="vp-sheet flex items-start gap-3 px-5 py-4 text-[14px] leading-relaxed text-muted-foreground sm:px-7">
        <Info className="mt-0.5 h-[18px] w-[18px] shrink-0 text-info" aria-hidden />
        <span><b className="font-bold text-foreground">As assinaturas ainda não cobram sozinhas.</b> Você já pode montar os planos; a cobrança de cada ciclo começa junto com o processamento de pagamentos da plataforma.</span>
      </p>

      {failed && !loading && plans.length === 0 && subs.length === 0 ? (
        <div role="alert" className="vp-sheet flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-7">
          <p className="text-[14.5px] font-semibold text-foreground">Não foi possível carregar seus planos e assinantes.</p>
          <button type="button" onClick={() => void fetchData()} className="vp-ghost h-10 px-4 text-[13.5px]">Tentar de novo</button>
        </div>
      ) : (
        <>
      {failed && (
        <div role="alert" className="vp-sheet flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-7">
          <p className="text-[14.5px] font-semibold text-foreground">Não conseguimos atualizar agora. O que está na tela pode estar desatualizado.</p>
          <button type="button" onClick={() => void fetchData()} className="vp-ghost h-10 px-4 text-[13.5px]">Tentar de novo</button>
        </div>
      )}
      <StatBand
        label="Resumo das assinaturas"
        cells={[
          { label: "Receita mensal estimada", featured: true, loading: firstLoad, value: <Money value={monthly} centsClassName="opacity-70" />, sub: "Pelo preço dos planos com assinatura ativa" },
          { label: "Assinantes", loading: firstLoad, value: String(activeSubs.length), sub: `${payingCount} ${payingCount === 1 ? "ativo" : "ativos"}, ${trialingCount} em teste` },
          { label: "Planos no ar", loading: firstLoad, value: String(activePlans), sub: `de ${plans.length} ${plans.length === 1 ? "plano criado" : "planos criados"}` },
          { label: "Atrasadas", loading: firstLoad, value: String(pastDueCount), sub: `${canceledCount} ${canceledCount === 1 ? "cancelada" : "canceladas"} até hoje` },
        ]}
      />

      {orphanSubsCount > 0 && (
        <p role="alert" className="flex items-center gap-2.5 rounded-2xl bg-warning/15 px-4 py-3 text-[13.5px] font-medium text-warning">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {orphanSubsCount} {orphanSubsCount === 1 ? "assinatura está ligada" : "assinaturas estão ligadas"} a um plano que não existe mais.
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterPills<TabId>
          label="Ver planos ou assinantes"
          value={tab}
          onChange={(t) => { setTab(t); setSearch(""); }}
          options={[{ value: "plans", label: "Planos", count: plans.length }, { value: "subscribers", label: "Assinantes", count: subsTotal || subs.length }]}
        />
        <SearchField label="Buscar" value={search} onChange={setSearch} placeholder={tab === "plans" ? "Buscar plano" : "Nome ou e-mail do assinante"} className="sm:w-[320px]" />
      </div>

      {tab === "plans" ? (
        <PlansGrid plans={shownPlans} subs={subs} loading={firstLoad} searching={q !== "" && plans.length > 0} onToggle={togglePlan} onCreate={() => setShowCreate(true)} />
      ) : (
        <SubscribersLedger subs={shownSubs} plans={plans} loading={firstLoad} searching={q !== "" && subs.length > 0} onSeePlans={() => setTab("plans")} />
      )}
      {subsTotal > subs.length && (
        <p className="px-1 text-[13px] text-muted-foreground">Mostrando as {subs.length.toLocaleString("pt-BR")} assinaturas mais recentes de {subsTotal.toLocaleString("pt-BR")}. Os números do resumo contam só as que aparecem aqui.</p>
      )}
        </>
      )}
    </div>
  );
}
