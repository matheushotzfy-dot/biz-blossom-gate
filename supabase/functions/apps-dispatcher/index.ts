// Apps delivery worker: Z-API, UTMify, Notazz, Spedy e os demais apps do catálogo.
// Picks pending app_deliveries rows whose next_retry_at is due and POSTs them
// to the right provider. Retries with exponential backoff. Can be invoked by
// cron, manually, or fire-and-forget after a confirmed payment event.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isInternalCall, unauthorizedResponse } from "../_shared/cron-auth.ts";
import { buildCorsHeaders } from "../_shared/security.ts";
import { ssrfSafeFetch } from "../_shared/ssrf.ts";
import { notazzOutcome, notazzPlan, spedyCancel, spedyFind, spedyFoundId, spedyOrderPlan, utmifyPlan, zapiPlan, type Plan } from "../_shared/app-payloads.ts";

const RETRY_DELAYS_SECONDS = [10, 30, 120, 600, 3600];
const MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length;
const DELIVERY_TIMEOUT_MS = 10_000;
const BATCH_SIZE = 25;

// SSRF guard: reject non-HTTPS and internal/RFC1918 destinations for any
// seller-controlled outbound URL. Defence-in-depth on top of the DB trigger
// `validate_integration_url` (which blocks new/updated rows).
async function assertSafeUrl(rawUrl: string | null | undefined): Promise<string> {
  if (!rawUrl) throw new Error("URL da integração ausente");
  let u: URL;
  try { u = new URL(rawUrl.trim()); } catch { throw new Error("URL da integração inválida"); }
  if (u.protocol !== "https:") throw new Error("URL da integração deve usar HTTPS");
  const { assertPublicHostname } = await import("../_shared/ssrf.ts");
  await assertPublicHostname(u.hostname);
  return u.toString().replace(/\/+$/, "");
}

interface Delivery {
  id: string;
  integration_id: string;
  user_id: string;
  transaction_id: string | null;
  app_name: string;
  event: string;
  payload: Record<string, any>;
  attempt: number;
  is_test?: boolean;
}

interface Integration {
  id: string;
  app_name: string;
  api_key: string | null;
  api_url: string | null;
  webhook_url: string | null;
  is_active: boolean;
  config: Record<string, any>;
}

async function timedFetch(url: string, init: RequestInit) {
  try {
    const res = await ssrfSafeFetch(url, { ...init, timeoutMs: DELIVERY_TIMEOUT_MS, requireHttps: true });
    const body = await res.text().catch(() => "");
    return { status: res.status, body: body.slice(0, 2000), error: null as string | null };
  } catch (err) {
    return { status: 0, body: "", error: (err as Error).message };
  }
}

// Os formatos de cada app ficam em _shared/app-payloads.ts (funções puras, testadas). Aqui só se faz a chamada.
type Result = { status: number; body: string; error: string | null };

async function send(plan: Plan): Promise<Result> {
  if ("skip" in plan) return { status: 200, body: plan.skip, error: null };
  if ("error" in plan) return { status: 0, body: "", error: plan.error };
  const r = plan.request;
  return await timedFetch(r.url, { method: r.method, headers: r.headers, body: r.body });
}

// ────────────────── Z-API ──────────────────
async function deliverZapi(integration: Integration, d: Delivery) {
  return await send(zapiPlan(
    { instanceId: integration.api_url, instanceToken: integration.api_key, clientToken: integration.webhook_url, config: integration.config },
    d.event, d.payload,
  ));
}

// ────────────────── UTMify ──────────────────
async function deliverUtmify(integration: Integration, d: Delivery) {
  return await send(utmifyPlan(integration.api_key, d.event, d.payload, { isTest: d.is_test === true }));
}

