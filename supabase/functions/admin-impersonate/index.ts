import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isRecentAuth, REAUTH_MESSAGE } from "../_shared/recent-auth.ts";
import { devOriginsAllowed, isAllowedOrigin } from "../_shared/security.ts";

const ALLOWED_ORIGINS = new Set([
  "https://hotzfy.com.br",
  "https://www.hotzfy.com.br",
]);
// Desenvolvimento e Lovable: só com ALLOW_DEV_ORIGINS ligado (o padrão; em servidor próprio fica desligado).
const DEV_ORIGINS = new Set([
  "https://biz-blossom-gate.lovable.app",
  "http://localhost:5173",
  "http://localhost:8080",
]);
// Só os hosts de prévia deste projeto (não todo *.lovable.app).
const PREVIEW_PROJECT_ID = "8b85380d-bbad-44c2-8000-ac99dd36affb";
const LOVABLE_PREVIEW_RE = new RegExp(`^https://[a-z0-9.-]*${PREVIEW_PROJECT_ID}[a-z0-9.-]*\\.(lovable\\.app|lovableproject\\.com)$`, "i");
const CORS_BASE_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
function buildCors(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const dev = devOriginsAllowed() && (DEV_ORIGINS.has(origin) || LOVABLE_PREVIEW_RE.test(origin));
  const allowed = !origin || ALLOWED_ORIGINS.has(origin) || dev || isAllowedOrigin(origin);
  return allowed && origin
    ? { ...CORS_BASE_HEADERS, "Access-Control-Allow-Origin": origin }
    : CORS_BASE_HEADERS;
}

Deno.serve(async (req) => {
  const corsHeaders = buildCors(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Only allow POST
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ success: false, error: "Method not allowed" }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      console.error("[admin-impersonate] Missing required server configuration");
      return new Response(
        JSON.stringify({ success: false, error: "Service unavailable" }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Verify caller with their own token
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user: caller }, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !caller) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Check admin role SERVER-SIDE
    const { data: isAdmin } = await adminClient.rpc("has_role", {
      _user_id: caller.id,
      _role: "admin",
    });
    if (!isAdmin) {
      return new Response(
        JSON.stringify({ success: false, error: "Forbidden" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Entrar como outra pessoa exige a senha do admin digitada nos últimos 10 minutos (conferido aqui no servidor).
    if (!isRecentAuth(authHeader)) {
      return new Response(
        JSON.stringify({ success: false, error: REAUTH_MESSAGE, reauth: true }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { targetUserId } = await req.json();

    // Validate input
    if (!targetUserId || typeof targetUserId !== "string") {
      return new Response(
        JSON.stringify({ success: false, error: "Missing targetUserId" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Validate UUID format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(targetUserId)) {
      return new Response(
        JSON.stringify({ success: false, error: "Invalid targetUserId" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Prevent self-impersonation
    if (targetUserId === caller.id) {
      return new Response(
        JSON.stringify({ success: false, error: "Cannot impersonate yourself" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Prevent impersonating other admins
    const { data: targetIsAdmin } = await adminClient.rpc("has_role", {
      _user_id: targetUserId,
      _role: "admin",
    });
    if (targetIsAdmin) {
      return new Response(
        JSON.stringify({ success: false, error: "Cannot impersonate an admin" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Get target user
    const { data: targetUser, error: userError } = await adminClient.auth.admin.getUserById(targetUserId);
    if (userError || !targetUser?.user) {
      return new Response(
        JSON.stringify({ success: false, error: "User not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!targetUser.user.email) {
      return new Response(
        JSON.stringify({ success: false, error: "Target user has no login email" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Generate a one-time link. The receiver exchanges this short-lived token
    // directly with Auth, so no access or refresh token ever crosses browser tabs.
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: "magiclink",
      email: targetUser.user.email,
    });

    if (linkError || !linkData?.properties?.hashed_token) {
      console.error("[admin-impersonate] Failed to generate link:", linkError?.message);
      return new Response(
        JSON.stringify({ success: false, error: "Failed to generate impersonation session" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Capture caller IP for audit trail
    const callerIp = req.headers.get("cf-connecting-ip")
      || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
      || req.headers.get("x-real-ip")
      || null;
    const callerUa = req.headers.get("user-agent") || null;

    // Fetch target profile display info
    const { data: targetProfile } = await adminClient
      .from("profiles")
      .select("full_name, email")
      .eq("user_id", targetUserId)
      .maybeSingle();

    const targetEmail = targetProfile?.email || targetUser.user.email || null;
    const targetName = targetProfile?.full_name || targetEmail || targetUserId.slice(0, 8);

    // Mandatory audit log: sem registro, não entrega o token.
    const { error: auditError } = await adminClient.from("audit_logs").insert({
      admin_user_id: caller.id,
      action: "impersonate_user",
      entity_type: "profile",
      entity_id: targetUserId,
      details: {
        timestamp: new Date().toISOString(),
        target_email: targetEmail,
        target_name: targetName,
        caller_ip: callerIp,
        user_agent: callerUa,
      },
    });
    if (auditError) {
      console.error("[admin-impersonate] Audit log failed:", auditError.message);
      return new Response(
        JSON.stringify({ success: false, error: "Internal error" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    return new Response(
      JSON.stringify({
        success: true,
        impersonation_token: linkData.properties.hashed_token,
        target_user_id: targetUserId,
        target_email: targetEmail,
        target_name: targetName,
        expires_at: expiresAt,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("[admin-impersonate] Error:", error instanceof Error ? error.message : "unknown");
    // NEVER leak internal error details to client
    return new Response(
      JSON.stringify({ success: false, error: "Internal error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
