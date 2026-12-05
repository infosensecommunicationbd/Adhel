/* Where the database's new-order alert lands.

   private.queue_order_alert (20261112000500) posts each website order here
   as JSON, signed with the shared secret from the Supabase vault, and this
   route forwards it to the shop's Telegram chats. The bot token lives only
   in the server environment: the browser never sees this route and the
   database never sees the token. Nothing is looked up — the payload already
   carries the whole order and the chats it is for, so the route holds no
   database access at all.

   Configure ORDER_ALERT_SECRET (the same value the vault stores as
   order_alert_secret), TELEGRAM_BOT_TOKEN (from BotFather) and
   TELEGRAM_CHAT_ID (the chat alerts go to while Settings › Telegram names
   none). With the token or every chat missing the route answers
   not_configured and nothing is sent; there is no fallback channel to
   pretend with. */

import {
  alertChatIds,
  bearerToken,
  orderAlertMaxBodyBytes,
  orderAlertMessage,
  parseOrderAlert,
  secretsMatch,
} from "@/lib/order-alerts";
import { SITE_ORIGIN } from "@/lib/seo/site";

export const dynamic = "force-dynamic";

/* Telegram answers in well under a second; a hung connection must not hold
   a serverless function open for its whole limit. */
const TELEGRAM_TIMEOUT_MS = 10_000;

type TelegramReply = {
  ok?: boolean;
  description?: string;
  result?: { message_id?: number };
};

type Delivery = { ok: true; messageId: number | null } | { ok: false; error: string };

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function jsonError(code: string, message: string, status: number): Response {
  return jsonResponse({ ok: false, code, message }, status);
}

async function sendTelegram(token: string, chatId: string, text: string): Promise<Delivery> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      }),
      signal: controller.signal,
    });
    const reply = (await response.json().catch(() => null)) as TelegramReply | null;
    if (!response.ok || !reply?.ok) {
      /* Telegram's description names the real cause — a wrong chat id, a
         bot the user blocked, a malformed tag — and pg_net keeps the
         response, so the reason can be read from the database whenever a
         message never arrives. */
      return { ok: false, error: reply?.description ?? `Telegram answered ${response.status}.` };
    }
    return { ok: true, messageId: reply.result?.message_id ?? null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Telegram could not be reached." };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const secret = process.env.ORDER_ALERT_SECRET?.trim();
  if (!secret) {
    return jsonError("not_configured", "ORDER_ALERT_SECRET is not set on the server.", 503);
  }
  if (!secretsMatch(secret, bearerToken(request.headers.get("authorization")))) {
    return jsonError("unauthorized", "The alert secret did not match.", 401);
  }

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > orderAlertMaxBodyBytes) {
    return jsonError("too_large", "The alert body is larger than an order can be.", 413);
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > orderAlertMaxBodyBytes) {
      return jsonError("too_large", "The alert body is larger than an order can be.", 413);
    }
    body = JSON.parse(raw);
  } catch {
    return jsonError("bad_request", "The alert body is not JSON.", 400);
  }
  const alert = parseOrderAlert(body);
  if (!alert) {
    return jsonError("bad_request", "The body is not an order alert.", 400);
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const fallbackChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  /* Settings › Telegram names the chats; while it names none, the server's
     TELEGRAM_CHAT_ID is the one place alerts go. */
  const named = alertChatIds(body).map(String);
  const chatIds = named.length ? named : fallbackChatId ? [fallbackChatId] : [];
  if (!token || !chatIds.length) {
    return jsonError(
      "not_configured",
      "TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must both be set on the server.",
      503,
    );
  }

  const text = orderAlertMessage(alert, `${SITE_ORIGIN}/staff-portal#orders`);
  const delivered: number[] = [];
  const failed: string[] = [];
  for (const chatId of chatIds) {
    const outcome = await sendTelegram(token, chatId, text);
    if (outcome.ok) delivered.push(outcome.messageId ?? 0);
    else failed.push(`${chatId}: ${outcome.error}`);
  }
  if (!delivered.length) {
    return jsonError("telegram_refused", failed.join("; ") || "Telegram refused the message.", 502);
  }
  return jsonResponse(
    {
      ok: true,
      kind: alert.kind,
      telegram_message_id: delivered[0] || null,
      delivered: delivered.length,
      failed,
    },
    200,
  );
}