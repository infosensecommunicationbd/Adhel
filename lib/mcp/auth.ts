import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig, isSupabaseConfigured } from "../supabase/env";
import type { Database } from "../supabase/database.types";

export type StaffRole = "admin" | "manager" | "staff";

export type McpContext = {
  client: SupabaseClient<Database>;
  userId: string;
  email: string;
  role: StaffRole;
};

/* 401 (bad/missing token) and 403 (valid token, not staff) surface as HTTP
   statuses; everything past authentication is a JSON-RPC-level error. */
export class McpAuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403 = 401,
  ) {
    super(message);
    this.name = "McpAuthError";
  }
}

/* MCP is admin-only by request: managers and staff sign in to the portal,
   but AI connectors act with too much reach to hand to every role. */
const allowedMcpRoles = new Set<string>(["admin"]);

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/* Validates the OAuth access token against Supabase Auth and confirms the
   user is an active staff member. The returned client sends the same token on
   every request, so RLS and the per-RPC role guards apply to MCP tool calls
   exactly as they do to the portal. */
/* The same check the portal makes at its sign-in wall, for any server route a
   staff member calls with their session token: the listing assistant lets
   managers in, the MCP does not, and both say who they let in here. */
export async function authenticateStaffRequest(
  request: Request,
  allowedRoles: ReadonlySet<string>,
  refusal: string,
): Promise<McpContext> {
  if (!isSupabaseConfigured()) {
    throw new McpAuthError("Supabase is not configured on this deployment.", 403);
  }
  const token = bearerToken(request);
  if (!token) {
    console.log(
      "mcp-auth: no bearer token; authorization header present:",
      Boolean(request.headers.get("authorization")),
    );
    throw new McpAuthError("Missing bearer token.");
  }

  const { url, publishableKey } = getPublicSupabaseConfig();
  const client = createSupabaseClient<Database>(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    /* Metadata only — never the token itself. */
    console.log(
      "mcp-auth: getUser rejected the token:",
      error?.message ?? "no user",
      "| token segments:",
      token.split(".").length,
      "| token length:",
      token.length,
    );
    throw new McpAuthError("The access token is invalid or expired.");
  }

  const profile = await client
    .from("profiles")
    .select("role, is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profile.error) {
    throw new McpAuthError(
      `Unable to verify staff access: ${profile.error.message}`,
      403,
    );
  }
  if (
    !profile.data ||
    !profile.data.is_active ||
    !allowedRoles.has(profile.data.role)
  ) {
    throw new McpAuthError(refusal, 403);
  }

  return {
    client,
    userId: data.user.id,
    email: data.user.email ?? "",
    role: profile.data.role as StaffRole,
  };
}

export function authenticateMcp(request: Request): Promise<McpContext> {
  return authenticateStaffRequest(
    request,
    allowedMcpRoles,
    "Only an active admin account can use the AI connector.",
  );
}
