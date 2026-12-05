import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, InventoryResult } from "./database.types";

type Client = SupabaseClient<Database>;

async function unwrapInventoryResult<T extends InventoryResult>(
  request: PromiseLike<{
    data: T | null;
    error: { message: string } | null;
  }>,
): Promise<T> {
  const { data, error } = await request;

  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    throw new Error("The inventory operation returned no result.");
  }

  return data;
}

export function adjustInventory(
  client: Client,
  input: {
    variantId: string;
    locationId: string;
    quantityDelta: number;
    referenceId: string | null;
    reason: string;
    idempotencyKey: string;
    allowNegativeAvailable?: boolean;
  },
) {
  return unwrapInventoryResult(
    client.rpc("adjust_inventory", {
      variant_id: input.variantId,
      location_id: input.locationId,
      quantity_delta: input.quantityDelta,
      reference_id: input.referenceId,
      reason: input.reason,
      idempotency_key: input.idempotencyKey,
      allow_negative_available: input.allowNegativeAvailable ?? false,
    }),
  );
}

export function receiveStock(
  client: Client,
  input: {
    variantId: string;
    locationId: string;
    quantity: number;
    referenceType: string;
    referenceId: string | null;
    note?: string | null;
    idempotencyKey: string;
  },
) {
  return unwrapInventoryResult(
    client.rpc("receive_stock", {
      variant_id: input.variantId,
      location_id: input.locationId,
      quantity: input.quantity,
      reference_type: input.referenceType,
      reference_id: input.referenceId,
      note: input.note ?? null,
      idempotency_key: input.idempotencyKey,
    }),
  );
}

/* Rates are optional because two callers post receipts: the staff portal,
   which asks for the buy and sell rate the delivery actually came in at, and
   the MCP tools, which only know the quantity. Omitting them keeps the
   original four-argument overload, which moves no rate at all. */
export function receivePurchaseOrderItem(
  client: Client,
  input: {
    purchaseOrderItemId: string;
    quantity: number;
    note?: string | null;
    idempotencyKey: string;
    unitCost?: number | null;
    sellPrice?: number | null;
  },
) {
  const rated = input.unitCost != null || input.sellPrice != null;

  return unwrapInventoryResult(
    client.rpc("receive_purchase_order_item", {
      purchase_order_item_id: input.purchaseOrderItemId,
      quantity: input.quantity,
      note: input.note ?? null,
      idempotency_key: input.idempotencyKey,
      ...(rated
        ? {
            unit_cost: input.unitCost ?? null,
            sell_price: input.sellPrice ?? null,
          }
        : {}),
    }),
  );
}

export function recordDamage(
  client: Client,
  input: {
    variantId: string;
    locationId: string;
    quantity: number;
    referenceId: string | null;
    reason: string;
    idempotencyKey: string;
  },
) {
  return unwrapInventoryResult(
    client.rpc("record_damage", {
      variant_id: input.variantId,
      location_id: input.locationId,
      quantity: input.quantity,
      reference_id: input.referenceId,
      reason: input.reason,
      idempotency_key: input.idempotencyKey,
    }),
  );
}

export function disposeDamagedStock(
  client: Client,
  input: {
    variantId: string;
    locationId: string;
    quantity: number;
    referenceId: string | null;
    reason: string;
    idempotencyKey: string;
  },
) {
  return unwrapInventoryResult(
    client.rpc("dispose_damaged_stock", {
      variant_id: input.variantId,
      location_id: input.locationId,
      quantity: input.quantity,
      reference_id: input.referenceId,
      reason: input.reason,
      idempotency_key: input.idempotencyKey,
    }),
  );
}

export async function inspectReturn(
  client: Client,
  input: {
    variantId: string;
    locationId: string;
    quantity: number;
    disposition: "restock" | "damaged";
    referenceId: string | null;
    reason: string;
    receiptIdempotencyKey: string;
    dispositionIdempotencyKey: string;
  },
) {
  const { data, error } = await client.rpc("inspect_return", {
    variant_id: input.variantId,
    location_id: input.locationId,
    quantity: input.quantity,
    disposition: input.disposition,
    reference_id: input.referenceId,
    reason: input.reason,
    receipt_idempotency_key: input.receiptIdempotencyKey,
    disposition_idempotency_key: input.dispositionIdempotencyKey,
  });

  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    throw new Error("The return inspection returned no result.");
  }

  return data;
}