// ────────────────── ActiveCampaign ──────────────────
// 1) Upsert contact via POST {api_url}/api/3/contact/sync  (header: Api-Token)
// 2) Find/create tag for event (tag_name = `venxpay_${event_lower}`)
// 3) Apply tag via POST /api/3/contactTags
async function deliverActiveCampaign(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!integration.api_url || !apiKey) return { status: 0, body: "", error: "ActiveCampaign missing api_url or api_key" };
  let apiUrl: string;
  try { apiUrl = await assertSafeUrl(integration.api_url); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }

  const email = String(d.payload?.customer?.email || "").trim();
  if (!email) return { status: 0, body: "", error: "ActiveCampaign skipped: customer email missing" };

  const fullName = String(d.payload?.customer?.name || "").trim();
  const [firstName, ...rest] = fullName.split(/\s+/);
  const lastName = rest.join(" ");
  const headers = { "Api-Token": apiKey, "Content-Type": "application/json", "Accept": "application/json" };
  const tagName = `venxpay_${d.event.toLowerCase()}`;

  // 1) sync contact
  const syncRes = await timedFetch(`${apiUrl}/api/3/contact/sync`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      contact: {
        email,
        firstName: firstName || undefined,
        lastName: lastName || undefined,
        phone: d.payload?.customer?.phone || undefined,
      },
    }),
  });
  if (syncRes.status < 200 || syncRes.status >= 300) return syncRes;
  let contactId: string | null = null;
  try { contactId = JSON.parse(syncRes.body)?.contact?.id ?? null; } catch { /* ignore */ }
  if (!contactId) return { status: syncRes.status, body: syncRes.body, error: "ActiveCampaign: contact id missing" };

  // 2) find or create tag
  let tagId: string | null = null;
  const tagSearch = await timedFetch(`${apiUrl}/api/3/tags?search=${encodeURIComponent(tagName)}`, {
    method: "GET",
    headers,
  });
  if (tagSearch.status >= 200 && tagSearch.status < 300) {
    try {
      const parsed = JSON.parse(tagSearch.body);
      tagId = parsed?.tags?.find((t: any) => t.tag === tagName)?.id ?? null;
    } catch { /* ignore */ }
  }
  if (!tagId) {
    const tagCreate = await timedFetch(`${apiUrl}/api/3/tags`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tag: { tag: tagName, tagType: "contact", description: "Venxpay event tag" } }),
    });
    try { tagId = JSON.parse(tagCreate.body)?.tag?.id ?? null; } catch { /* ignore */ }
    if (!tagId) return { status: tagCreate.status, body: tagCreate.body, error: "ActiveCampaign: failed to create tag" };
  }

  // 3) apply tag
  return await timedFetch(`${apiUrl}/api/3/contactTags`, {
    method: "POST",
    headers,
    body: JSON.stringify({ contactTag: { contact: contactId, tag: tagId } }),
  });
}

// ────────────────── Notazz ──────────────────
// Emite a NFS-e na venda aprovada e cancela em reembolso ou chargeback. A Notazz responde 200 mesmo quando recusa,
// então o corpo é lido para não marcar como entregue uma nota que não saiu.
async function deliverNotazz(integration: Integration, d: Delivery): Promise<Result> {
  const res = await send(notazzPlan(integration.api_key, d.event, d.payload, integration.config));
  if (res.error || res.status < 200 || res.status >= 300) return res;
  const out = notazzOutcome(res.status, res.body);
  return out.ok ? res : { status: 422, body: res.body, error: out.error };
}

