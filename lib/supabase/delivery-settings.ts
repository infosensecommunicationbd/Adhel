/* The shop's delivery policy: what delivery costs, whether a large enough
   basket is delivered free, and the basket size that earns it.

   These used to be constants compiled into the bundle. They live in
   public.delivery_settings now, because place_order charges against that row —
   so anything the storefront quotes has to come from the same place or the
   shop advertises one price and bills another. The defaults in
   ../commerce-totals are the floor when the row cannot be read (preview builds
   with no Supabase, or an outage), never a second opinion about the price. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import {
  defaultDeliverySettings,
  type DeliverySettings,
} from "../commerce-totals";

type Client = SupabaseClient<Database>;

type DeliverySettingsRow = {
  delivery_fee: number | string | null;
  free_delivery_threshold: number | string | null;
  free_delivery_enabled: boolean | null;
};

const DELIVERY_SETTINGS_COLUMNS =
  "delivery_fee, free_delivery_threshold, free_delivery_enabled";

/* numeric(14,2) arrives as a string from PostgREST whenever it cannot be held
   exactly as a double, so every read goes through Number() rather than a cast.
   A value that will not parse falls back rather than becoming NaN and
   poisoning every total on the page. */
function toAmount(value: number | string | null, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : fallback;
}

export function toDeliverySettings(
  row: DeliverySettingsRow | null,
): DeliverySettings {
  if (!row) return defaultDeliverySettings;
  return {
    deliveryFee: toAmount(row.delivery_fee, defaultDeliverySettings.deliveryFee),
    freeDeliveryThreshold: toAmount(
      row.free_delivery_threshold,
      defaultDeliverySettings.freeDeliveryThreshold,
    ),
    /* Anything but an explicit true is "off": the offer must never switch
       itself on because a value failed to arrive. */
    freeDeliveryEnabled: row.free_delivery_enabled === true,
  };
}

export async function loadDeliverySettings(
  client: Client,
): Promise<DeliverySettings> {
  const { data, error } = await client
    .from("delivery_settings")
    .select(DELIVERY_SETTINGS_COLUMNS)
    .limit(1)
    .maybeSingle();
  if (!error) {
    return toDeliverySettings(data);
  }
  /* Until 20260928000100_free_delivery_switch has been applied, the flag column
     is missing. Fall back to fee + threshold only and keep the offer OFF so a
     storefront never advertises free delivery from an unmigrated database. */
  if (/free_delivery_enabled/i.test(error.message)) {
    const legacy = await client
      .from("delivery_settings")
      .select("delivery_fee, free_delivery_threshold")
      .limit(1)
      .maybeSingle();
    if (legacy.error) {
      throw new Error(
        `Unable to load the delivery settings: ${legacy.error.message}`,
      );
    }
    return toDeliverySettings(
      legacy.data
        ? { ...legacy.data, free_delivery_enabled: false }
        : null,
    );
  }
  throw new Error(`Unable to load the delivery settings: ${error.message}`);
}

/* One row exists site-wide, so the save updates whatever is there rather than
   addressing it by id — and inserts it if the table was somehow left empty,
   which keeps the editor working against a database seeded before this table
   existed. Both paths are refused by delivery_settings_manager_write unless
   the caller is an admin or manager. */
export async function saveDeliverySettings(
  client: Client,
  settings: DeliverySettings,
): Promise<DeliverySettings> {
  const payload = {
    delivery_fee: settings.deliveryFee,
    free_delivery_threshold: settings.freeDeliveryThreshold,
    free_delivery_enabled: settings.freeDeliveryEnabled,
  };

  const existing = await client
    .from("delivery_settings")
    .select("id")
    .limit(1)
    .maybeSingle();
  if (existing.error) {
    throw new Error(
      `Unable to save the delivery settings: ${existing.error.message}`,
    );
  }

  const { data, error } = existing.data
    ? await client
        .from("delivery_settings")
        .update(payload)
        .eq("id", existing.data.id)
        .select(DELIVERY_SETTINGS_COLUMNS)
        .maybeSingle()
    : await client
        .from("delivery_settings")
        .insert(payload)
        .select(DELIVERY_SETTINGS_COLUMNS)
        .maybeSingle();

  if (error) {
    throw new Error(`Unable to save the delivery settings: ${error.message}`);
  }
  return toDeliverySettings(data);
}
