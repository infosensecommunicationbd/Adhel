import "server-only";

/* The shop agent's loop: the owner's words go to the model with every MCP
   tool attached, the model calls tools, the results go back, and the loop
   ends when the model answers in words. The tools run through the same
   handlers and the same admin context the MCP connector uses, so nothing
   the agent can do is anything the connector could not — and a tool added
   to lib/mcp/tools.ts is reachable from Telegram the moment it exists.

   The model is the shop's Ollama host (lib/ollama.ts). TELEGRAM_AGENT_MODEL
   picks a different model for the agent when the storefront assistant's
   model cannot call tools. */

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types";
import { getPublicSupabaseConfig } from "../supabase/env";
import { configuredOllama, ollamaHeaders, type OllamaConfig } from "../ollama";
import { findTool, mcpTools } from "../mcp/tools";
import { MCP_INSTRUCTIONS } from "../mcp/instructions";
import { authenticateStaffRequest, type McpContext } from "../mcp/auth";
import {
  agentMaxToolResultChars,
  agentMaxToolRounds,
  agentSystemPrompt,
  ownerConfirmed,
  readToolArguments,
  toOllamaTools,
  toolNeedsConfirmation,
  type AgentAction,
  type AgentToolDefinition,
} from "../telegram-agent";
import type { AgentTurn } from "../supabase/telegram-agent";

export type AgentErrorCode = "not_configured" | "unreachable" | "model_refused" | "no_answer";

export class AgentError extends Error {
  constructor(
    readonly code: AgentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AgentError";
  }
}

export type AgentRun = { reply: string; actions: AgentAction[]; model: string; rounds: number };

type ToolCall = { function?: { name?: unknown; arguments?: unknown } };

type OllamaMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
};

const AGENT_ROLES: ReadonlySet<string> = new Set(["admin"]);

/* The agent is a real admin account. It signs in with its password, and the
   token is then checked exactly as the MCP checks a connector's token, so
   an account deactivated in Staff access stops working here too. */
export async function signInAgent(): Promise<McpContext> {
  const email = process.env.TELEGRAM_AGENT_EMAIL?.trim();
  /* Trimmed like every other server value: a password piped into the
     environment with a line ending would otherwise fail sign-in with a
     message that blames the credentials. */
  const password = process.env.TELEGRAM_AGENT_PASSWORD?.trim();
  if (!email || !password) {
    throw new AgentError(
      "not_configured",
      "TELEGRAM_AGENT_EMAIL and TELEGRAM_AGENT_PASSWORD are not set on the server.",
    );
  }
  const { url, publishableKey } = getPublicSupabaseConfig();
  const auth = createSupabaseClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    throw new AgentError(
      "not_configured",
      `The agent account could not sign in: ${error?.message ?? "no session"}.`,
    );
  }
  return authenticateStaffRequest(
    new Request("https://adhel.local/telegram-agent", {
      headers: { authorization: `Bearer ${data.session.access_token}` },
    }),
    AGENT_ROLES,
    "The Telegram agent account is not an active admin.",
  );
}

export function agentModel(): OllamaConfig | null {
  const base = configuredOllama();
  if (!base) return null;
  const override = process.env.TELEGRAM_AGENT_MODEL?.trim();
  return override ? { ...base, model: override } : base;
}

/* The tool list never changes within a process. */
let toolDefinitions: AgentToolDefinition[] | null = null;
function tools(): AgentToolDefinition[] {
  if (!toolDefinitions) toolDefinitions = toOllamaTools(mcpTools);
  return toolDefinitions;
}