// ────────────────── TheMembers ──────────────────
// POST {api_url || https://api.themembers.com.br}/integrations/transactions
// header: Authorization: Bearer {api_key}
async function deliverTheMembers(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!apiKey) return { status: 0, body: "", error: "TheMembers missing api_key" };
  let base: string;
  try { base = await assertSafeUrl(integration.api_url || "https://api.themembers.com.br"); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }
  const tx = d.payload?.transaction || {};
  const customer = d.payload?.customer || {};

  const statusMap: Record<string, string> = {
    Purchase: "approved",
    Refund: "refunded",
    Chargeback: "chargeback",
    PixGenerated: "pending",
    BoletoGenerated: "pending",
    InitiateCheckout: "pending",
  };

  return await timedFetch(`${base}/integrations/transactions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify({
      transaction_id: tx.id,
      external_id: tx.external_id ?? tx.id,
      status: statusMap[d.event] ?? "pending",
      amount: Number(tx.amount || 0),
      payment_method: tx.payment_method,
      product_id: tx.product_id,
      customer: {
        name: customer.name,
        email: customer.email,
        document: customer.document,
        phone: customer.phone,
      },
      event: d.event,
      occurred_at: new Date().toISOString(),
    }),
  });
}

// ────────────────── Spedy ──────────────────
// A Spedy emite a nota a partir de uma "venda". Venda aprovada: cria a venda (se ainda não existir uma com o mesmo
// código, para uma nova tentativa não duplicar a nota). Reembolso ou chargeback: acha a venda e cancela.
async function deliverSpedy(integration: Integration, d: Delivery): Promise<Result> {
  const key = integration.api_key?.trim();
  if (!key) return { status: 0, body: "", error: "Spedy missing api_key" };
  if (d.event !== "Purchase" && d.event !== "Refund" && d.event !== "Chargeback") {
    return { status: 200, body: "skipped: event not relevant for Spedy", error: null };
  }
  const txId = String(d.payload?.transaction?.id ?? "");
  if (!txId) return { status: 0, body: "", error: "Spedy missing transaction id" };

  const find = spedyFind(key, txId);
  const found = await timedFetch(find.url, { method: find.method, headers: find.headers });
  if (found.error || found.status < 200 || found.status >= 300) return found;
  const orderId = spedyFoundId(found.body);

  if (d.event === "Purchase") {
    if (orderId) return { status: 200, body: `already created: ${orderId}`, error: null };
    return await send(spedyOrderPlan(key, d.payload, integration.config));
  }
  if (!orderId) return { status: 200, body: "skipped: no Spedy order for this sale", error: null };
  const cancel = spedyCancel(key, orderId);
  return await timedFetch(cancel.url, { method: cancel.method, headers: cancel.headers });
}

// ────────────────── Astron Members ──────────────────
// POST {api_url || https://api.astronmembers.com}/v1/enrollments
// header: Authorization: Bearer {api_key}
// config.product_external_id (optional) – id do produto na Astron
async function deliverAstron(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!apiKey) return { status: 0, body: "", error: "Astron missing api_key" };
  let base: string;
  try { base = await assertSafeUrl(integration.api_url || "https://api.astronmembers.com"); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }
  const tx = d.payload?.transaction || {};
  const customer = d.payload?.customer || {};
  const productExternalId = (integration.config as any)?.product_external_id ?? tx.product_id;

  const actionMap: Record<string, string> = {
    Purchase: "create",
    Refund: "cancel",
    Chargeback: "cancel",
  };
  const action = actionMap[d.event];
  if (!action) return { status: 200, body: "skipped: event not relevant for Astron", error: null };

  const path = action === "create" ? "/v1/enrollments" : `/v1/enrollments/${encodeURIComponent(String(tx.id))}/cancel`;
  return await timedFetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify({
      external_id: tx.id,
      product_id: productExternalId,
      student: {
        name: customer.name,
        email: customer.email,
        document: customer.document,
        phone: customer.phone,
      },
      reason: action === "cancel" ? d.event.toLowerCase() : undefined,
    }),
  });
}

// ────────────────── MemberKit ──────────────────
// POST {api_url || https://memberkit.com.br}/api/v1/subscribers
// header: Authorization: Token {api_key}
// config.classroom_id (recomendado) – id da turma
async function deliverMemberKit(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!apiKey) return { status: 0, body: "", error: "MemberKit missing api_key" };
  let base: string;
  try { base = await assertSafeUrl(integration.api_url || "https://memberkit.com.br"); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }
  const classroomId = (integration.config as any)?.classroom_id;
  const customer = d.payload?.customer || {};
  const email = String(customer.email || "").trim();
  if (!email) return { status: 0, body: "", error: "MemberKit: customer email missing" };

  const headers = {
    "Authorization": `Token ${apiKey}`,
    "Content-Type": "application/json",
    "Accept": "application/json",
  };

  if (d.event === "Purchase") {
    return await timedFetch(`${base}/api/v1/subscribers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        subscriber: {
          name: customer.name || email,
          email,
          phone_number: customer.phone || undefined,
          classroom_ids: classroomId ? [classroomId] : undefined,
          send_welcome_email: true,
        },
      }),
    });
  }
  if (d.event === "Refund" || d.event === "Chargeback") {
    if (!classroomId) {
      return { status: 200, body: "skipped: classroom_id not configured for revoke", error: null };
    }
    return await timedFetch(`${base}/api/v1/subscribers/remove_from_classroom`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, classroom_id: classroomId }),
    });
  }
  return { status: 200, body: "skipped: event not relevant for MemberKit", error: null };
}

