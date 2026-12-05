/* The shop's bKash merchant details, and the two checks a shopper's payment
   claim has to pass before an order is accepted.

   There is no bKash API in this build. A shopper opens their own bKash app,
   scans the merchant QR below, sends the order total, and types the transaction
   ID back. Nothing here proves a payment happened — staff match the ID against
   the merchant statement before dispatch, which is why the storefront never
   calls a bKash order "paid".

   The same two rules live in public.place_order (migration
   20260812000300_bkash_checkout.sql). These copies exist to fail in the form,
   next to the field, rather than after a round trip; the database's are the
   ones that decide. Keep them in step. */

/* Shown to shoppers next to the QR so a phone that cannot scan can still pay
   manually.

   This is a personal bKash number, not a merchant one, until the shop's
   merchant account is ready. The difference is not cosmetic: bKash's "Payment"
   option only works against a merchant account, so a shopper who picks it here
   is turned away by their own app. That is why the account type below is stated
   plainly on the checkout page and the instructions say Send Money.

   When the merchant number arrives, change both constants together and swap
   public/bkash-qr.png for the merchant QR. */
export const BKASH_MERCHANT_NUMBER = "01712345678";

/* The merchant QR a shopper scans. If the file is ever missing the checkout
   hides the picture and shows the number alone — a broken image is worse than
   no image on a payment screen. */
export const BKASH_QR_IMAGE = "/bkash-qr.png";

/* bKash's own mark, so the option is recognised at a glance rather than read. */
export const BKASH_LOGO_IMAGE = "/bkash-logo.png";

export const BKASH_ACCOUNT_TYPE = "Personal";

/* bKash prints ten alphanumeric characters. The range accepted is wider than
   that because the format is theirs to change, and a shopper holding a valid
   receipt should not be turned away by our guess at its length. */
export function validateBkashReference(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Enter the bKash transaction ID from your payment message.";
  }
  if (!/^[A-Za-z0-9]{6,20}$/.test(trimmed)) {
    return "That transaction ID does not look right. Copy it from your bKash payment message.";
  }
  return null;
}

/* Bangladeshi mobile numbers, typed however the shopper types them: with the
   country code, with a leading zero, with spaces or dashes. */
export function validateBkashSender(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "Enter the bKash number you paid from.";
  if (!/^(880)?01[3-9]\d{8}$/.test(digits)) {
    return "Enter the bKash number you paid from, for example 01712345678.";
  }
  return null;
}
