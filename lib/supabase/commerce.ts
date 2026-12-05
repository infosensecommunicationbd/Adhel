"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CartResult,
  CustomerOrder,
  Database,
  Json,
  OrderPlacementResult,
} from "./database.types";

type Client = SupabaseClient<Database>;

/* What public.place_order accepts from the storefront. The payment_intents
   table knows about nagad and card as well, but only the staff POS records
   those, and place_order rejects them from a shopper. */
export type StorefrontPaymentMethod = "cash_on_delivery" | "bkash";

function requireResult<T>(
  result: { data: T | null; error: { message: string } | null },
  label: string,
): T {
  if (result.error) {
    throw new Error(`${label}: ${result.error.message}`);
  }
  if (!result.data) {
    throw new Error(`${label}: no data returned`);
  }
  return result.data;
}

/* The session this browser already holds, or null. Never creates one: a guest
   browsing the shop must leave nothing behind on the server, and every new
   auth user is a customers row in the staff portal. */
export async function getShopperSession(client: Client) {
  const current = await client.auth.getSession();
  if (current.error) throw new Error(current.error.message);
  return current.data.session;
}

/* The one place an anonymous session is created. Only submitOrder in
   commerce-context may call it, and only when a guest is placing an order —
   that is the moment their customers row should come to exist. */
export async function ensureShopperSession(client: Client) {
  const current = await getShopperSession(client);
  if (current) return current;

  const anonymous = await client.auth.signInAnonymously();
  if (anonymous.error) throw new Error(anonymous.error.message);
  if (!anonymous.data.session) {
    throw new Error("Anonymous shopping session was not created.");
  }
  return anonymous.data.session;
}

export async function loadCart(client: Client): Promise<CartResult> {
  return requireResult(await client.rpc("get_my_cart"), "Load cart");
}

export async function setCartItem(
  client: Client,
  sku: string,
  quantity: number,
): Promise<CartResult> {
  return requireResult(
    await client.rpc("set_cart_item", { sku, quantity }),
    "Update cart",
  );
}

export async function placeOrder(
  client: Client,
  input: {
    items: Array<{ sku: string; quantity: number }>;
    customerName: string;
    email: string;
    phone: string;
    shippingAddress: {
      address_line_1: string;
      address_line_2?: string;
      area?: string;
      city: string;
      postal_code?: string;
      delivery_notes?: string;
    };
    paymentMethod: StorefrontPaymentMethod;
    /* The bKash transaction ID and the number it was sent from. place_order
       requires both when the method is bkash and discards them otherwise, so
       they are passed as typed rather than conditionally omitted. */
    paymentReference?: string;
    paymentSender?: string;
    notes?: string;
    idempotencyKey: string;
    /* A coupon code the shopper applied. place_order re-checks it and
       applies the discount itself; the browser's figure is only a preview. */
    couponCode?: string;
  },
): Promise<OrderPlacementResult> {
  return requireResult(
    await client.rpc("place_order", {
      items: input.items as Json,
      customer_name: input.customerName,
      email: input.email,
      phone: input.phone,
      shipping_address: input.shippingAddress as Json,
      payment_method: input.paymentMethod,
      notes: input.notes ?? "",
      idempotency_key: input.idempotencyKey,
      payment_reference: input.paymentReference ?? null,
      payment_sender: input.paymentSender ?? null,
      coupon_code: input.couponCode?.trim() || null,
    }),
    "Place order",
  );
}

export async function loadOrders(client: Client): Promise<CustomerOrder[]> {
  return requireResult(await client.rpc("get_my_orders"), "Load orders");
}

export async function cancelOrder(
  client: Client,
  orderId: string,
  reason: string,
) {
  return requireResult(
    await client.rpc("cancel_order", {
      order_id: orderId,
      reason,
      idempotency_key: crypto.randomUUID(),
    }),
    "Cancel order",
  );
}
