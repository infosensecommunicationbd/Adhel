/* The one database call behind Settings › Order alerts and the MCP's
 * send_test_order_alert: ask the database to push a test message down the
 * same pipe a real website order takes (trigger → pg_net → /api/order-alerts
 * → Telegram). The database answers as soon as the request is queued;
 * whether Telegram received it is something only the chat can say.
 *
 * Only type imports here, so a node test can load it directly.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

export type OrderAlertTestResult = {
  /* pg_net's id for the queued request; net._http_response rows carry it. */
  requestId: number;
  queuedAt: string;
};

export async function sendOrderAlertTest(client: Client): Promise<OrderAlertTestResult> {
  const { data, error } = await client.rpc("send_order_alert_test");
  if (error) throw new Error(`Unable to send the test alert: ${error.message}`);
  const record =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const requestId = Number(record.request_id);
  if (!Number.isFinite(requestId)) {
    throw new Error("The database did not queue the test alert.");
  }
  const queuedAt =
    typeof record.queued_at === "string" ? record.queued_at : new Date().toISOString();
  return { requestId, queuedAt };
}
