/* The shop's own figures live in public.delivery_settings and are edited from
   the staff portal — see lib/supabase/delivery-settings.ts. These are the
   values the shop opened on, and the floor used when that row cannot be read:
   a preview build with no Supabase, or a storefront rendering before the
   settings arrive. They are never a second opinion about the price, because
   place_order charges from the table. */
export const freeDeliveryThreshold = 0;
export const standardDeliveryFee = 60;

/* Free delivery is a switch, and it is off. The threshold is kept so the shop
   can turn the offer back on from the portal without a deploy, but while the
   switch is off it decides nothing: every basket with something in it pays
   the delivery charge. */
export type DeliverySettings = {
  deliveryFee: number;
  freeDeliveryThreshold: number;
  freeDeliveryEnabled: boolean;
};

export const defaultDeliverySettings: DeliverySettings = {
  deliveryFee: standardDeliveryFee,
  freeDeliveryThreshold,
  freeDeliveryEnabled: false,
};

/* Whether a basket of this size is delivered for nothing. Empty baskets are
   free because there is nothing to deliver; otherwise only a switched-on offer
   with a basket at or above its threshold waives the charge. */
export function qualifiesForFreeDelivery(
  subtotal: number,
  settings: DeliverySettings,
): boolean {
  if (subtotal <= 0) return true;
  return (
    settings.freeDeliveryEnabled && subtotal >= settings.freeDeliveryThreshold
  );
}

export function roundBdt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/* Mirrors private.delivery_fee_for. The two have to agree exactly: this one
   decides what the shopper is shown, that one decides what they are charged. */
export function calculateCommerceTotals(
  lines: ReadonlyArray<{ price: number; quantity: number }>,
  settings: DeliverySettings = defaultDeliverySettings,
  /* A coupon's discount, already worked out for this basket. It comes off
     the basket, never off the delivery charge, and never more than the
     basket — public.place_order applies the same rule. */
  discount = 0,
): { subtotal: number; discount: number; deliveryFee: number; total: number } {
  /* PostgreSQL assigns the line aggregate to numeric(14,2) before evaluating
     the free-delivery threshold. Round at the same boundary so checkout can
     never quote a different fee for fractional kg/ltr quantities. */
  const subtotal = roundBdt(
    lines.reduce((sum, line) => sum + line.price * line.quantity, 0),
  );
  const deliveryFee = qualifiesForFreeDelivery(subtotal, settings)
    ? 0
    : settings.deliveryFee;
  const applied = roundBdt(Math.min(Math.max(discount, 0), subtotal));
  return {
    subtotal,
    discount: applied,
    deliveryFee,
    total: roundBdt(subtotal - applied + deliveryFee),
  };
}

const bdtFormatter = new Intl.NumberFormat("en-BD", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatBdt(value: number): string {
  return `৳${bdtFormatter.format(roundBdt(value))}`;
}
