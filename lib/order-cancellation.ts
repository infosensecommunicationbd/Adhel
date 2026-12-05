/* Why an order was cancelled, in words the customer will read.
 *
 * Staff pick a reason and may add a comment; the two become the note on the
 * order's `cancelled` status event, which the customer's account page shows
 * under "Why this order was cancelled". Kept free of runtime imports so the
 * node test can load it directly.
 */

export type CancellationReason = {
  id: string;
  /* What staff see in the dialog. */
  label: string;
  /* What the customer reads. Empty for "other": the comment is the whole note. */
  customerText: string;
};

export const cancellationReasons: readonly CancellationReason[] = [
  {
    id: "out_of_stock",
    label: "Item out of stock",
    customerText: "One or more items in this order are out of stock",
  },
  {
    id: "customer_request",
    label: "Customer asked to cancel",
    customerText: "Cancelled at your request",
  },
  {
    id: "unreachable",
    label: "Could not reach the customer",
    customerText: "We could not reach you to confirm the order",
  },
  {
    id: "address",
    label: "Address outside the delivery area",
    customerText: "The delivery address is outside our delivery area",
  },
  {
    id: "payment",
    label: "Payment not received",
    customerText: "Payment for this order was not received",
  },
  {
    id: "duplicate",
    label: "Duplicate order",
    customerText: "This was a duplicate of another order",
  },
  { id: "other", label: "Other reason", customerText: "" },
];

export const cancellationCommentMax = 300;

/* Turns a picked reason and an optional comment into the single line the
   customer sees, or says what is missing. */
export function buildCancellationNote(
  reasonId: string,
  comment: string,
): { note: string; error?: undefined } | { note?: undefined; error: string } {
  const reason = cancellationReasons.find((entry) => entry.id === reasonId);
  if (!reason) return { error: "Choose a reason for cancelling." };
  const text = comment.replace(/\s+/g, " ").trim();
  if (text.length > cancellationCommentMax) {
    return { error: `Keep the comment under ${cancellationCommentMax} characters.` };
  }
  if (!reason.customerText && !text) {
    return { error: "Say why the order is being cancelled." };
  }
  if (!reason.customerText) return { note: text };
  return { note: text ? `${reason.customerText} — ${text}` : reason.customerText };
}

/* The reason a customer's account should show for a cancelled order: the
   note on the most recent `cancelled` event, if any. */
export function cancellationReasonFrom(
  events: ReadonlyArray<{ status: string; note?: string | null }>,
): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.status !== "cancelled") continue;
    const note = event.note?.trim();
    return note || null;
  }
  return null;
}
