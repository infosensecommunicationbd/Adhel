"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  LockKeyhole,
  MapPin,
  PackageCheck,
  ShieldCheck,
  ShoppingBag,
  Ticket,
  Truck,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  CommerceProvider,
  useCommerce,
} from "../commerce-context";
import { QuantityUnitControl } from "../quantity-unit-control";
import { quantityUnitLabel } from "../../lib/quantity-units";
import { formatBdt } from "../../lib/commerce-totals";
import {
  couponStatusMessage,
  formatCouponBenefit,
} from "../../lib/supabase/coupons";
import { normalizeBdMobile, validateBdMobile } from "../../lib/phone";
import {
  BKASH_ACCOUNT_TYPE,
  BKASH_LOGO_IMAGE,
  BKASH_MERCHANT_NUMBER,
  BKASH_QR_IMAGE,
} from "../../lib/bkash";
import type { StorefrontPaymentMethod } from "../../lib/supabase/commerce";
import { createClient } from "../../lib/supabase/client";
import {
  loadMyAddresses,
  loadMyProfile,
  type CustomerAddress,
} from "../../lib/supabase/customer-account";

type SavedDetails = {
  name: string;
  phone: string;
  email: string;
  address: CustomerAddress | null;
};

export default function CheckoutClient() {
  return (
    <CommerceProvider>
      <CheckoutContent />
    </CommerceProvider>
  );
}

