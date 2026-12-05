/* Settings › Telegram reads the bot's health here: who the bot is, whether
   Telegram is delivering to the webhook, which server settings are present,
   and whether the agent's account can sign in. Staff only, through their
   own session token, the same check the listing assistant makes. Secrets
   are reported as present or absent, never echoed. */

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { McpAuthError, authenticateStaffRequest } from "@/lib/mcp/auth";
import { configuredOllama } from "@/lib/ollama";
import { AgentError, signInAgent } from "@/lib/telegram/agent";

export const dynamic = "force-dynamic";

const STATUS_ROLES: ReadonlySet<string> = new Set(["admin", "manager"]);

type TelegramReply<T> = { ok?: boolean; result?: T };

async function telegramGet<T>(token: string, method: string): Promise<T | null> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      signal: AbortSignal.timeout(8_000),
    });
    const reply = (await response.json().catch(() => null)) as TelegramReply<T> | null;
    return reply?.ok && reply.result !== undefined ? reply.result : null;
  } catch {
    return null;
  }
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request): Promise<Response> {
  if (!isSupabaseConfigured()) {
    return jsonResponse({ code: "not_configured", message: "Supabase is not configured." }, 503);
  }
  try {
    await authenticateStaffRequest(
      request,
      STATUS_ROLES,
      "Only an active admin or manager can read the bot status.",
    );
  } catch (error) {
    if (error instanceof McpAuthError) {
      return jsonResponse({ code: "forbidden", message: error.message }, error.status);
    }
    throw error;
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const [bot, webhook] = token
    ? await Promise.all([
        telegramGet<{ username?: string; first_name?: string }>(token, "getMe"),
        telegramGet<{
          url?: string;
          pending_update_count?: number;
          last_error_message?: string;
          last_error_date?: number;
        }>(token, "getWebhookInfo"),
      ])
    : [null, null];

  let agent: { state: "ok" | "failed"; detail: string };
  try {
    const ctx = await signInAgent();
    agent = { state: "ok", detail: ctx.email };
  } catch (error) {
    agent = {
      state: "failed",
      detail:
        error instanceof AgentError || error instanceof McpAuthError
          ? error.message
          : "The agent account could not be checked.",
    };
  }

  return jsonResponse({
    bot: bot ? { username: bot.username ?? null, name: bot.first_name ?? null } : null,
    webhook: webhook
      ? {
          url: webhook.url ?? "",
          pending: webhook.pending_update_count ?? 0,
          lastError: webhook.last_error_message ?? null,
          lastErrorAt: webhook.last_error_date
            ? new Date(webhook.last_error_date * 1000).toISOString()
            : null,
        }
      : null,
    server: {
      botToken: Boolean(token),
      webhookSecret: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()),
      alertSecret: Boolean(process.env.ORDER_ALERT_SECRET?.trim()),
      fallbackChatId: Boolean(process.env.TELEGRAM_CHAT_ID?.trim()),
      model: process.env.TELEGRAM_AGENT_MODEL?.trim() || configuredOllama()?.model || null,
    },
    agent,
  });
}