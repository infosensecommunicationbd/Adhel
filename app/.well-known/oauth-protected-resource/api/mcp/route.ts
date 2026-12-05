import { getPublicSupabaseConfig, isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

/* Path-suffixed variant of the protected-resource metadata: RFC 9728 clients
   may insert /.well-known/oauth-protected-resource before the resource path
   (/api/mcp), so this document is served at both locations. */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version",
};

export async function GET(request: Request): Promise<Response> {
  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: "not_configured" },
      { status: 503, headers: CORS_HEADERS },
    );
  }
  const origin = new URL(request.url).origin;
  const { url } = getPublicSupabaseConfig();
  return Response.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [`${url.replace(/\/$/, "")}/auth/v1`],
      bearer_methods_supported: ["header"],
      /* offline_access makes clients ask for a refresh token — without it the
         hour-long access token dies and the connector demands re-authorization. */
      scopes_supported: ["openid", "email", "profile", "offline_access"],
      resource_name: "Adhel Mart Staff Portal",
    },
    { headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=300" } },
  );
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
