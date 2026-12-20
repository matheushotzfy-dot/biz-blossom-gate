import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createOpenAI } from "npm:@ai-sdk/openai@2";
import { streamText } from "npm:ai@5";
import { aiSettings, stripJsonFence } from "../_shared/ai.ts";
import { baseHeaders, json, preflight, safeError } from "../_shared/security.ts";
import { buildRiskFacts, coverageNote, LIST_CAP, parseSalesSummary, SALES_FALLBACK_CAP, summarizeSales, type SaleRow, type SalesSummary } from "./facts.ts";

const MODEL = "openai/gpt-6-astra";
const RUN_ID_HEADER = "X-Lovable-AIG-Run-ID";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Analysis {
  risk_level: "low" | "medium" | "high" | "critical";
  summary: string;
  risks: Array<{ title: string; detail: string; severity: "low" | "medium" | "high" }>;
  next_actions: Array<{ priority: number; action: string; reason: string }>;
}

function isAnalysis(v: unknown): v is Analysis {
  if (!v || typeof v !== "object") return false;
  const a = v as Record<string, unknown>;
  return ["low", "medium", "high", "critical"].includes(String(a.risk_level)) && typeof a.summary === "string"
    && Array.isArray(a.risks) && Array.isArray(a.next_actions);
}

Deno.serve(async (req) => {
  const options = preflight(req);
  if (options) return options;
  if (req.method !== "POST") return json(req, { success: false, error: "Método não permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const ai = aiSettings(MODEL);
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json(req, { success: false, error: "Não autorizado" }, 401);

  try {
    const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: claims, error: claimsErr } = await userClient.auth.getClaims(auth.slice(7));
    const callerId = String(claims?.claims?.sub ?? "");
    if (claimsErr || !callerId) return json(req, { success: false, error: "Não autorizado" }, 401);

    const admin = createClient(url, service);
    const { data: isAdmin } = await admin.rpc("has_role", { _user_id: callerId, _role: "admin" });
    if (isAdmin !== true) return json(req, { success: false, error: "Acesso exclusivo do administrador" }, 403);

    const body = await req.json().catch(() => ({}));
    const sellerId = typeof body?.sellerId === "string" ? body.sellerId.trim() : "";
    const from = new Date(String(body?.from ?? ""));
    const to = new Date(String(body?.to ?? ""));
    if (!UUID_RE.test(sellerId)) return json(req, { success: false, error: "Seller inválido" }, 400);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to) return json(req, { success: false, error: "Período inválido" }, 400);
    if (to.getTime() - from.getTime() > 366 * 86400000) return json(req, { success: false, error: "Período máximo de 1 ano" }, 400);
    if (!ai) return json(req, { success: false, error: "Análise de IA indisponível" }, 503);

    const f = from.toISOString(), t = to.toISOString();
    const [profile, sales, disputes, actions, balance] = await Promise.all([
      admin.from("profiles").select("created_at, account_status, frozen, balance_frozen").eq("user_id", sellerId).maybeSingle(),
      admin.rpc("seller_risk_sales_summary", { _seller: sellerId, _from: f, _to: t }),
      // Sem `reason` (texto livre) nem a resposta do seller: só a situação e os valores.
      admin.from("disputes").select("type, status, amount, created_at, resolved_at, seller_response", { count: "exact" })
        .eq("seller_user_id", sellerId).gte("created_at", f).lt("created_at", t).order("created_at").order("id").limit(LIST_CAP),
      admin.from("financial_action_log").select("action, actor_role, amount, balance_before, balance_after, created_at", { count: "exact" })
        .eq("seller_user_id", sellerId).gte("created_at", f).lt("created_at", t).order("created_at").order("id").limit(LIST_CAP),
      admin.rpc("calculate_ledger_balance", { _user_id: sellerId }),
    ]);
    if (!profile.data) return json(req, { success: false, error: "Seller não encontrado" }, 404);

    // As vendas são somadas no banco (todas do período). Se a função do banco ainda não existir, soma aqui lendo
    // em páginas, até SALES_FALLBACK_CAP, e avisa o modelo quando a amostra ficou parcial.
    let salesSummary: SalesSummary | null = sales.error ? null : parseSalesSummary(sales.data);
    if (!salesSummary) {
      const rows: SaleRow[] = [];
      let complete = true;
      for (let from0 = 0; ; from0 += 1000) {
        const page = await admin.from("transactions").select("amount, status, payment_method, refunded_amount")
          .eq("user_id", sellerId).eq("is_simulated", false).gte("created_at", f).lt("created_at", t)
          .order("created_at").order("id").range(from0, from0 + 999);
        if (page.error) throw page.error;
        rows.push(...((page.data ?? []) as SaleRow[]));
        if ((page.data ?? []).length < 1000) break;
        if (rows.length >= SALES_FALLBACK_CAP) { complete = false; break; }
      }
      salesSummary = summarizeSales(rows, complete);
    }

    const facts = buildRiskFacts({
      from: f, to: t,
      account: { created_at: profile.data.created_at, status: profile.data.account_status, frozen: !!(profile.data.frozen || profile.data.balance_frozen) },
      balance: balance.data,
      sales: salesSummary,
      disputes: disputes.data ?? [], disputesTotal: disputes.count ?? null,
      movements: actions.data ?? [], movementsTotal: actions.count ?? null,
    });
    const note = coverageNote(facts);

    let runId = req.headers.get(RUN_ID_HEADER)?.trim() || undefined;
    const gatewayFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      if (runId) headers.set(RUN_ID_HEADER, runId);
      const res = await fetch(input, { ...init, headers });
      runId ||= res.headers.get(RUN_ID_HEADER)?.trim() || undefined;
      return res;
    };
    const openai = createOpenAI({ baseURL: ai.baseURL, apiKey: ai.apiKey, headers: ai.headers, fetch: gatewayFetch });

    const result = streamText({
      model: ai.kind === "lovable" ? openai.responses(ai.model) : openai.chat(ai.model),
      system: "Você é analista de risco de uma plataforma de pagamentos brasileira. Analise somente os dados fornecidos, sem inventar fatos. Considere índice de chargeback/MED acima de 1% como crítico, reembolsos altos, disputas sem defesa, saldo negativo e ajustes manuais frequentes. Responda SOMENTE JSON válido, sem markdown, em português: {\"risk_level\":\"low|medium|high|critical\",\"summary\":\"até 4 frases\",\"risks\":[{\"title\":\"\",\"detail\":\"\",\"severity\":\"low|medium|high\"}],\"next_actions\":[{\"priority\":1,\"action\":\"ação concreta no painel\",\"reason\":\"\"}]}. No máximo 6 riscos e 6 ações. Se houver poucos dados, diga isso no resumo.",
      prompt: note ? `${note}\n${JSON.stringify(facts)}` : JSON.stringify(facts),
      abortSignal: req.signal,
      // As opções de raciocínio são da API de respostas do gateway; outro provedor recebe só o básico.
      ...(ai.kind === "lovable" ? { providerOptions: { openai: { store: false, forceReasoning: true, reasoningEffort: "medium", reasoningSummary: "auto", include: ["reasoning.encrypted_content"] } } } : {}),
    });
    const text = stripJsonFence(await result.text);
    const parsed = JSON.parse(text) as unknown;
    if (!isAnalysis(parsed)) throw new Error("invalid analysis");

    const analysis: Analysis = {
      risk_level: parsed.risk_level,
      summary: parsed.summary.slice(0, 2000),
      risks: parsed.risks.slice(0, 6).map((r) => ({ title: String(r.title).slice(0, 160), detail: String(r.detail).slice(0, 800), severity: ["low", "medium", "high"].includes(r.severity) ? r.severity : "medium" })),
      next_actions: parsed.next_actions.slice(0, 6).map((a, i) => ({ priority: i + 1, action: String(a.action).slice(0, 400), reason: String(a.reason).slice(0, 600) })),
    };

    await admin.from("audit_logs").insert({ admin_user_id: callerId, action: "seller_risk_ai_analysis", entity_type: "profile", entity_id: sellerId, details: { from: f, to: t, risk_level: analysis.risk_level, model: MODEL } });

    return new Response(JSON.stringify({ success: true, analysis, facts: { sales: facts.sales, disputes: facts.disputes_total, movements: facts.balance_movements_total, balance: facts.current_ledger_balance } }), {
      status: 200, headers: { ...baseHeaders(req), "Content-Type": "application/json", ...(runId ? { [RUN_ID_HEADER]: runId } : {}) },
    });
  } catch (error) {
    safeError("analyze-seller-risk", error);
    const status = (error as { statusCode?: number })?.statusCode;
    if (status === 402) return json(req, { success: false, error: "Créditos de IA esgotados. Adicione créditos no workspace." }, 402);
    if (status === 429) return json(req, { success: false, error: "Muitas análises seguidas. Tente em alguns instantes." }, 429);
    return json(req, { success: false, error: "Não foi possível concluir a análise" }, 500);
  }
});
