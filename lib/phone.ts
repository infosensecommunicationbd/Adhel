/* Bangladeshi mobile numbers, typed however a shopper or staff member types
   them: with the country code, with a leading zero, with spaces, dashes or a
   plus sign. Every order needs one the shop can actually ring to confirm the
   delivery, so the storefront checkout and the database both refuse anything
   that is not an eleven-digit 01x mobile number, and store it in that one
   shape so the same customer is matched by phone every time.

   No imports: the checkout, the portal and the MCP connector all read this,
   and the unit tests load it directly. */

export const BD_MOBILE_EXAMPLE = "01712345678";

/* The number as the shop stores it, "01XXXXXXXXX", or null when the text is
   not a Bangladeshi mobile number at all. A 880 country code is folded back
   into the leading zero. */
export function normalizeBdMobile(value: string): string | null {
  const digits = value.replace(/[^0-9]/g, "");
  const local =
    digits.length === 13 && digits.startsWith("880")
      ? "0" + digits.slice(3)
      : digits;
  return /^01[3-9][0-9]{8}$/.test(local) ? local : null;
}

/* The message to show next to the field, or null when the number is usable. */
export function validateBdMobile(value: string): string | null {
  if (!value.trim()) {
    return "Enter a mobile number so we can confirm your order.";
  }
  if (!normalizeBdMobile(value)) {
    return `Enter a Bangladeshi mobile number, for example ${BD_MOBILE_EXAMPLE}.`;
  }
  return null;
}

/* "01712 345678": the grouping printed on receipts and shop signs. Text that
   is not a mobile number is returned as typed, so an old record still shows. */
export function formatBdMobile(value: string): string {
  const local = normalizeBdMobile(value);
  return local ? `${local.slice(0, 5)} ${local.slice(5)}` : value.trim();
}

/* A tap-to-call link, or null when there is nothing a phone could dial. */
export function bdMobileTelLink(value: string): string | null {
  const local = normalizeBdMobile(value);
  return local ? `tel:+880${local.slice(1)}` : null;
}

/* The WhatsApp chat link for the same number. */
export function bdMobileWhatsAppLink(value: string): string | null {
  const local = normalizeBdMobile(value);
  return local ? `https://wa.me/880${local.slice(1)}` : null;
}
