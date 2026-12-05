/* The three database calls behind the Telegram webhook: claim an update id
 * once, read the chat's recent turns, record a turn. All run as the agent's
 * own admin session; the tables sit in the private schema (20261112000700).
 *
 * Only type imports here, so a node test can load it directly.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

export type AgentTurn = { role: "user" | "assistant"; content: string; at: string };

/* True the first time Telegram delivers this update; false on its retries. */
export async function claimTelegramUpdate(
  client: Client,
  updateId: number,
  chatId: number,
): Promise<boolean> {
  const { data, error } = await client.rpc("telegram_agent_claim_update", {
    p_update_id: updateId,
    p_chat_id: chatId,
  });
  if (error) throw new Error(`Unable to record the Telegram update: ${error.message}`);
  return data === true;
}

export async function loadTelegramHistory(
  client: Client,
  chatId: number,
  limit: number,
): Promise<AgentTurn[]> {
  const { data, error } = await client.rpc("telegram_agent_history", {
    p_chat_id: chatId,
    p_limit: limit,
  });
  if (error) throw new Error(`Unable to read the Telegram conversation: ${error.message}`);
  if (!Array.isArray(data)) return [];
  const turns: AgentTurn[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    if ((row.role !== "user" && row.role !== "assistant") || typeof row.content !== "string") {
      continue;
    }
    turns.push({ role: row.role, content: row.content, at: typeof row.at === "string" ? row.at : "" });
  }
  return turns;
}

export async function recordTelegramTurn(
  client: Client,
  chatId: number,
  role: "user" | "assistant",
  content: string,
): Promise<void> {
  const { error } = await client.rpc("telegram_agent_record_turn", {
    p_chat_id: chatId,
    p_role: role,
    p_content: content,
  });
  if (error) throw new Error(`Unable to record the Telegram turn: ${error.message}`);
}