function CheckoutContent() {
  const router = useRouter();
  const {
    cart,
    cartCount,
    subtotal,
    discount,
    deliveryFee,
    deliverySettings,
    total,
    coupon,
    applyCoupon,
    removeCoupon,
    mode,
    error: commerceError,
    retryConnection,
    setCartQuantity,
    submitOrder,
  } = useCommerce();
  const [couponInput, setCouponInput] = useState("");
  const [couponMessage, setCouponMessage] = useState<string | null>(null);
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedDetails | null>(null);
  const [paymentMethod, setPaymentMethod] =
    useState<StorefrontPaymentMethod>("cash_on_delivery");
  /* A merchant QR that has not been saved to public/ yet must not leave a
     broken picture on the payment step. The number below it is enough to pay
     with, so the block simply loses its image. */
  const [qrAvailable, setQrAvailable] = useState(true);
  /* Whether the shopper has an account to sign into. A guest — no session, or
     the anonymous one a previous guest order left behind — is offered the
     login link; null until the browser has answered so nothing flashes. */
  const [hasAccount, setHasAccount] = useState<boolean | null>(null);

  /* A signed-in shopper should not retype what the account page already
     holds. Prefill is a convenience only: any failure leaves an empty form
     rather than blocking checkout, and a guest sees no change at all. */
  useEffect(() => {
    if (mode !== "live") return;
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const client = createClient();
          const { data } = await client.auth.getUser();
          const user = data.user;
          if (!user || user.is_anonymous) {
            if (active) setHasAccount(false);
            return;
          }
          if (active) setHasAccount(true);
          const profile = await loadMyProfile(client, user.id);
          if (!profile) return;
          const addresses = await loadMyAddresses(client, profile.id);
          if (!active) return;
          setSaved({
            name: profile.fullName,
            phone: profile.phone,
            email: user.email ?? profile.email ?? "",
            address: addresses.find((entry) => entry.is_default) ?? null,
          });
        } catch {
          /* Leaves the form blank, which is the pre-existing behaviour. */
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mode]);

  const savedAddress = saved?.address ?? null;
  /* Frozen on the first keystroke, so a prefill that arrives late can no
     longer remount the form out from under whatever has been entered. What is
     frozen is the key the form already has, never a fresh one: changing the
     key remounts the form, which wiped the keystroke that caused it and threw
     focus out of the field. */
  const [frozenKey, setFrozenKey] = useState<string | null>(null);
  const prefillKey = savedAddress?.id ?? "blank";
  const formKey = frozenKey ?? prefillKey;

  /* The database answers; this only words it. A code the basket is still
     too small for is kept, so the discount appears once more is added. */
  const handleApplyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return;
    setApplyingCoupon(true);
    setCouponMessage(null);
    try {
      /* A first-order coupon is judged on the shopper's phone number as well
         as their account, so hand over whatever has been typed so far;
         place_order checks again with the final number. */
      const phoneField = document.querySelector<HTMLInputElement>(
        'input[name="phone"]',
      );
      const check = await applyCoupon(code, phoneField?.value ?? undefined);
      setCouponMessage(
        couponStatusMessage(check.status, formatBdt(check.minSubtotal)),
      );
      if (check.status === "ok" || check.status === "min_subtotal") {
        setCouponInput("");
      }
    } catch (couponError) {
      setCouponMessage(
        couponError instanceof Error
          ? couponError.message
          : "The coupon could not be checked.",
      );
    } finally {
      setApplyingCoupon(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    try {
      const city = String(form.get("city") ?? "").trim();
      if (city.toLowerCase() !== "dhaka") {
        throw new Error("Adhel Mart currently delivers only within Dhaka.");
      }

      /* The shop rings this number to confirm every delivery, so it has to
         be a real mobile number. place_order applies the same rule; this one
         just fails next to the field instead of after the round trip. */
      const phoneTyped = String(form.get("phone") ?? "");
      const phoneError = validateBdMobile(phoneTyped);
      if (phoneError) throw new Error(phoneError);

      const result = await submitOrder({
        customerName: String(form.get("customerName") ?? "").trim(),
        email: String(form.get("email") ?? "").trim(),
        phone: normalizeBdMobile(phoneTyped) ?? phoneTyped.trim(),
        addressLine1: String(form.get("addressLine1") ?? "").trim(),
        area: String(form.get("area") ?? "").trim(),
        city: "Dhaka",
        postalCode: String(form.get("postalCode") ?? "").trim(),
        paymentMethod,
        paymentReference: String(form.get("bkashReference") ?? "").trim(),
        paymentSender: String(form.get("bkashSender") ?? "").trim(),
        notes: String(form.get("notes") ?? "").trim(),
        /* A coupon kept on a basket still under its minimum shows no
           discount, so it must not be sent either — the database would
           refuse the whole order for it. */
        couponCode: discount > 0 ? coupon?.code : undefined,
      });

      const query = new URLSearchParams({
        id: result.order_id,
      });
      router.push(`/order-confirmation?${query.toString()}`);
    } catch (checkoutError) {
      setError(
        checkoutError instanceof Error
          ? checkoutError.message
          : "Checkout could not be completed.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === "checking") {
    return (
      <main id="main-content" tabIndex={-1} className="checkout-loading">
        <img src="/adhel-mark.png" width={72} height={72} alt="" />
        <p>Preparing your secure checkout…</p>
      </main>
    );
  }

  if (mode === "unavailable") {
    return (
      <main id="main-content" tabIndex={-1} className="checkout-empty" role="alert">
        <Link href="/" className="checkout-brand"><img src="/adhel-logo.png" width={180} height={33} alt="Adhel Mart" /></Link>
        <span><ShoppingBag size={28} /></span>
        <h1>Checkout is temporarily unavailable</h1>
        <p>{commerceError ?? "The live basket could not be loaded."}</p>
        <button className="button button-primary" type="button" onClick={() => void retryConnection()}>
          Try again
        </button>
      </main>
    );
  }

  if (!cart.length) {
    return (
      <main id="main-content" tabIndex={-1} className="checkout-empty">
        <Link href="/" className="checkout-brand"><img src="/adhel-logo.png" width={180} height={33} alt="Adhel Mart" /></Link>
        <span><ShoppingBag size={28} /></span>
        <h1>Your basket is empty</h1>
        <p>Add a few everyday essentials before continuing to checkout.</p>
        <Link href="/" className="button button-primary">Return to the shop</Link>
      </main>
    );
  }

  return (
    <div className="checkout-shell">
      <header className="checkout-header">
        <Link href="/" aria-label="Adhel Mart home"><img src="/adhel-logo.png" width={185} height={34} alt="Adhel Mart" /></Link>
        <span><LockKeyhole size={15} /> Secure checkout</span>
      </header>

      <main id="main-content" tabIndex={-1} className="checkout-layout">
        <section className="checkout-form-column">
          <Link href="/" className="checkout-back"><ArrowLeft size={15} /> Back to shopping</Link>
          <div className="checkout-heading">
            <h1>Delivery details</h1>
          </div>

          {/* Guest checkout is the default, as on most shops: nothing here
              demands an account. The basket travels with the shopper if they
              do sign in — it merges into the account's basket — so the link
              is an offer, not a wall. */}
          {hasAccount === false ? (
            <div className="checkout-guest-note">
              <UserRound size={16} />
              <span>
                <strong>Checking out as a guest</strong>
                Have an account?{" "}
                <Link href="/login?next=%2Fcheckout">Log in</Link> to use your
                saved address. Your basket comes with you.
              </span>
            </div>
          ) : null}

          {savedAddress ? (
            <div className="checkout-prefill">
              <MapPin size={16} />
              <span>
                <strong>Filled from your saved {savedAddress.label.toLowerCase()} address</strong>
                Edit anything below, or manage saved addresses in{" "}
                <Link href="/account?tab=address">your account</Link>.
              </span>
            </div>
          ) : null}

          {/* Remounting on arrival is what seeds these uncontrolled inputs: the
              saved address lands after the first paint. The prefill runs three
              sequential round trips, though, so on a slow connection it can
              land seconds in — and remounting then wipes whatever has been
              typed. Once the shopper has touched the form it keeps a stable
              key and seeds nothing. */}
          <form
            id="checkout-form"
            className="checkout-form"
            key={formKey}
            onInput={() => {
              if (frozenKey === null) setFrozenKey(prefillKey);
            }}
            onSubmit={handleSubmit}
          >
            <fieldset>
              <legend><span>1</span> Contact information</legend>
              <div className="checkout-field-grid">
                <label className="checkout-span-2"><span className="checkout-label">Full name<span className="checkout-required" aria-hidden="true">*</span></span><input name="customerName" autoComplete="name" placeholder="Recipient name" defaultValue={savedAddress?.recipient_name ?? saved?.name ?? ""} required /></label>
                <label><span className="checkout-label">Phone<span className="checkout-required" aria-hidden="true">*</span></span><input name="phone" type="tel" autoComplete="tel" placeholder="01712345678" defaultValue={savedAddress?.phone ?? saved?.phone ?? ""} required /></label>
                <label>Email<input name="email" type="email" autoComplete="email" placeholder="you@example.com" defaultValue={saved?.email ?? ""} /></label>
              </div>
            </fieldset>

            <fieldset>
              <legend><span>2</span> Delivery address</legend>
              <div className="checkout-field-grid">
                <label className="checkout-span-2"><span className="checkout-label">Street address<span className="checkout-required" aria-hidden="true">*</span></span><input name="addressLine1" autoComplete="address-line1" placeholder="House, road, or building" defaultValue={savedAddress?.address_line_1 ?? ""} required /></label>
                <label>Area<input name="area" placeholder="e.g. Dhanmondi" defaultValue={savedAddress?.area ?? ""} /></label>
                <label><span className="checkout-label">City (Dhaka Only)<span className="checkout-required" aria-hidden="true">*</span></span><input name="city" autoComplete="address-level2" value="Dhaka" readOnly required /></label>
                <label>Postal code<input name="postalCode" autoComplete="postal-code" placeholder="1209" defaultValue={savedAddress?.postal_code ?? ""} /></label>
                <label className="checkout-span-2">Order note<textarea name="notes" rows={3} placeholder="Anything we should know about this order?" /></label>
              </div>
            </fieldset>

            <fieldset>
              <legend><span>3</span> Payment method</legend>
              <div className="payment-options">
                <label className={paymentMethod === "cash_on_delivery" ? "payment-selected" : undefined}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="cash_on_delivery"
                    checked={paymentMethod === "cash_on_delivery"}
                    onChange={() => setPaymentMethod("cash_on_delivery")}
                  />
                  <span className="payment-icon"><Truck size={20} /></span>
                  <span><strong>Cash on delivery</strong><small>Pay when your order arrives</small></span>
                  <Check size={17} />
                </label>
                <label className={paymentMethod === "bkash" ? "payment-selected" : undefined}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="bkash"
                    checked={paymentMethod === "bkash"}
                    onChange={() => setPaymentMethod("bkash")}
                  />
                  <span className="payment-icon payment-icon-bkash">
                    <img src={BKASH_LOGO_IMAGE} alt="" width={34} height={34} />
                  </span>
                  <span><strong>bKash</strong><small>Send to our merchant number, then confirm</small></span>
                  <Check size={17} />
                </label>
              </div>

              {/* Rendered only when chosen, because the transaction fields are
                  required and a hidden required input cannot be filled in.
                  Everything a shopper needs to pay is here — the QR to scan,
                  the number to type if scanning fails, and the exact amount. */}
              {paymentMethod === "bkash" ? (
                <div className="bkash-panel">
                  {/* "Send Money", not "Payment": the number below is a
                      personal bKash account, and bKash's Payment option only
                      works against a merchant one. A shopper who picks the
                      wrong option is refused by their own app, so the right one
                      is named in the step rather than left to be guessed. */}
                  <ol className="bkash-steps">
                    <li>Open bKash and scan the QR, or choose <strong>Send Money</strong> to the number below.</li>
                    <li>Send exactly <strong>{formatBdt(total)}</strong>.</li>
                    <li>Copy the transaction ID from the bKash message and enter it here.</li>
                  </ol>

                  <div className="bkash-pay-to">
                    {qrAvailable ? (
                      <img
                        className="bkash-qr"
                        src={BKASH_QR_IMAGE}
                        alt="Adhel Mart bKash merchant QR code"
                        width={148}
                        height={148}
                        onError={() => setQrAvailable(false)}
                      />
                    ) : null}
                    <div className="bkash-account">
                      <small>bKash {BKASH_ACCOUNT_TYPE} number</small>
                      <strong>{BKASH_MERCHANT_NUMBER}</strong>
                      <small>Amount to send: {formatBdt(total)}</small>
                      <small className="bkash-account-type">
                        This is a {BKASH_ACCOUNT_TYPE.toLowerCase()} bKash
                        account — use <strong>Send Money</strong>, not Payment.
                      </small>
                    </div>
                  </div>

                  <div className="checkout-field-grid">
                    <label>
                      <span className="checkout-label">Transaction ID<span className="checkout-required" aria-hidden="true">*</span></span>
                      <input
                        name="bkashReference"
                        placeholder="e.g. 8N7A6B5C4D"
                        autoComplete="off"
                        inputMode="text"
                        spellCheck={false}
                        required
                      />
                    </label>
                    <label>
                      <span className="checkout-label">Your bKash number<span className="checkout-required" aria-hidden="true">*</span></span>
                      <input
                        name="bkashSender"
                        type="tel"
                        placeholder="01712345678"
                        autoComplete="tel"
                        required
                      />
                    </label>
                  </div>

                  <p className="bkash-note">
                    Your order is placed straight away and will show as
                    <strong> Checking your bKash payment</strong> until we have
                    matched your transaction ID against our bKash statement.
                    Stock is reserved for you in the meantime.
                  </p>
                </div>
              ) : null}
            </fieldset>

            {error ? <div className="checkout-error" role="alert">{error}</div> : null}
          </form>
        </section>

        <aside className="checkout-summary">
          <div className="checkout-summary-heading">
            <span><ShoppingBag size={18} /></span>
            <div><strong>Order summary</strong><small>{cartCount} {cartCount === 1 ? "item" : "items"}</small></div>
          </div>
          <div className="checkout-lines">
            {cart.map((line) => (
              <article key={line.sku}>
                {line.image ? (
                  <img className="checkout-line-photo" src={line.image} alt="" loading="lazy" />
                ) : (
                  <span className="checkout-line-glyph">{line.glyph}</span>
                )}
                <div><strong>{line.name}</strong><small>{line.unit} · {formatBdt(line.price)} / {quantityUnitLabel(line.baseUnit)}</small></div>
                <QuantityUnitControl
                  className="checkout-quantity"
                  value={line.quantity}
                  stock={line.stock}
                  baseUnit={line.baseUnit}
                  label={line.name}
                  onChange={(quantity) => setCartQuantity(line, quantity)}
                />
                <span className="checkout-line-total">{formatBdt(line.price * line.quantity)}</span>
              </article>
            ))}
          </div>
          <div className="checkout-coupon">
            <span className="checkout-coupon-label">
              <Ticket size={15} aria-hidden="true" />
              {coupon ? "Your coupon" : "Have a coupon?"}
            </span>
            {coupon ? (
              <div className="checkout-coupon-applied">
                <Check size={16} aria-hidden="true" />
                <span>
                  Coupon <strong>{coupon.code}</strong> applied
                  {` · ${formatCouponBenefit(coupon)}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    removeCoupon();
                    setCouponMessage(null);
                  }}
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="checkout-coupon-form">
                <label className="sr-only" htmlFor="checkout-coupon-code">Coupon code</label>
                <input
                  id="checkout-coupon-code"
                  value={couponInput}
                  placeholder="Enter code"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={32}
                  onChange={(event) => setCouponInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleApplyCoupon();
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={!couponInput.trim() || applyingCoupon || mode !== "live"}
                  onClick={() => void handleApplyCoupon()}
                >
                  {applyingCoupon ? "Checking…" : "Apply"}
                </button>
              </div>
            )}
            {coupon && discount === 0 && subtotal < coupon.minSubtotal ? (
              <small className="checkout-coupon-note is-error">
                {couponStatusMessage("min_subtotal", formatBdt(coupon.minSubtotal))}
              </small>
            ) : couponMessage ? (
              <small className={`checkout-coupon-note${coupon ? "" : " is-error"}`}>
                {couponMessage}
              </small>
            ) : null}
          </div>
          <dl className="checkout-totals">
            <div><dt>Subtotal</dt><dd>{formatBdt(subtotal)}</dd></div>
            {discount > 0 ? (
              <div className="checkout-discount"><dt>Coupon {coupon?.code}</dt><dd>−{formatBdt(discount)}</dd></div>
            ) : null}
            <div><dt>Delivery</dt><dd>{deliveryFee > 0 ? formatBdt(deliveryFee) : deliverySettings.freeDeliveryEnabled ? "Free" : formatBdt(deliverySettings.deliveryFee)}</dd></div>
            <div><dt>Total</dt><dd>{formatBdt(total)}</dd></div>
          </dl>
          <button className="place-order-button" form="checkout-form" type="submit" disabled={submitting}>
            {submitting ? "Placing order…" : `Place order · ${formatBdt(total)}`}
          </button>
          <div className="checkout-assurance">
            <span><PackageCheck size={16} /> Inventory checked before confirmation</span>
            <span><MapPin size={16} /> Dhaka delivery addresses only</span>
            <span><ShieldCheck size={16} /> Duplicate checkout protection</span>
          </div>
        </aside>
      </main>
    </div>
  );
}
