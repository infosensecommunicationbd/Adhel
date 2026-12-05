/* The store_settings row: whether the shop is closed for maintenance and the
   message shoppers see while it is. The pure helpers live in ../store-status
   so the middleware and the unit tests can use them without a client. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import {
  MAX_MAINTENANCE_MESSAGE_LENGTH,
  toStoreStatus,
  type StoreStatus,
} from "../store-status";

type Client = SupabaseClient<Database>;

const STORE_SETTINGS_COLUMNS = "maintenance_mode, maintenance_message";

export async function loadStoreStatus(client: Client): Promise<StoreStatus> {
  const { data, error } = await client
    .from("store_settings")
    .select(STORE_SETTINGS_COLUMNS)
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`Unable to load the store status: ${error.message}`);
  }
  return toStoreStatus(data);
}

/* One row exists site-wide; the save updates it by id, which the hosted
   database's safe-update guard insists on, and inserts it only if the table
   was somehow left empty. store_settings_manager_write refuses both paths
   unless the caller is an admin or manager. */
export async function saveStoreStatus(
  client: Client,
  status: StoreStatus,
): Promise<StoreStatus> {
  const payload = {
    maintenance_mode: status.maintenanceMode === true,
    maintenance_message: status.maintenanceMessage
      .trim()
      .slice(0, MAX_MAINTENANCE_MESSAGE_LENGTH),
  };

  const existing = await client
    .from("store_settings")
    .select("id")
    .limit(1)
    .maybeSingle();
  if (existing.error) {
    throw new Error(`Unable to save the store status: ${existing.error.message}`);
  }

  const { data, error } = existing.data
    ? await client
        .from("store_settings")
        .update(payload)
        .eq("id", existing.data.id)
        .select(STORE_SETTINGS_COLUMNS)
        .maybeSingle()
    : await client
        .from("store_settings")
        .insert(payload)
        .select(STORE_SETTINGS_COLUMNS)
        .maybeSingle();

  if (error) {
    throw new Error(`Unable to save the store status: ${error.message}`);
  }
  return toStoreStatus(data);
}