// ────────────────── SMSFunnel ──────────────────
// POST {api_url || https://api.smsfunnel.com.br}/v1/messages
// header: Authorization: Bearer {api_key}
async function deliverSmsFunnel(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!apiKey) return { status: 0, body: "", error: "SMSFunnel missing api_key" };
  let base: string;
  try { base = await assertSafeUrl(integration.api_url || "https://api.smsfunnel.com.br"); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }
  const phone = String(d.payload?.customer?.phone || "").replace(/\D/g, "");
  if (!phone) return { status: 0, body: "", error: "SMSFunnel: customer phone missing" };
  const name = d.payload?.customer?.name || "";
  const amountBRL = Number(d.payload?.transaction?.amount || 0)
    .toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const templates: Record<string, string> = {
    Purchase: `Olá ${name}, sua compra de ${amountBRL} foi aprovada! Acesse seu produto.`,
    Refund: `Olá ${name}, seu estorno de ${amountBRL} foi processado.`,
    Chargeback: `Olá ${name}, há uma contestação no pagamento de ${amountBRL}. Entre em contato.`,
    PixGenerated: `Olá ${name}, seu PIX de ${amountBRL} foi gerado. Pague em até 30 min.`,
    BoletoGenerated: `Olá ${name}, seu boleto de ${amountBRL} foi gerado.`,
    InitiateCheckout: `Olá ${name}, finalize sua compra de ${amountBRL}.`,
  };
  const message = templates[d.event] ?? `Atualização: ${d.event}`;
  return await timedFetch(`${base}/v1/messages`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify({
      to: phone.startsWith("55") ? phone : `55${phone}`,
      message,
      external_id: d.payload?.transaction?.id,
    }),
  });
}

// ────────────────── Voxuy ──────────────────
// POST {api_url || https://api.voxuy.com}/v1/messages
// header: Authorization: Bearer {api_key}  ou  api_key como token simples
// config.instance_id (opcional)
async function deliverVoxuy(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!apiKey) return { status: 0, body: "", error: "Voxuy missing api_key" };
  let base: string;
  try { base = await assertSafeUrl(integration.api_url || "https://api.voxuy.com"); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }
  const instanceId = (integration.config as any)?.instance_id;
  const phone = String(d.payload?.customer?.phone || "").replace(/\D/g, "");
  if (!phone) return { status: 0, body: "", error: "Voxuy: customer phone missing" };
  const name = d.payload?.customer?.name || "";
  const amountBRL = Number(d.payload?.transaction?.amount || 0)
    .toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const templates: Record<string, string> = {
    Purchase: `✅ Olá ${name}, sua compra de ${amountBRL} foi aprovada!`,
    Refund: `Olá ${name}, seu estorno de ${amountBRL} foi processado.`,
    Chargeback: `Olá ${name}, contestação detectada no valor de ${amountBRL}.`,
    PixGenerated: `Olá ${name}, seu PIX de ${amountBRL} foi gerado. Pague em até 30 min.`,
    BoletoGenerated: `Olá ${name}, seu boleto de ${amountBRL} foi gerado.`,
    InitiateCheckout: `Olá ${name}, finalize sua compra de ${amountBRL}.`,
  };
  const message = templates[d.event] ?? `Atualização: ${d.event}`;
  return await timedFetch(`${base}/v1/messages`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify({
      instance_id: instanceId,
      phone: phone.startsWith("55") ? phone : `55${phone}`,
      message,
      external_id: d.payload?.transaction?.id,
    }),
  });
}

