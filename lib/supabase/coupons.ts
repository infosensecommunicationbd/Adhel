/* Coupon codes: a flat amount or a percentage off the basket, typed by the
   shopper at checkout. Staff create them in the portal with a value, an
   optional window, a minimum basket, and an optional use limit.

   The discount a shopper sees is a preview. What they are charged is decided
   by public.place_order, which re-checks the code and applies the discount
   itself, so a code that expires between the preview and the order is
   refused by the database rather than honoured by the browser. couponDiscount
   below mirrors private.coupon_check exactly for that reason: the two must
   agree to the taka.

   No "use client" directive and no runtime imports, like homepage-content.ts:
   the server reads coupons for the pop-up, and the unit tests load this file
   directly. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

export type CouponKind = "flat" | "percent";

export type Coupon = {
  id: string;
  code: string;
  kind: CouponKind;
  value: number;
  minSubtotal: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  maxUses: number | null;
  timesUsed: number;
  note: string;
  /* Only a shopper with no earlier order that counts (not cancelled) may use
     it, matched on account or phone by the database. */
  firstOrderOnly: boolean;
  /* Ceiling in taka on a percentage coupon's discount; null for none. */
  maxDiscount: number | null;
  createdAt: string;
  updatedAt: string;
};

/* What the editor and the connector send to create or change a coupon. */
export type CouponInput = {
  code: string;
  kind: CouponKind;
  value: number;
  minSubtotal: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  maxUses: number | null;
  note: string;
  firstOrderOnly: boolean;
  maxDiscount: number | null;
};

export type CouponStatus =
  | "ok"
  | "not_found"
  | "inactive"
  | "not_started"
  | "expired"
  | "exhausted"
  | "not_first_order"
  | "min_subtotal";

/* The answer to "does this code work for this basket". discount is what it
   would take off the subtotal given; for a null subtotal (the pop-up asking
   whether a code is worth showing) it is 0 and min_subtotal is not checked. */
export type CouponCheck = {
  status: CouponStatus;
  code: string;
  kind: CouponKind | null;
  value: number;
  discount: number;
  minSubtotal: number;
  endsAt: string | null;
  maxDiscount: number | null;
  firstOrderOnly: boolean;
};

export const couponCodeLimit = 32;
export const couponNoteLimit = 200;
export const couponCodePattern = /^[A-Z0-9_-]{2,32}$/;

