/* Settings › Telegram: which chats the bot alerts and listens to, the two
 * master switches, and the pairing code that links a new chat. One document
 * (private.telegram_settings, 20261112000800), read and written through
 * admin RPCs; the portal, the webhook and the MCP share this module.
 *
 * Only type imports here, so the node test can load it directly.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";

type Client = SupabaseClient<Database>;

export type TelegramChat = {
  chatId: number;
  title: string;
  alerts: boolean;
  agent: boolean;
  linkedAt: string | null;
};

export type TelegramSettings = {
  alertsEnabled: boolean;
  agentEnabled: boolean;
  chats: TelegramChat[];
  pairingCode: string | null;
  pairingExpiresAt: string | null;
};

export const telegramChatTitleMax = 80;

export const defaultTelegramSettings: TelegramSettings = {
  alertsEnabled: true,
  agentEnabled: true,
  chats: [],
  pairingCode: null,
  pairingExpiresAt: null,
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function chatFrom(raw: unknown): TelegramChat | null {
  const row = record(raw);
  /* The database writes snake_case; the MCP hands back what it was given,
     which is this module's camelCase. Both are read. */
  const rawId = row.chat_id ?? row.chatId;
  const id = typeof rawId === "number" ? rawId : Number(rawId);
  if (!Number.isInteger(id)) return null;
  const linkedAt = row.linked_at ?? row.linkedAt;
  return {
    chatId: id,
    title: typeof row.title === "string" ? row.title.trim().slice(0, telegramChatTitleMax) : "",
    alerts: row.alerts !== false,
    agent: row.agent !== false,
    linkedAt: typeof linkedAt === "string" ? linkedAt : null,
  };
}

/* Fills missing keys from the defaults and drops anything that is not a
   chat, so an older or hand-edited document still renders. */
export function toTelegramSettings(raw: unknown): TelegramSettings {
  const doc = record(raw);
  const chats: TelegramChat[] = [];
  if (Array.isArray(doc.chats)) {
    for (const entry of doc.chats) {
      const chat = chatFrom(entry);
      if (chat && !chats.some((known) => known.chatId === chat.chatId)) chats.push(chat);
    }
  }
  const rawCode = doc.pairing_code ?? doc.pairingCode;
  const code = typeof rawCode === "string" && rawCode.trim() ? rawCode.trim().toUpperCase() : null;
  const rawExpiry = doc.pairing_expires_at ?? doc.pairingExpiresAt;
  return {
    alertsEnabled: (doc.alerts_enabled ?? doc.alertsEnabled) !== false,
    agentEnabled: (doc.agent_enabled ?? doc.agentEnabled) !== false,
    chats,
    pairingCode: code,
    pairingExpiresAt: code && typeof rawExpiry === "string" ? rawExpiry : null,
  };
}

/* The shape save_telegram_settings takes: the switches and the per-chat
   flags. Chats are added only by pairing, never here. */
export function telegramSettingsDocument(settings: TelegramSettings): Json {
  return {
    alerts_enabled: settings.alertsEnabled,
    agent_enabled: settings.agentEnabled,
    chats: settings.chats.map((chat) => ({
      chat_id: chat.chatId,
      title: chat.title,
      alerts: chat.alerts,
      agent: chat.agent,
    })),
  };
}

export function telegramSettingsEquals(a: TelegramSettings, b: TelegramSettings): boolean {
  return JSON.stringify(telegramSettingsDocument(a)) === JSON.stringify(telegramSettingsDocument(b));
}

/* Chats allowed to give the bot instructions. The master switch is judged
   separately, so a switched-off bot can still say why it is quiet. */
export function agentChatIds(settings: TelegramSettings): number[] {
  return settings.chats.filter((chat) => chat.agent).map((chat) => chat.chatId);
}

export function alertChatIdsOf(settings: TelegramSettings): number[] {
  if (!settings.alertsEnabled) return [];
  return settings.chats.filter((chat) => chat.alerts).map((chat) => chat.chatId);
}

export async function loadTelegramSettings(client: Client): Promise<TelegramSettings> {
  const { data, error } = await client.rpc("get_telegram_settings");
  if (error) throw new Error(`Unable to load the Telegram settings: ${error.message}`);
  return toTelegramSettings(data);
}

export async function saveTelegramSettings(
  client: Client,
  settings: TelegramSettings,
): Promise<TelegramSettings> {
  const { data, error } = await client.rpc("save_telegram_settings", {
    content: telegramSettingsDocument(settings),
  });
  if (error) throw new Error(`Unable to save the Telegram settings: ${error.message}`);
  return toTelegramSettings(data);
}

export async function createTelegramPairingCode(
  client: Client,
): Promise<{ code: string; expiresAt: string }> {
  const { data, error } = await client.rpc("telegram_pairing_code");
  if (error) throw new Error(`Unable to create a pairing code: ${error.message}`);
  const row = record(data);
  if (typeof row.code !== "string" || typeof row.expires_at !== "string") {
    throw new Error("The database did not return a pairing code.");
  }
  return { code: row.code, expiresAt: row.expires_at };
}

/* The database's own words come back unchanged: "wrong or expired" is the
   sentence the chat should see. */
export async function linkTelegramChat(
  client: Client,
  code: string,
  chatId: number,
  title: string,
): Promise<TelegramChat> {
  const { data, error } = await client.rpc("telegram_link_chat", {
    p_code: code,
    p_chat_id: chatId,
    p_title: title,
  });
  if (error) throw new Error(error.message);
  const chat = chatFrom(data);
  if (!chat) throw new Error("The database did not record the chat.");
  return chat;
}