// ────────────────── Cademi ──────────────────
// POST {api_url || https://api.cademi.com.br}/api/v1/enrollments
// header: Authorization: Bearer {api_key}
// config.course_id (recomendado)
async function deliverCademi(integration: Integration, d: Delivery) {
  const apiKey = integration.api_key?.trim();
  if (!apiKey) return { status: 0, body: "", error: "Cademi missing api_key" };
  let base: string;
  try { base = await assertSafeUrl(integration.api_url || "https://api.cademi.com.br"); } catch (e) { return { status: 0, body: "", error: (e as Error).message }; }
  const courseId = (integration.config as any)?.course_id;
  const customer = d.payload?.customer || {};
  const email = String(customer.email || "").trim();
  if (!email) return { status: 0, body: "", error: "Cademi: customer email missing" };

  const headers = {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "Accept": "application/json",
  };

  if (d.event === "Purchase") {
    return await timedFetch(`${base}/api/v1/enrollments`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        external_id: d.payload?.transaction?.id,
        course_id: courseId,
        student: {
          name: customer.name || email,
          email,
          document: customer.document,
          phone: customer.phone,
        },
        send_welcome_email: true,
      }),
    });
  }
  if (d.event === "Refund" || d.event === "Chargeback") {
    return await timedFetch(`${base}/api/v1/enrollments/cancel`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        email,
        course_id: courseId,
        reason: d.event.toLowerCase(),
      }),
    });
  }
  return { status: 200, body: "skipped: event not relevant for Cademi", error: null };
}