export function normalizeCouponCode(value: string): string {
  return value.trim().toUpperCase().slice(0, couponCodeLimit);
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/* Mirrors the arithmetic in private.coupon_check: a percentage of the
   subtotal (rounded, then held to max_discount when the coupon has one) or a
   flat amount, never more than the subtotal itself, rounded the way
   numeric(14,2) rounds. */
export function couponDiscount(
  coupon: { kind: CouponKind; value: number; maxDiscount?: number | null },
  subtotal: number,
): number {
  if (!Number.isFinite(subtotal) || subtotal <= 0) return 0;
  let raw = roundMoney(
    coupon.kind === "percent"
      ? (subtotal * Math.min(Math.max(coupon.value, 0), 100)) / 100
      : Math.max(coupon.value, 0),
  );
  if (
    coupon.kind === "percent" &&
    coupon.maxDiscount !== null &&
    coupon.maxDiscount !== undefined &&
    Number.isFinite(coupon.maxDiscount)
  ) {
    raw = Math.min(raw, roundMoney(coupon.maxDiscount));
  }
  return roundMoney(Math.min(raw, subtotal));
}

/* Whether a coupon can be used at this instant, for this basket. The order
   of checks is the order the shopper would want to hear about them. */
export function couponStatus(
  coupon: Pick<
    Coupon,
    "isActive" | "startsAt" | "endsAt" | "maxUses" | "timesUsed" | "minSubtotal"
  >,
  now: number,
  subtotal: number | null,
): CouponStatus {
  if (!coupon.isActive) return "inactive";
  if (coupon.startsAt && Date.parse(coupon.startsAt) > now) return "not_started";
  if (coupon.endsAt && Date.parse(coupon.endsAt) <= now) return "expired";
  if (coupon.maxUses !== null && coupon.timesUsed >= coupon.maxUses) {
    return "exhausted";
  }
  if (subtotal !== null && subtotal < coupon.minSubtotal) return "min_subtotal";
  return "ok";
}

/* The sentence a shopper reads under the coupon box. The minimum is handed
   in already formatted so this module needs no money formatter. */
/* Plain-text benefit a shopper reads next to a code, derived from
   the coupon record so the Hot deals chip and the entry pop-up never need a
   hard-coded percentage. */
type CouponBenefitSource = {
  kind: CouponKind;
  value: number;
  maxDiscount?: number | null;
  firstOrderOnly?: boolean;
};

function couponCapText(coupon: CouponBenefitSource): string {
  return coupon.kind === "percent" &&
    typeof coupon.maxDiscount === "number" &&
    Number.isFinite(coupon.maxDiscount) &&
    coupon.maxDiscount > 0
    ? `, up to ${formatCouponTaka(coupon.maxDiscount)}`
    : "";
}

/* "10% off", "10% off, up to ৳50", "10% off your first order, up to ৳50". */
export function formatCouponBenefit(coupon: CouponBenefitSource): string {
  const value = Number.isFinite(coupon.value) ? coupon.value : 0;
  const base =
    coupon.kind === "percent"
      ? `${trimCouponNumber(value)}% off`
      : `${formatCouponTaka(value)} off`;
  return `${base}${coupon.firstOrderOnly ? " your first order" : ""}${couponCapText(coupon)}`;
}

/* Longer phrase for staff previews and pop-up subtitles. */
export function formatCouponBenefitPhrase(coupon: CouponBenefitSource): string {
  const value = Number.isFinite(coupon.value) ? coupon.value : 0;
  const base =
    coupon.kind === "percent"
      ? `${trimCouponNumber(value)}% off`
      : `${formatCouponTaka(value)} off`;
  return `${base} your ${coupon.firstOrderOnly ? "first " : ""}order${couponCapText(coupon)}`;
}

/* Min basket and expiry, joined with a middle dot. Empty when neither is set. */
export function formatCouponRules(
  coupon: { minSubtotal: number; endsAt: string | null },
): string {
  const parts: string[] = [];
  if (Number.isFinite(coupon.minSubtotal) && coupon.minSubtotal > 0) {
    parts.push(`Min. basket ${formatCouponTaka(coupon.minSubtotal)}`);
  }
  if (coupon.endsAt) {
    const ms = Date.parse(coupon.endsAt);
    if (Number.isFinite(ms)) {
      parts.push(
        `Ends ${new Date(ms).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Dhaka",
        })}`,
      );
    }
  }
  return parts.join(" · ");
}

/* One line for chips: "ADHEL2026 — 10% off". */
export function formatCouponOfferLine(
  coupon: { code: string } & CouponBenefitSource,
): string {
  return `${coupon.code} — ${formatCouponBenefit(coupon)}`;
}

/* What the storefront prints wherever a promo code is advertised. Built from
   a live check_coupon answer so an expired code never reaches a shopper. */
export type PromoCouponOffer = {
  code: string;
  benefit: string;
  rules: string;
};

export function toPromoCouponOffer(check: CouponCheck): PromoCouponOffer | null {
  if (check.status !== "ok" || !check.kind) return null;
  const coupon = {
    kind: check.kind,
    value: check.value,
    maxDiscount: check.maxDiscount,
    firstOrderOnly: check.firstOrderOnly,
  };
  return {
    code: check.code,
    benefit: formatCouponBenefit(coupon),
    rules: formatCouponRules({
      minSubtotal: check.minSubtotal,
      endsAt: check.endsAt,
    }),
  };
}

function trimCouponNumber(value: number): string {
  const rounded = roundMoney(value);
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/* Local taka formatter so this module stays free of runtime imports. */
function formatCouponTaka(value: number): string {
  const rounded = roundMoney(value);
  const formatted = rounded.toLocaleString("en-BD", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `৳${formatted}`;
}

export function couponStatusMessage(
  status: CouponStatus,
  minSubtotalText?: string,
): string {
  switch (status) {
    case "ok":
      return "Coupon applied.";
    case "not_found":
      return "That code was not found. Check the spelling and try again.";
    case "inactive":
      return "That coupon is not available right now.";
    case "not_started":
      return "That coupon is not valid yet.";
    case "expired":
      return "That coupon has expired.";
    case "exhausted":
      return "That coupon has been used up.";
    case "not_first_order":
      return "This coupon is for a first order only, and this account or phone number has ordered before.";
    case "min_subtotal":
      return minSubtotalText
        ? `Add more to your basket: this coupon needs a subtotal of ${minSubtotalText}.`
        : "Your basket is below this coupon's minimum.";
  }
}

export type CouponErrors = Record<string, string>;

/* Field-level problems in the words the editor shows. The percentage cap is
   the owner's rule: a coupon can never take off more than the whole basket. */
export function validateCouponInput(input: CouponInput): CouponErrors {
  const errors: CouponErrors = {};
  const code = normalizeCouponCode(input.code);
  if (!code) errors.code = "Give the coupon a code.";
  else if (!couponCodePattern.test(code)) {
    errors.code = "A code is 2 to 32 letters, numbers, - or _ with no spaces.";
  }
  if (input.kind !== "flat" && input.kind !== "percent") {
    errors.kind = "Choose a flat amount or a percentage.";
  }
  if (!Number.isFinite(input.value) || input.value <= 0) {
    errors.value = "The discount has to be more than zero.";
  } else if (input.kind === "percent" && input.value > 100) {
    errors.value = "A percentage cannot be more than 100%.";
  }
  if (input.maxDiscount !== null) {
    if (input.kind !== "percent") {
      errors.maxDiscount = "A maximum discount only applies to a percentage coupon.";
    } else if (!Number.isFinite(input.maxDiscount) || input.maxDiscount <= 0) {
      errors.maxDiscount = "The maximum discount has to be more than zero, or empty for no cap.";
    }
  }
  if (!Number.isFinite(input.minSubtotal) || input.minSubtotal < 0) {
    errors.minSubtotal = "The minimum basket cannot be negative.";
  }
  if (input.startsAt && !Number.isFinite(Date.parse(input.startsAt))) {
    errors.startsAt = "Enter a valid start.";
  }
  if (input.endsAt && !Number.isFinite(Date.parse(input.endsAt))) {
    errors.endsAt = "Enter a valid end.";
  }
  if (
    input.startsAt &&
    input.endsAt &&
    !errors.startsAt &&
    !errors.endsAt &&
    Date.parse(input.endsAt) <= Date.parse(input.startsAt)
  ) {
    errors.endsAt = "The end has to come after the start.";
  }
  if (
    input.maxUses !== null &&
    (!Number.isInteger(input.maxUses) || input.maxUses < 1)
  ) {
    errors.maxUses = "The use limit is a whole number of at least 1, or empty for no limit.";
  }
  if (input.note.length > couponNoteLimit) {
    errors.note = `Keep the note under ${couponNoteLimit} characters.`;
  }
  return errors;
}

type CouponRow = Database["public"]["Tables"]["coupons"]["Row"];

export function toCoupon(row: CouponRow): Coupon {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind === "percent" ? "percent" : "flat",
    value: Number(row.value),
    minSubtotal: Number(row.min_subtotal),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    isActive: row.is_active,
    maxUses: row.max_uses,
    timesUsed: row.times_used,
    note: row.note,
    firstOrderOnly: row.first_order_only,
    maxDiscount: row.max_discount === null ? null : Number(row.max_discount),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRowInput(input: CouponInput) {
  return {
    code: normalizeCouponCode(input.code),
    kind: input.kind,
    value: roundMoney(input.value),
    min_subtotal: roundMoney(input.minSubtotal),
    starts_at: input.startsAt,
    ends_at: input.endsAt,
    is_active: input.isActive,
    max_uses: input.maxUses,
    note: input.note.trim().slice(0, couponNoteLimit),
    first_order_only: input.firstOrderOnly,
    max_discount:
      input.kind === "percent" && input.maxDiscount !== null
        ? roundMoney(input.maxDiscount)
        : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/* The database's answer, filled out defensively: an unexpected shape reads
   as "not found" rather than as a discount. */
export function toCouponCheck(payload: unknown, code: string): CouponCheck {
  const source = isRecord(payload) ? payload : {};
  const statuses: CouponStatus[] = [
    "ok", "not_found", "inactive", "not_started", "expired", "exhausted",
    "not_first_order", "min_subtotal",
  ];
  const status = statuses.includes(source.status as CouponStatus)
    ? (source.status as CouponStatus)
    : "not_found";
  const kind =
    source.kind === "percent" ? "percent" : source.kind === "flat" ? "flat" : null;
  return {
    status,
    code: typeof source.code === "string" ? source.code : normalizeCouponCode(code),
    kind,
    value: Number(source.value ?? 0) || 0,
    discount: status === "ok" ? Number(source.discount ?? 0) || 0 : 0,
    minSubtotal: Number(source.min_subtotal ?? 0) || 0,
    endsAt: typeof source.ends_at === "string" ? source.ends_at : null,
    maxDiscount:
      source.max_discount === null || source.max_discount === undefined
        ? null
        : Number(source.max_discount) || null,
    firstOrderOnly: source.first_order_only === true,
  };
}

/* Asks the database whether a code works for a basket of this size. Granted
   to anon so a guest can see the discount before signing in to order. */
export async function checkCoupon(
  client: Client,
  code: string,
  subtotal: number | null,
  phone: string | null = null,
): Promise<CouponCheck> {
  const normalized = normalizeCouponCode(code);
  const { data, error } = await client.rpc("check_coupon", {
    code: normalized,
    subtotal,
    phone,
  });
  if (error) throw new Error(`Unable to check the coupon: ${error.message}`);
  return toCouponCheck(data, normalized);
}

/* Staff reads and writes go straight to the table under RLS, the way the
   hero editor reads its slides. */
export async function listCoupons(client: Client): Promise<Coupon[]> {
  const { data, error } = await client
    .from("coupons")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Unable to load the coupons: ${error.message}`);
  return (data ?? []).map(toCoupon);
}

export async function createCoupon(
  client: Client,
  input: CouponInput,
): Promise<Coupon> {
  const { data, error } = await client
    .from("coupons")
    .insert(toRowInput(input))
    .select("*")
    .single();
  if (error) {
    throw new Error(
      error.code === "23505"
        ? "A coupon with that code already exists."
        : `Unable to create the coupon: ${error.message}`,
    );
  }
  return toCoupon(data);
}

export async function updateCoupon(
  client: Client,
  id: string,
  input: CouponInput,
): Promise<Coupon> {
  const { data, error } = await client
    .from("coupons")
    .update(toRowInput(input))
    .eq("id", id)
    .select("*")
    .single();
  if (error) {
    throw new Error(
      error.code === "23505"
        ? "A coupon with that code already exists."
        : `Unable to update the coupon: ${error.message}`,
    );
  }
  return toCoupon(data);
}

export async function deleteCoupon(client: Client, id: string): Promise<void> {
  /* Into the trash for 30 days (lib/supabase/trash.ts). */
  const result = await client.rpc("delete_coupon", { coupon_id: id });
  if (result.error?.code === "PGRST202") {
    /* The database predates the trash: delete outright, as before. */
    const { error } = await client.from("coupons").delete().eq("id", id);
    if (error) throw new Error(`Unable to delete the coupon: ${error.message}`);
    return;
  }
  if (result.error) {
    throw new Error(`Unable to delete the coupon: ${result.error.message}`);
  }
}