async function chat(
  config: OllamaConfig,
  messages: OllamaMessage[],
  withTools: boolean,
  timeoutMs: number,
): Promise<OllamaMessage> {
  let response: Response;
  try {
    response = await fetch(`${config.base}/api/chat`, {
      method: "POST",
      headers: ollamaHeaders(config),
      body: JSON.stringify({
        model: config.model,
        stream: false,
        keep_alive: "10m",
        /* Low temperature: the job is to pick tools and report, not to
           improvise. The context is set high because the tool list alone is
           tens of thousands of tokens. */
        options: { temperature: 0.1, num_predict: 1500, num_ctx: 65_536 },
        messages,
        ...(withTools ? { tools: tools() } : {}),
      }),
      signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new AgentError(
      "unreachable",
      timedOut ? "The model took too long to answer." : "The model host could not be reached.",
    );
  }
  const text = await response.text();
  if (!response.ok) {
    console.error(
      `[telegram-agent] ${config.base} answered ${response.status} for ${config.model}: ${text.slice(0, 300)}`,
    );
    throw new AgentError(
      "model_refused",
      response.status === 404
        ? `The model "${config.model}" is not available on the assistant host.`
        : `The model host answered ${response.status}: ${text.slice(0, 200)}`,
    );
  }
  let parsed: { message?: OllamaMessage; error?: unknown };
  try {
    parsed = JSON.parse(text) as { message?: OllamaMessage; error?: unknown };
  } catch {
    throw new AgentError("no_answer", "The model host sent an unreadable answer.");
  }
  if (parsed.error) throw new AgentError("model_refused", String(parsed.error).slice(0, 200));
  if (!parsed.message) throw new AgentError("no_answer", "The model sent no message.");
  return parsed.message;
}

function describeResult(result: unknown): string {
  const text = typeof result === "string" ? result : JSON.stringify(result ?? null);
  return text.length > agentMaxToolResultChars
    ? `${text.slice(0, agentMaxToolResultChars)}… [truncated: ask for a narrower list]`
    : text;
}

async function runTool(
  ctx: McpContext,
  name: string,
  args: Record<string, unknown>,
  confirmed: boolean,
  actions: AgentAction[],
): Promise<string> {
  const tool = findTool(name);
  if (!tool) {
    actions.push({ name: name || "(unnamed)", ok: false, note: "unknown tool" });
    return `Error: there is no tool called "${name}".`;
  }
  const reason = toolNeedsConfirmation(name, args);
  if (reason && !confirmed) {
    actions.push({ name, ok: false, note: "needs confirm" });
    return `NOT DONE: ${reason} Describe exactly what you are about to do and ask the owner to reply "confirm". Call this tool again only after a message containing that word.`;
  }
  try {
    const result = await tool.handler(ctx, args);
    actions.push({ name, ok: true, note: "" });
    return describeResult(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    actions.push({ name, ok: false, note: message.slice(0, 80) });
    return `Error: ${message}`;
  }
}

export async function runTelegramAgent(input: {
  ctx: McpContext;
  text: string;
  history: AgentTurn[];
  ownerName: string;
  /* Epoch milliseconds by which the reply must exist. */
  deadline: number;
}): Promise<AgentRun> {
  const config = agentModel();
  if (!config) {
    throw new AgentError("not_configured", "OLLAMA_BASE_URL is not set, so there is no model to talk to.");
  }
  const messages: OllamaMessage[] = [
    {
      role: "system",
      content: agentSystemPrompt({
        instructions: MCP_INSTRUCTIONS,
        agentEmail: input.ctx.email,
        ownerName: input.ownerName,
        now: new Date(),
      }),
    },
    ...input.history.map((turn): OllamaMessage => ({ role: turn.role, content: turn.content })),
    { role: "user", content: input.text },
  ];
  const actions: AgentAction[] = [];
  const confirmed = ownerConfirmed(input.text);
  let rounds = 0;

  while (rounds < agentMaxToolRounds) {
    const remaining = input.deadline - Date.now();
    if (remaining < 6_000) break;
    rounds += 1;
    const message = await chat(config, messages, true, remaining - 2_000);
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    messages.push({ role: "assistant", content: message.content ?? "", tool_calls: calls });
    if (!calls.length) {
      const reply = (message.content ?? "").trim();
      if (!reply) throw new AgentError("no_answer", "The model answered with nothing.");
      return { reply, actions, model: config.model, rounds };
    }
    for (const call of calls) {
      const name = typeof call.function?.name === "string" ? call.function.name : "";
      const args = readToolArguments(call.function?.arguments);
      const content = await runTool(input.ctx, name, args, confirmed, actions);
      messages.push({ role: "tool", content, tool_name: name });
    }
  }

  /* Out of rounds or time: one last answer in words, from what was done. */
  const remaining = input.deadline - Date.now();
  if (remaining >= 4_000) {
    messages.push({
      role: "user",
      content:
        "Stop calling tools now. In two or three short lines, tell the owner what you did and what is still outstanding.",
    });
    const message = await chat(config, messages, false, remaining - 1_000);
    const reply = (message.content ?? "").trim();
    if (reply) return { reply, actions, model: config.model, rounds };
  }
  return {
    reply:
      "I ran out of time before finishing. The actions below show what was done; send the rest again.",
    actions,
    model: config.model,
    rounds,
  };
}