// ────────────────── Worker ──────────────────
async function deliverOne(admin: ReturnType<typeof createClient>, d: Delivery) {
  const { data: integ } = await admin
    .rpc("get_app_integration_for_dispatch", { _integration_id: d.integration_id })
    .maybeSingle<Integration>();

  if (!integ || !integ.is_active) {
    await admin.from("app_deliveries").update({
      status: "exhausted",
      error: "Integration disabled or removed",
    }).eq("id", d.id);
    return;
  }

  let result: { status: number; body: string; error: string | null };
  if (integ.app_name === "zapi") result = await deliverZapi(integ, d);
  else if (integ.app_name === "utmify") result = await deliverUtmify(integ, d);
  else if (integ.app_name === "activecampaign") result = await deliverActiveCampaign(integ, d);
  else if (integ.app_name === "notazz") result = await deliverNotazz(integ, d);
  else if (integ.app_name === "themembers") result = await deliverTheMembers(integ, d);
  else if (integ.app_name === "spedy") result = await deliverSpedy(integ, d);
  else if (integ.app_name === "astron") result = await deliverAstron(integ, d);
  else if (integ.app_name === "memberkit") result = await deliverMemberKit(integ, d);
  else if (integ.app_name === "smsfunnel") result = await deliverSmsFunnel(integ, d);
  else if (integ.app_name === "voxuy") result = await deliverVoxuy(integ, d);
  else if (integ.app_name === "cademi") result = await deliverCademi(integ, d);
  else {
    await admin.from("app_deliveries").update({
      status: "exhausted",
      error: `Unsupported app_name: ${integ.app_name}`,
    }).eq("id", d.id);
    return;
  }

  const ok = result.status >= 200 && result.status < 300;
  const attempt = d.attempt + 1;

  if (ok) {
    await admin.from("app_deliveries").update({
      status: "delivered",
      attempt,
      response_status: result.status,
      response_body: result.body,
      delivered_at: new Date().toISOString(),
      error: null,
    }).eq("id", d.id);
    return;
  }

  if (attempt >= MAX_ATTEMPTS) {
    await admin.from("app_deliveries").update({
      status: "exhausted",
      attempt,
      response_status: result.status,
      response_body: result.body,
      error: result.error ?? `HTTP ${result.status}`,
    }).eq("id", d.id);
    return;
  }

  const delay = RETRY_DELAYS_SECONDS[Math.min(attempt - 1, RETRY_DELAYS_SECONDS.length - 1)];
  await admin.from("app_deliveries").update({
    status: "pending",
    attempt,
    response_status: result.status,
    response_body: result.body,
    error: result.error ?? `HTTP ${result.status}`,
    next_retry_at: new Date(Date.now() + delay * 1000).toISOString(),
  }).eq("id", d.id);
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const admin = createClient(supabaseUrl, serviceKey);

  // Optional test mode: { action: "test", integration_id }
  let action: string | undefined;
  let testIntegrationId: string | undefined;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      action = typeof body?.action === "string" ? body.action : undefined;
      const rawId = typeof body?.integration_id === "string" ? body.integration_id : "";
      testIntegrationId = /^[0-9a-f-]{36}$/i.test(rawId) ? rawId : undefined;
    } catch { /* ignore */ }
  }

  const internal = isInternalCall(req);
  // Sellers may only run "test" on their own integrations (validated JWT).
  let callerUserId: string | null = null;
  if (!internal) {
    if (action !== "test" || !testIntegrationId) return unauthorizedResponse(corsHeaders);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return unauthorizedResponse(corsHeaders);
    const { data: u, error: uErr } = await admin.auth.getUser(token);
    if (uErr || !u?.user) return unauthorizedResponse(corsHeaders);
    callerUserId = u.user.id;
  }

  if (action === "test" && testIntegrationId) {
    const { data: integ } = await admin
      .rpc("get_app_integration_for_dispatch", { _integration_id: testIntegrationId })
      .maybeSingle<Integration & { user_id: string }>();
    if (!integ || (callerUserId && integ.user_id !== callerUserId)) {
      return new Response(JSON.stringify({ ok: false, error: "Integration not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    // Apps em que um "teste" atingiria gente ou nota de verdade: a tela já não oferece o botão, e o servidor também recusa.
    if (["zapi", "notazz", "spedy", "smsfunnel", "voxuy"].includes(integ.app_name)) {
      return new Response(JSON.stringify({ ok: false, status: 0, body: "", error: "Test not available for this app" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const fakeDelivery: Delivery = {
      id: "test", integration_id: integ.id, user_id: integ.user_id, transaction_id: null,
      app_name: integ.app_name, event: "Purchase", attempt: 0, is_test: true,
      payload: {
        event: "Purchase",
        transaction: { id: "test_tx_" + Date.now(), product_id: "test_product", amount: 99.9, net_amount: 95, payment_method: "pix", created_at: new Date().toISOString() },
        customer: { name: "Cliente Teste", email: "cliente.teste@example.com", phone: "11999999999", document: "00000000000" },
        product_name: "Produto de Teste",
        utm: { utm_source: "vemprapay_teste", utm_campaign: "teste_de_conexao", utm_medium: "teste" },
      },
    };
    const handlers: Record<string, (i: Integration, d: Delivery) => Promise<{ status: number; body: string; error: string | null }>> = {
      zapi: deliverZapi,
      utmify: deliverUtmify,
      activecampaign: deliverActiveCampaign,
      notazz: deliverNotazz,
      themembers: deliverTheMembers,
      spedy: deliverSpedy,
      astron: deliverAstron,
      memberkit: deliverMemberKit,
      smsfunnel: deliverSmsFunnel,
      voxuy: deliverVoxuy,
      cademi: deliverCademi,
    };
    const handler = handlers[integ.app_name];
    const result = handler
      ? await handler(integ, fakeDelivery)
      : { status: 0, body: "", error: `Unsupported: ${integ.app_name}` };

    const ok = result.status >= 200 && result.status < 300;
    return new Response(JSON.stringify({ ok, ...result }),
      { status: ok ? 200 : 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  if (!internal) return unauthorizedResponse(corsHeaders);

  // Atomically claim a batch via RPC (FOR UPDATE SKIP LOCKED) so parallel cron
  // runs never pick the same delivery twice.
  const { data: pending, error } = await admin.rpc("claim_app_deliveries", { _limit: BATCH_SIZE });

  if (error) {
    return new Response(JSON.stringify({ ok: false, error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  const list = (pending ?? []) as Delivery[];
  await Promise.allSettled(list.map(async (d) => {
    try {
      await deliverOne(admin, d);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unexpected error";
      console.error(`[apps-dispatcher] delivery ${d.id} failed unexpectedly:`, msg);
      await admin.from("app_deliveries").update({
        status: "pending",
        error: `Unexpected error: ${msg}`,
        next_retry_at: new Date(Date.now() + 30_000).toISOString(),
      }).eq("id", d.id).then(() => undefined, () => undefined);
    }
  }));

  return new Response(JSON.stringify({ ok: true, processed: list.length }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } });
});
