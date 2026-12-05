/* Telegram → the shop agent.

   Telegram posts every message sent to the bot here (setWebhook, with
   TELEGRAM_WEBHOOK_SECRET as the secret_token it must present). A chat is
   answered when it is the server's TELEGRAM_CHAT_ID or a chat linked in
   Settings › Telegram with instructions on; anyone else who finds the bot
   gets silence, except that "/link <code>" from any chat is checked against
   the pairing code the portal issued. The agent signs in as its own admin
   account and that token is checked exactly as the MCP checks a
   connector's, so deactivating the account in Staff access stops the agent
   too. The run itself is lib/telegram/agent.ts over the MCP tools.

   Telegram re-sends an update when a webhook is slow to answer, and a run
   can take most of this route's budget, so every update id is claimed in
   the database first and a retry returns at once. The reply is sent from
   here, not as the webhook's response, so the owner sees it however long
   the model took. */

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { McpAuthError, type McpContext } from "@/lib/mcp/auth";
import {
  claimTelegramUpdate,
  loadTelegramHistory,
  recordTelegramTurn,
  type AgentTurn,
} from "@/lib/supabase/telegram-agent";
import {
  agentChatIds,
  defaultTelegramSettings,
  linkTelegramChat,
  loadTelegramSettings,
  type TelegramSettings,
} from "@/lib/supabase/telegram-settings";
import { AgentError, runTelegramAgent, signInAgent } from "@/lib/telegram/agent";
import { runBotCommand } from "@/lib/telegram/commands";
import { botCommandsHelp, parseBotCommand } from "@/lib/telegram-commands";
import { secretsMatch } from "@/lib/order-alerts";
import {
  agentMaxHistoryTurns,
  chunkTelegramText,
  helpText,
  isAllowedChat,
  isHelpCommand,
  linkCode,
  readTelegramUpdate,
  summariseActions,
} from "@/lib/telegram-agent";

export const dynamic = "force-dynamic";
/* The platform's longest allowed run; the agent keeps a margin inside it so
   the reply is sent before the function is cut off. */
export const maxDuration = 60;
const RUN_BUDGET_MS = 48_000;

function ok(): Response {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}

async function telegram(token: string, method: string, body: Record<string, unknown>): Promise<void> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error(`[telegram-webhook] ${method} answered ${response.status}: ${detail.slice(0, 200)}`);
    }
  } catch (error) {
    console.error(`[telegram-webhook] ${method} failed:`, error instanceof Error ? error.message : error);
  }
}

async function reply(token: string, chatId: number, text: string): Promise<void> {
  for (const chunk of chunkTelegramText(text)) {
    await telegram(token, "sendMessage", {
      chat_id: chatId,
      text: chunk,
      link_preview_options: { is_disabled: true },
    });
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof AgentError) {
    /* A dead or unpaid model host must not leave the owner without the
       shop: the commands below never touch the model. */
    return `I could not do that: ${error.message}\n\n${botCommandsHelp}`;
  }
  if (error instanceof McpAuthError) {
    return `I could not do that: ${error.message}`;
  }
  console.error("[telegram-webhook] agent failed:", error);
  return "Something went wrong on my side and that message changed nothing. Try again in a moment.";
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!token || !secret) {
    return Response.json(
      { ok: false, code: "not_configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!secretsMatch(secret, request.headers.get("x-telegram-bot-api-secret-token"))) {
    return Response.json(
      { ok: false, code: "unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    /* Not an update; nothing Telegram should retry. */
    return ok();
  }
  const incoming = readTelegramUpdate(body);
  if (!incoming) return ok();
  const envAllowed = isAllowedChat(incoming.chatId, process.env.TELEGRAM_CHAT_ID);
  const code = linkCode(incoming.text);

  if (!isSupabaseConfigured()) {
    if (envAllowed || code !== null) {
      await reply(token, incoming.chatId, "The shop database is not connected on this deployment.");
    }
    return ok();
  }

  /* Sign in before deciding whether to answer: the linked chats live in the
     database, and a pairing attempt comes from a chat that is by definition
     not linked yet. A stranger costs one sign-in and gets silence. */
  let ctx: McpContext;
  try {
    ctx = await signInAgent();
  } catch (error) {
    if (envAllowed || code !== null) await reply(token, incoming.chatId, describeFailure(error));
    return ok();
  }

  if (code !== null) {
    if (!code) {
      await reply(
        token,
        incoming.chatId,
        "Send /link followed by the pairing code from Settings › Telegram, for example: /link AB12CD",
      );
      return ok();
    }
    try {
      const chat = await linkTelegramChat(ctx.client, code, incoming.chatId, incoming.chatTitle);
      await reply(
        token,
        incoming.chatId,
        `Linked. "${chat.title}" now receives order alerts and can give instructions. Change either in Settings › Telegram.`,
      );
    } catch (error) {
      await reply(
        token,
        incoming.chatId,
        error instanceof Error ? error.message : "The chat could not be linked.",
      );
    }
    return ok();
  }

  let settings: TelegramSettings = defaultTelegramSettings;
  try {
    settings = await loadTelegramSettings(ctx.client);
  } catch (error) {
    console.error("[telegram-webhook] could not read the settings:", error);
  }
  if (!envAllowed && !agentChatIds(settings).includes(incoming.chatId)) {
    console.log(`[telegram-webhook] ignored a message from chat ${incoming.chatId}`);
    return ok();
  }
  if (isHelpCommand(incoming.text)) {
    await reply(token, incoming.chatId, `${helpText()}\n\n${botCommandsHelp}`);
    return ok();
  }
  /* Model-free commands run whatever the model host is doing, and whether
     or not AI instructions are switched on. */
  const command = parseBotCommand(incoming.text);
  if (command) {
    await reply(token, incoming.chatId, await runBotCommand(ctx, command));
    return ok();
  }
  if (!settings.agentEnabled) {
    await reply(
      token,
      incoming.chatId,
      "Instructions from Telegram are switched off in Settings › Telegram. Order alerts are unaffected.",
    );
    return ok();
  }

  let fresh = true;
  try {
    fresh = await claimTelegramUpdate(ctx.client, incoming.updateId, incoming.chatId);
  } catch (error) {
    console.error("[telegram-webhook] could not claim the update:", error);
  }
  if (!fresh) return ok();

  void telegram(token, "sendChatAction", { chat_id: incoming.chatId, action: "typing" });

  let history: AgentTurn[] = [];
  try {
    history = await loadTelegramHistory(ctx.client, incoming.chatId, agentMaxHistoryTurns);
  } catch (error) {
    console.error("[telegram-webhook] could not read the history:", error);
  }
  try {
    await recordTelegramTurn(ctx.client, incoming.chatId, "user", incoming.text);
  } catch (error) {
    console.error("[telegram-webhook] could not record the message:", error);
  }

  try {
    const run = await runTelegramAgent({
      ctx,
      text: incoming.text,
      history,
      ownerName: incoming.senderName,
      deadline: startedAt + RUN_BUDGET_MS,
    });
    try {
      await recordTelegramTurn(ctx.client, incoming.chatId, "assistant", run.reply);
    } catch (error) {
      console.error("[telegram-webhook] could not record the reply:", error);
    }
    const footer = summariseActions(run.actions);
    await reply(token, incoming.chatId, footer ? `${run.reply}\n\n${footer}` : run.reply);
  } catch (error) {
    await reply(token, incoming.chatId, describeFailure(error));
  }
  return ok();
}