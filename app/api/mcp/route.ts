import {
  authenticateMcp,
  McpAuthError,
  type McpContext,
} from "@/lib/mcp/auth";
import { findTool, mcpTools } from "@/lib/mcp/tools";
import { MCP_INSTRUCTIONS } from "@/lib/mcp/instructions";

export const dynamic = "force-dynamic";

/* Remote MCP server (Streamable HTTP transport, stateless JSON responses).
   Authentication is OAuth 2.1: Supabase Auth is the authorization server and
   this route is the protected resource. Unauthenticated requests get a 401
   whose WWW-Authenticate header points clients at the metadata document in
   app/.well-known/oauth-protected-resource, per RFC 9728. */

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const SERVER_INFO = {
  name: "adhel-mart-staff-portal",
  title: "Adhel Mart Staff Portal",
  version: "1.0.0",
};

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

function corsJson(body: unknown, init?: ResponseInit): Response {
  return Response.json(body, {
    ...init,
    headers: {
      ...CORS_HEADERS,
      "Cache-Control": "no-store",
      ...(init?.headers ?? {}),
    },
  });
}

function unauthorized(request: Request, error: McpAuthError): Response {
  const origin = new URL(request.url).origin;
  const metadataUrl = `${origin}/.well-known/oauth-protected-resource/api/mcp`;
  return corsJson(
    {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32001, message: error.message },
    },
    {
      status: error.status,
      headers: {
        "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl}", error="invalid_token", error_description="${error.message.replaceAll('"', "'")}"`,
      },
    },
  );
}

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
};

function rpcError(
  id: number | string | null,
  code: number,
  message: string,
): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleMessage(
  message: JsonRpcMessage,
  request: Request,
  ctx: McpContext,
): Promise<Record<string, unknown> | null> {
  const { id = null, method, params = {} } = message;
  if (!method) return rpcError(id, -32600, "Invalid request: missing method.");

  /* Notifications get no response. */
  if (method.startsWith("notifications/")) return null;

  if (method === "initialize") {
    const requested =
      typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: MCP_INSTRUCTIONS,
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: mcpTools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      },
    };
  }

  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    const tool = findTool(name);
    if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      /* The context POST already established. Re-authenticating here cost a
         getUser round trip plus a profiles select per tool call — twice per
         request, and once per message in a JSON-RPC batch. */
      const result = await tool.handler(ctx, args);
      const text =
        typeof result === "string" ? result : JSON.stringify(result, null, 2);
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text }] },
      };
    } catch (error) {
      if (error instanceof McpAuthError) throw error;
      const text = error instanceof Error ? error.message : String(error);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${text}` }],
          isError: true,
        },
      };
    }
  }

  return rpcError(id, -32601, `Method not supported: ${method}`);
}

export async function POST(request: Request): Promise<Response> {
  /* Authenticate up front: protected servers must 401 anonymous requests so
     clients discover the OAuth flow. Tool handlers reuse the same context. */
  let ctx: McpContext;
  try {
    ctx = await authenticateMcp(request);
  } catch (error) {
    if (error instanceof McpAuthError) return unauthorized(request, error);
    throw error;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return corsJson(rpcError(null, -32700, "Parse error: invalid JSON."), {
      status: 400,
    });
  }

  try {
    if (Array.isArray(body)) {
      const responses = (
        await Promise.all(
          body.map((message) =>
            handleMessage(message as JsonRpcMessage, request, ctx),
          ),
        )
      ).filter((response) => response !== null);
      if (!responses.length) {
        return new Response(null, { status: 202, headers: CORS_HEADERS });
      }
      return corsJson(responses);
    }
    const response = await handleMessage(body as JsonRpcMessage, request, ctx);
    if (!response) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return corsJson(response);
  } catch (error) {
    if (error instanceof McpAuthError) return unauthorized(request, error);
    const message = error instanceof Error ? error.message : String(error);
    return corsJson(rpcError(null, -32603, message), { status: 500 });
  }
}

/* Stateless server: no server-initiated SSE stream, nothing to tear down. */
export async function GET(): Promise<Response> {
  return corsJson(
    { error: "This MCP server does not offer a server-initiated stream." },
    { status: 405, headers: { Allow: "POST, DELETE, OPTIONS" } },
  );
}

export async function DELETE(): Promise<Response> {
  return new Response(null, { status: 200, headers: CORS_HEADERS });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
