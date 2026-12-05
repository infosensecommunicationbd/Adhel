import { getPublicSupabaseConfig, isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

/* Compatibility shim for MCP clients that look for authorization-server
   metadata (RFC 8414) on the resource host instead of following the
   protected-resource document. Proxies Supabase Auth's discovery document. */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, MCP-Protocol-Version",
};

export async function GET(): Promise<Response> {
  if (!isSupabaseConfigured()) {
    return Response.json(
      { error: "not_configured" },
      { status: 503, headers: CORS_HEADERS },
    );
  }
  const { url } = getPublicSupabaseConfig();
  const discoveryUrl = `${url.replace(/\/$/, "")}/.well-known/oauth-authorization-server/auth/v1`;
  const upstream = await fetch(discoveryUrl, {
    headers: { Accept: "application/json" },
  });
  if (!upstream.ok) {
    return Response.json(
      {
        error: "authorization_server_unavailable",
        detail: `Supabase discovery returned HTTP ${upstream.status}. Is the OAuth 2.1 server enabled?`,
      },
      { status: 502, headers: CORS_HEADERS },
    );
  }
  const metadata = await upstream.json();
  return Response.json(metadata, {
    headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=300" },
  });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
