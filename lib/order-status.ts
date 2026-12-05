/* What a shopper is told their order is doing.

   These words were duplicated in the confirmation page and the account order
   list, which was survivable while every order was cash on delivery and the
   two copies said the same thing. bKash broke that: pending_payment means two
   different things now, and a shopper who has already sent money must not be
   shown the same "Order received" as someone who will pay the rider.

   Staff wording lives separately, in the portal. It is deliberately blunter —
   "Awaiting payment" is the right thing to show the shop and the wrong thing to
   show the person who just paid. */

import type { CustomerOrder } from "./supabase/database.types";

const labels: Record<CustomerOrder["status"], string> = {
  draft: "Draft",
  pending_payment: "Order received",
  paid: "Payment confirmed",
  processing: "Preparing order",
  partially_fulfilled: "Partially fulfilled",
  fulfilled: "Delivered",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/* The payment method is optional because the status timeline labels past
   events, where it carries no meaning: an order that has since been confirmed
   should not have its history rewritten to say it is still being checked. */
export function customerOrderStatusLabel(
  status: CustomerOrder["status"],
  paymentMethod?: string | null,
  paymentStatus?: string | null,
): string {
  if (status === "pending_payment" && paymentMethod === "bkash") {
    return "Checking your bKash payment";
  }
  /* A due (baki) sale handed the goods over at the counter and went straight
     to processing — "Preparing order" would describe a delivery that is not
     coming. What this shopper is tracking is whether the money is settled,
     which lives on the payment intent: staff can fulfil a due order without
     the due having been collected, so the order status cannot answer this. */
  if (
    paymentMethod === "due" &&
    status !== "cancelled" &&
    status !== "refunded"
  ) {
    return paymentStatus === "paid" ? "Due cleared" : "Due — payment pending";
  }
  return labels[status];
}

/* The sentence under the label. Cash orders had no need of one — "Order
   received" says everything — but a bKash shopper is owed an explanation of
   what is happening to the money they have already sent. */
export function customerOrderStatusNote(
  status: CustomerOrder["status"],
  paymentMethod?: string | null,
  paymentStatus?: string | null,
): string | null {
  /* The due note mirrors the label: settled or not is the payment intent's
     answer, never the order status's. */
  if (
    paymentMethod === "due" &&
    status !== "cancelled" &&
    status !== "refunded"
  ) {
    return paymentStatus === "paid"
      ? "This due has been settled. Thank you!"
      : "You took this purchase on due (baki). Please settle it at the shop or with your next delivery.";
  }
  if (paymentMethod !== "bkash") return null;
  if (status === "pending_payment") {
    return "We are matching your transaction ID against our bKash statement. Your order is reserved and will be prepared once the payment is confirmed.";
  }
  if (status === "paid" || status === "processing") {
    return "Your bKash payment has been confirmed.";
  }
  return null;
}
