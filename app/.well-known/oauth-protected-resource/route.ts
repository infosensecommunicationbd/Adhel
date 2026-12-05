import { getPublicSupabaseConfig, isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

/* RFC 9728 protected-resource metadata: tells MCP clients that /api/mcp is
   guarded by Supabase Auth's OAuth 2.1 server, whose own metadata lives at
   <supabase-url>/.well-known/oauth-authorization-server/auth/v1. */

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
