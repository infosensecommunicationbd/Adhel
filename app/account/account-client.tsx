"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Clock3,
  Eye,
  EyeOff,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPin,
  PackageCheck,
  Pencil,
  Phone,
  Plus,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Star,
  Store,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ComponentType, FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { CommerceProvider, useCommerce } from "../commerce-context";
import { CustomerOrderNotifications } from "../customer-order-notifications";
import { StoreAssistant } from "../store-assistant";
import { productPath } from "../data";
import type {
  CustomerOrder,
  Database,
} from "../../lib/supabase/database.types";
import { createClient } from "../../lib/supabase/client";
import { formatBdt } from "../../lib/commerce-totals";
import {
  customerOrderStatusLabel,
  customerOrderStatusNote,
} from "../../lib/order-status";
import {
  buyAgainEntries,
  dueClearedAt,
  isCounterSale,
  isOpenOrder,
  latestTrackedOrder,
  orderProgressStep,
  orderProgressSteps,
  summarizeDues,
} from "../../lib/customer-portal";
import { loadAllPages } from "../../lib/supabase/pagination";
import { squareImageFile } from "../../lib/profile-image";
import { cancellationReasonFrom } from "../../lib/order-cancellation";
import {
  createMyAddress,
  deleteMyAddress,
  loadMyAddresses,
  loadMyProfile,
  makeAddressDefault,
  removeMyPhoto,
  saveMyPhoto,
  saveMyProfile,
  updateMyAddress,
  type AddressInput,
  type CustomerAddress,
  type CustomerProfile,
} from "../../lib/supabase/customer-account";

type PaymentStatus =
  Database["public"]["Tables"]["payment_intents"]["Row"]["status"];

export type AccountTab = "overview" | "orders" | "dues" | "profile" | "address";

const accountTabs: Array<{
  id: AccountTab;
  label: string;
  icon: ComponentType<{ size?: number }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "orders", label: "Order history", icon: ShoppingBag },
  { id: "dues", label: "My dues", icon: Wallet },
  { id: "profile", label: "My profile", icon: UserRound },
  { id: "address", label: "Address", icon: MapPin },
];

/* Where every order stands on the road to the door. Counter sales and
   cancelled orders never render this — the road does not apply to them. */
function OrderProgress({ order }: { order: CustomerOrder }) {
  const step = orderProgressStep(order.status);
  if (step < 0) return null;
  const delivered = step === orderProgressSteps.length - 1;
  return (
    <ol className="order-progress" aria-label="Order progress">
      {orderProgressSteps.map((label, index) => {
        const state = delivered || index < step
          ? "done"
          : index === step
            ? "current"
            : "ahead";
        return (
          <li
            key={label}
            data-state={state}
            aria-current={!delivered && index === step ? "step" : undefined}
          >
            <span>
              {state === "done" ? <Check size={12} /> : null}
            </span>
            <small>{label}</small>
          </li>
        );
      })}
    </ol>
  );
}

/* One shared chip so the orders list, the overview, and the dues tab can never
   disagree about whether a due is settled. */
function DueChip({ order }: { order: CustomerOrder }) {
  const cleared = order.payment_status === "paid";
  return (
    <span className={cleared ? "due-chip due-chip-clear" : "due-chip"}>
      <Wallet size={12} />
      {cleared ? "Due cleared" : "Payment pending"}
    </span>
  );
}

/* The status pill's colour follows the same decision as its words: a live due
   is the shopper's money story (red), a settled one is good news (green), and
   a cancelled one is just a cancelled order. */
function orderChipClass(order: CustomerOrder): string {
  if (
    order.payment_method === "due" &&
    order.status !== "cancelled" &&
    order.status !== "refunded"
  ) {
    return order.payment_status === "paid"
      ? "customer-order-status status-fulfilled"
      : "customer-order-status status-due";
  }
  return `customer-order-status status-${order.status.replaceAll("_", "-")}`;
}

function firstItemSummary(order: CustomerOrder): string {
  const [first] = order.items;
  if (!first) return "No items";
  const rest = order.items.length - 1;
  return rest > 0 ? `${first.name} +${rest} more` : first.name;
}

/* Three grey bars standing in for the card that is about to arrive — steadier
   than a spinner that jumps the layout when the real content lands. */
function AccountSkeleton() {
  return (
    <div className="account-skeleton" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

const unpaidPaymentStatuses = new Set<PaymentStatus>([
  "created",
  "pending",
  "failed",
  "cancelled",
]);

async function loadPaymentStatuses(
  orders: CustomerOrder[],
): Promise<Record<string, PaymentStatus>> {
  if (!orders.length) return {};

  /* Keep both the URL and every PostgREST response bounded. A customer's
     order history is returned by one RPC row, but the related intent lookup
     still has the normal row cap and an `.in(...)` URL can grow without
     bound. */
  const client = createClient();
  const orderIds = orders.map((order) => order.id);
  const intentBatches = await Promise.all(
    Array.from({ length: Math.ceil(orderIds.length / 100) }, (_, index) =>
      orderIds.slice(index * 100, (index + 1) * 100),
    ).map((batch, index) =>
      loadAllPages(`Payment statuses (batch ${index + 1})`, (from, to) =>
        client
          .from("payment_intents")
          .select("id,order_id,status,updated_at")
          .in("order_id", batch)
          .order("updated_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      ),
    ),
  );

  const statuses: Record<string, PaymentStatus> = {};
  for (const intent of intentBatches.flat()) {
    if (!statuses[intent.order_id]) {
      statuses[intent.order_id] = intent.status;
    }
  }
  return statuses;
}

/* Wording lives in lib/order-status, shared with the confirmation page. */

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-BD", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function readAddressForm(form: FormData): AddressInput {
  return {
    label: String(form.get("label") ?? ""),
    recipientName: String(form.get("recipientName") ?? ""),
    phone: String(form.get("phone") ?? ""),
    addressLine1: String(form.get("addressLine1") ?? ""),
    addressLine2: String(form.get("addressLine2") ?? ""),
    area: String(form.get("area") ?? ""),
    /* Delivery is Dhaka-only, exactly as checkout enforces it. */
    city: "Dhaka",
    postalCode: String(form.get("postalCode") ?? ""),
    deliveryNotes: String(form.get("deliveryNotes") ?? ""),
    isDefault: form.get("isDefault") === "on",
  };
}

function addressSummary(address: CustomerAddress) {
  return [
    address.address_line_1,
    address.address_line_2,
    address.area,
    address.city,
    address.postal_code,
  ]
    .filter(Boolean)
    .join(", ");
}

type AuthMethod = "link" | "password";

/* The full-page welcome for signed-out shoppers: the brand story on one side,
   the sign-in form on the other. State and the submit handler stay with
   AccountContent, so the auth flow itself lives in one place. */
function AuthScreen({
  authMode,
  onAuthModeChange,
  authMethod,
  onAuthMethodChange,
  message,
  working,
  onSubmit,
  onForgotPassword,
}: {
  authMode: "login" | "signup";
  onAuthModeChange: (mode: "login" | "signup") => void;
  authMethod: AuthMethod;
  onAuthMethodChange: (method: AuthMethod) => void;
  message: { tone: "error" | "success"; text: string } | null;
  working: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onForgotPassword: (email: string) => void;
}) {
  const login = authMode === "login";
  const withPassword = authMethod === "password";
  const [showPassword, setShowPassword] = useState(false);
  const submitLabel = working
    ? "Working…"
    : login
      ? withPassword
        ? "Sign in"
        : "Email me a secure link"
      : "Create my account";
  return (
    <div className="auth-shell">
      <section className="auth-visual" aria-hidden="true">
        <div className="auth-visual-inner">
          <span className="auth-visual-mark"><img src="/adhel-mark.png" alt="" width={92} height={92} /></span>
          <h2>Everyday essentials, always ready</h2>
          <p>Food &amp; daily needs, delivered across Dhaka.</p>
          <ul>
            <li><PackageCheck size={17} /> Track every order from confirmation to your door</li>
            <li><Wallet size={17} /> See your dues (baki) and what is settled</li>
            <li><ShieldCheck size={17} /> Sign in with a password or a one-tap email link</li>
          </ul>
        </div>
      </section>
      <section className="auth-panel">
        <Link className="auth-brand" href="/"><img src="/adhel-logo.png" width={185} height={34} alt="Adhel Mart" /></Link>
        {/* A pair of buttons that swap this whole screen, not tabs over a
            panel: announcing them as tabs sends a screen reader looking for a
            tabpanel that does not exist. Same shape as the method toggle. */}
        <div className="auth-tabs" role="group" aria-label="Customer authentication">
          <button
            type="button"
            aria-pressed={login}
            className={login ? "active" : ""}
            onClick={() => onAuthModeChange("login")}
          >
            Log in
          </button>
          <button
            type="button"
            aria-pressed={!login}
            className={login ? "" : "active"}
            onClick={() => onAuthModeChange("signup")}
          >
            Sign up
          </button>
        </div>
        <h1>{login ? "Welcome back" : "Create your account"}</h1>
        <p className="auth-lede">
          {login
            ? "Sign in to see your orders, dues, and saved addresses."
            : "Join Adhel Mart to track orders, settle dues, and shop faster."}
        </p>
        <div className="auth-method" role="group" aria-label="Sign-in method">
          <button
            type="button"
            aria-pressed={!withPassword}
            className={withPassword ? "" : "active"}
            onClick={() => onAuthMethodChange("link")}
          >
            <Mail size={14} /> Email link
          </button>
          <button
            type="button"
            aria-pressed={withPassword}
            className={withPassword ? "active" : ""}
            onClick={() => onAuthMethodChange("password")}
          >
            <KeyRound size={14} /> Password
          </button>
        </div>
        {message ? (
          <div
            className={
              message.tone === "error"
                ? "account-message account-message-error"
                : "account-message"
            }
            role={message.tone === "error" ? "alert" : undefined}
          >
            {message.tone === "error" ? (
              <AlertCircle size={16} />
            ) : (
              <Check size={16} />
            )}
            {message.text}
          </div>
        ) : null}
        <form className="auth-form" onSubmit={onSubmit}>
          <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
          {withPassword ? (
            <label>
              Password
              <span className="auth-password-field">
                <input
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={login ? "current-password" : "new-password"}
                  placeholder={login ? "Your password" : "At least 8 characters"}
                  minLength={login ? undefined : 8}
                  required
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
          ) : null}
          {login && withPassword ? (
            <button
              type="button"
              className="auth-forgot"
              onClick={(event) => {
                const form = event.currentTarget.form;
                const email = form
                  ? String(new FormData(form).get("email") ?? "").trim()
                  : "";
                onForgotPassword(email);
              }}
            >
              Forgot password?
            </button>
          ) : null}
          <button className="button button-primary" type="submit" disabled={working}>
            {withPassword && login ? <KeyRound size={15} /> : <Mail size={15} />} {submitLabel}
          </button>
        </form>
        <p className="auth-how">
          <ShieldCheck size={15} />
          {withPassword
            ? login
              ? "No password yet? Switch to Email link — you can set a password afterwards under My profile."
              : "We will email you a confirmation link to activate your account."
            : "We email you a one-tap secure link — no password to remember."}
        </p>
        <div className="auth-footer"><Link href="/"><ArrowLeft size={15} /> Back to shopping</Link></div>
      </section>
    </div>
  );
}

/* A ?next= is whatever the link author typed, so only a path on this site is
   honoured: "//evil.example" and "/\evil.example" are protocol-relative URLs
   wearing a leading slash, and sending a shopper to one would be an open
   redirect out of a page they trust. A repeated key ("?next=/a&next=/b")
   arrives as an array, so anything that is not a plain string is refused
   rather than asked whether it starts with a slash. */
function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  if (value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

/* The route a ?next= points at, without its query or hash. */
function nextRoute(value: string): string {
  const mark = value.search(/[?#]/);
  return mark === -1 ? value : value.slice(0, mark);
}

/* ?auth_error= is reflected on the one page whose whole job is collecting
   credentials, so a stranger's link must not be able to put its own sentence —
   or its own phone number — inside the red alert. Only wording this app can
   actually produce is shown, and anything else becomes the generic note. */
const authErrorCopy: Record<string, string> = {
  "Unable to complete sign in":
    "Unable to complete sign in. Please ask for a fresh link and try again.",
};

function authErrorText(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return (
    authErrorCopy[value] ??
    "Sign-in could not be completed. Please try again."
  );
}

/* Signing in needs the Supabase auth client and nothing else, so it is asked
   for on its own rather than through the storefront's connection state. It is
   null only when Supabase is unconfigured, which is the one case where there
   is genuinely no door to open. */
function authClient(): ReturnType<typeof createClient> | null {
  try {
    return createClient();
  } catch {
    return null;
  }
}

export default function AccountClient({
  initialAuthMode,
  initialAuthError,
  initialTab,
  signedInRedirect,
}: {
  initialAuthMode: "login" | "signup";
  /* Query values, not settled strings: a repeated key arrives as an array, so
     the screen takes what the URL really holds and decides for itself. */
  initialAuthError: string | string[] | null | undefined;
  initialTab: AccountTab;
  /* /login and /signup are doors rather than rooms, so they say where the
     shopper belongs once they are through — the ?next= they arrived with, or
     the portal. /account is that destination already and passes nothing. */
  signedInRedirect?: string | string[] | null;
}) {
  return (
    <CommerceProvider>
      <AccountContent
        initialAuthMode={initialAuthMode}
        initialAuthError={initialAuthError}
        initialTab={initialTab}
        signedInRedirect={signedInRedirect ?? null}
      />
      {/* Outside the content for the same reason the storefront keeps it
          there: the shop's phone number has to survive the sign-in screen and
          the store-unavailable card, which is exactly when it is wanted. */}
      <StoreAssistant />
    </CommerceProvider>
  );
}

function AccountContent({
  initialAuthMode,
  initialAuthError,
  initialTab,
  signedInRedirect,
}: {
  initialAuthMode: "login" | "signup";
  initialAuthError: string | string[] | null | undefined;
  initialTab: AccountTab;
  signedInRedirect: string | string[] | null;
}) {
  const {
    mode,
    error: commerceError,
    retryConnection,
    getOrders,
    cancelOrder,
    catalog,
    cart,
    setCartQuantity,
  } = useCommerce();
  const [tab, setTab] = useState<AccountTab>(initialTab);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(() => {
    const text = authErrorText(initialAuthError);
    return text ? { tone: "error", text } : null;
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">(initialAuthMode);
  /* Most shoppers here have no password and never want one, so the emailed
     link leads and the password form is one tap away rather than the reverse. */
  const [authMethod, setAuthMethod] = useState<AuthMethod>("link");
  const [authWorking, setAuthWorking] = useState(false);
  const [paymentStatuses, setPaymentStatuses] = useState<Record<string, PaymentStatus>>({});
  const [registeredUser, setRegisteredUser] = useState<User | null>(null);
  /* Staff reach the portal from here rather than retyping the address. The
     shortcut is resolved from the signed-in profile, so a shopper never sees it
     and it never reaches the public HTML. */
  const [staffProfileId, setStaffProfileId] = useState<string | null>(null);
  /* Derived per user id rather than kept as a bare flag, so signing out or
     switching accounts hides the shortcut at once instead of carrying the
     previous profile's answer until the next read lands. */
  const staffAccess =
    registeredUser !== null && staffProfileId === registeredUser.id;
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  /* "new" opens a blank form; an id opens that saved address for editing. */
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressBusy, setAddressBusy] = useState(false);
  /* Which reorder control is mid-flight — an order id or a `sku:` key — so
     only the pressed button shows the working state. */
  const [reorderBusyKey, setReorderBusyKey] = useState<string | null>(null);
  /* The identity block used to sit in a sidebar that repeated what the tabs
     already say. It lives in the top-right corner now, as one menu, exactly
     where the storefront header keeps it. */
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const userTriggerRef = useRef<HTMLButtonElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const userId = registeredUser?.id ?? null;
  const router = useRouter();
  const pathname = usePathname();
  /* Where this page hands the shopper on once they are signed in. Null on
     /account, which is already the far side of the door. A ?next= pointing
     back at this very page is refused too: replacing a route with itself
     changes nothing, so the hand-off would never finish and the shopper would
     sit under the skeleton for good. */
  const requested = safeNextPath(signedInRedirect);
  const returnPath = signedInRedirect
    ? requested && nextRoute(requested) !== pathname
      ? requested
      : "/account"
    : null;

  /* Everything the overview and dues tabs show is derived from the same order
     list the history tab renders, so the three can never disagree. */
  const dues = useMemo(() => summarizeDues(orders), [orders]);
  const latestOrder = useMemo(() => latestTrackedOrder(orders), [orders]);
  const openOrderCount = useMemo(() => orders.filter(isOpenOrder).length, [orders]);
  /* Order items store no picture of their own, so history rows borrow the
     product's current photo where the SKU is still sold. */
  const catalogBySku = useMemo(
    () => new Map(catalog.map((product) => [product.sku, product])),
    [catalog],
  );
  const buyAgain = useMemo(() => {
    if (!catalog.length) return [];
    /* Only offer back what the live catalog can still sell. */
    return buyAgainEntries(orders, 24)
      .map((entry) => {
        const product = catalogBySku.get(entry.sku);
        return product && product.stock > 0 ? { entry, product } : null;
      })
      .filter((match): match is NonNullable<typeof match> => match !== null)
      .slice(0, 8);
  }, [catalog, catalogBySku, orders]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      try {
        const { data } = await createClient()
          .from("profiles")
          .select("role, is_active")
          .eq("id", userId)
          .maybeSingle();
        if (!active) return;
        setStaffProfileId(
          data?.is_active === true &&
            (data.role === "admin" || data.role === "manager")
            ? userId
            : null,
        );
      } catch {
        /* A shopper's profile read can fail offline; the shortcut simply
           stays hidden rather than the page failing to render. */
        if (active) setStaffProfileId(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [userId]);

  /* True when the payment-intent read failed, so "Cancel order" is hidden for
     a reason the shopper can see rather than just being absent. */
  const [paymentStateUnknown, setPaymentStateUnknown] = useState(false);

  const refreshOrders = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getOrders();
      setOrders(result);
      setExpanded((current) => current ?? result[0]?.id ?? null);
      try {
        setPaymentStatuses(await loadPaymentStatuses(result));
        setPaymentStateUnknown(false);
      } catch {
        /* Unknown payment state must fail closed: orders still render, but the
           cancellation action stays hidden until payment state is readable.
           Failing closed silently made a cancellable order simply look
           uncancellable, so the reason is recorded and shown. */
        setPaymentStatuses({});
        setPaymentStateUnknown(true);
      }
    } catch (orderError) {
      setLoadError(
        orderError instanceof Error ? orderError.message : "Orders could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [getOrders]);

  /* Profile and addresses belong to a signed-in shopper only: a guest session
     also has a customers row, but nothing on it is theirs to keep. */
  const refreshAccount = useCallback(async () => {
    if (!userId) {
      setProfile(null);
      setAddresses([]);
      return;
    }
    setAccountLoading(true);
    setAccountError(null);
    try {
      const client = createClient();
      const nextProfile = await loadMyProfile(client, userId);
      setProfile(nextProfile);
      setAddresses(
        nextProfile ? await loadMyAddresses(client, nextProfile.id) : [],
      );
    } catch (error) {
      setAccountError(
        error instanceof Error
          ? error.message
          : "Your details could not be loaded.",
      );
    } finally {
      setAccountLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (mode !== "live") return;
    const timer = window.setTimeout(() => void refreshOrders(), 0);
    return () => window.clearTimeout(timer);
  }, [mode, refreshOrders]);

  useEffect(() => {
    if (mode !== "live") return;
    /* Deferred for the same reason the order load is: the first thing the
       loader does is flip loading state, which must not run inside render. */
    const timer = window.setTimeout(() => void refreshAccount(), 0);
    return () => window.clearTimeout(timer);
  }, [mode, refreshAccount]);

  /* Who is asking is settled on its own, ahead of the storefront: this page is
     the only advertised way in, and waiting for the catalog would leave the
     sign-in form behind a skeleton on a slow connection — and behind an outage
     card for good if any of that bootstrap failed. */
  useEffect(() => {
    let active = true;
    const client = authClient();
    if (!client) {
      /* Nothing to ask, so the form is shown at once. Deferred like the loads
         above, because flipping state inside an effect body cascades a render
         through the whole page. */
      const timer = window.setTimeout(() => setAuthReady(true), 0);
      return () => window.clearTimeout(timer);
    }
    const applyUser = (user: User | null) => {
      if (!active) return;
      setRegisteredUser(user && !user.is_anonymous ? user : null);
      setAuthReady(true);
    };

    void client.auth.getUser()
      .then(({ data }) => applyUser(data.user))
      .catch(() => {
        if (active) setAuthReady(true);
      });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      applyUser(session?.user ?? null);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  /* A shopper who is already signed in has no business on /login, so send them
     where they were headed. It waits for authReady because the session is only
     known in the browser — the server has no idea who is asking. */
  useEffect(() => {
    if (!returnPath || !authReady || !registeredUser) return;
    router.replace(returnPath);
  }, [authReady, registeredUser, returnPath, router]);

  /* A menu left open behind a click reads as a stuck overlay, so it closes on
     any outside pointer and on Escape — the same contract the storefront
     header's account menu keeps. */
  useEffect(() => {
    if (!userMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setUserMenuOpen(false);
      /* Escape is dismissal by keyboard, so focus returns to the control that
         opened the menu rather than to the top of the document. */
      userTriggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [userMenuOpen]);

  /* A success note confirms something that already happened, so it clears
     itself. Errors stay until the shopper acts on them. */
  useEffect(() => {
    if (message?.tone !== "success") return;
    const timer = window.setTimeout(() => setMessage(null), 4500);
    return () => window.clearTimeout(timer);
  }, [message]);

  /* /login and /signup exist so each door is addressable, which only holds if
     switching doors moves the address with it — otherwise a shopper who
     switches, then bookmarks or presses Back, gets the screen they left. The
     URL is rewritten in place rather than navigated so a half-typed email
     survives the switch; the title is the one piece of route metadata that
     then has to be corrected by hand. */
  const handleAuthModeChange = (nextMode: "login" | "signup") => {
    setAuthMode(nextMode);
    const door = nextMode === "signup" ? "/signup" : "/login";
    const here = window.location.pathname;
    if (here === door || (here !== "/login" && here !== "/signup")) return;
    window.history.replaceState(null, "", `${door}${window.location.search}`);
    document.title =
      nextMode === "signup" ? "Sign up | Adhel Mart" : "Log in | Adhel Mart";
  };

  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    if (!email) return;

    /* A catalog that failed to load is no reason to refuse a sign-in; an
       unconfigured Supabase is, and it is the only one. */
    const client = authClient();
    if (!client) {
      setMessage({
        tone: "error",
        text: "Customer sign-in is unavailable until the live store reconnects.",
      });
      return;
    }

    setAuthWorking(true);
    setMessage(null);
    try {
      /* Send the shopper back where they came from — the page that sent them
         here to sign in, or else the tab they were trying to open. */
      const next =
        returnPath ?? (tab === "overview" ? "/account" : `/account?tab=${tab}`);
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

      if (authMethod === "password" && authMode === "login") {
        const result = await client.auth.signInWithPassword({ email, password });
        if (result.error) throw result.error;
        /* The session is live at once; onAuthStateChange flips this page to
           the signed-in portal without a redirect. */
        return;
      }

      const { data } = await client.auth.getUser();
      if (authMethod === "password") {
        /* Password sign-up. A guest keeps their basket: the anonymous session
           is upgraded in place instead of a second account being created. */
        if (data.user?.is_anonymous) {
          const result = await client.auth.updateUser(
            { email, password },
            { emailRedirectTo: redirectTo },
          );
          if (result.error) throw result.error;
          setMessage({
            tone: "success",
            text: "Check your email to confirm your account. Your password is already saved.",
          });
        } else {
          const result = await client.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: redirectTo },
          });
          if (result.error) throw result.error;
          /* With email confirmation off the session starts at once and the
             portal appears; the message only matters when it does not. */
          if (!result.data.session) {
            setMessage({
              tone: "success",
              text: "Check your email to confirm your account.",
            });
          }
        }
        return;
      }

      const result = authMode === "login"
        ? await client.auth.signInWithOtp({
            email,
            options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
          })
        : data.user?.is_anonymous
          ? await client.auth.updateUser(
              { email },
              { emailRedirectTo: redirectTo },
            )
          : await client.auth.signInWithOtp({
              email,
              options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
            });
      if (result.error) throw result.error;
      setMessage({
        tone: "success",
        text:
          authMode === "login"
            ? "Check your email for your secure login link."
            : "Check your email to finish creating your account.",
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Sign-in could not be started.",
      });
    } finally {
      setAuthWorking(false);
    }
  };

  /* The reset link signs the shopper in through the same callback and lands
     on My profile, where the password card saves the replacement. */
  const handleForgotPassword = async (email: string) => {
    if (!email) {
      setMessage({
        tone: "error",
        text: "Type your email address first, then tap Forgot password.",
      });
      return;
    }
    setAuthWorking(true);
    setMessage(null);
    try {
      const client = authClient();
      if (!client) {
        throw new Error(
          "Password reset is unavailable until the live store reconnects.",
        );
      }
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent("/account?tab=profile")}`;
      const result = await client.auth.resetPasswordForEmail(email, {
        redirectTo,
      });
      if (result.error) throw result.error;
      setMessage({
        tone: "success",
        text: "Check your email for a reset link. It signs you in — then set your new password under My profile.",
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The reset email could not be sent.",
      });
    } finally {
      setAuthWorking(false);
    }
  };

  const handleCancel = async (orderId: string) => {
    if (!window.confirm("Cancel this order and release its reserved stock?")) return;
    setCancellingOrderId(orderId);
    try {
      await cancelOrder(orderId, "Cancelled by customer");
      setMessage({
        tone: "success",
        text: "Order cancelled and reserved stock released.",
      });
      await refreshOrders();
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The order could not be cancelled.",
      });
    } finally {
      setCancellingOrderId(null);
    }
  };

  /* Jump from an overview or dues row straight to that order, expanded. */
  const openOrder = (orderId: string) => {
    setTab("orders");
    setExpanded(orderId);
  };

  /* Put past purchases back in the basket. Retired SKUs and sold-out items are
     counted rather than silently dropped, so "added 2 of 4" is always the
     truth about what the basket now holds. */
  const handleReorder = async (
    lines: Array<{ sku: string; quantity: number }>,
    busyKey: string,
  ) => {
    if (reorderBusyKey) return;
    setReorderBusyKey(busyKey);
    setMessage(null);
    try {
      let added = 0;
      let unavailable = 0;
      for (const line of lines) {
        const product = catalog.find((entry) => entry.sku === line.sku);
        if (!product || product.stock <= 0) {
          unavailable += 1;
          continue;
        }
        const existing = cart.find((entry) => entry.sku === line.sku);
        await setCartQuantity(product, (existing?.quantity ?? 0) + line.quantity);
        added += 1;
      }
      if (!added) {
        throw new Error("None of these items are available right now.");
      }
      setMessage({
        tone: "success",
        text: unavailable
          ? `Added ${added} of ${lines.length} items to your basket — the rest are unavailable right now.`
          : `Added ${added === 1 ? "1 item" : `${added} items`} to your basket.`,
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The items could not be added to your basket.",
      });
    } finally {
      setReorderBusyKey(null);
    }
  };

  const handleSignOut = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setMessage(null);
    try {
      const result = await createClient().auth.signOut();
      if (result.error) throw result.error;
      window.location.assign("/");
    } catch (error) {
      /* The refusal is reported in the panel below, which the open menu would
         otherwise sit on top of. */
      setUserMenuOpen(false);
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Sign out could not be completed.",
      });
      setAuthBusy(false);
    }
  };

  const handleProfileSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!profile) return;
    const form = new FormData(event.currentTarget);
    setProfileBusy(true);
    setMessage(null);
    try {
      await saveMyProfile(createClient(), {
        fullName: String(form.get("fullName") ?? ""),
        phone: String(form.get("phone") ?? ""),
      });
      await refreshAccount();
      setMessage({ tone: "success", text: "Profile saved." });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Your profile could not be saved.",
      });
    } finally {
      setProfileBusy(false);
    }
  };

  /* The reset mail and the sign-up copy both promise a password can be set
     here, and a shopper who only ever used email links has no other way to get
     one. It belongs to the sign-in rather than to the customer record, so it
     goes to the auth client directly. */
  const handlePasswordSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = String(values.get("newPassword") ?? "");
    if (password.length < 8) {
      setMessage({
        tone: "error",
        text: "Your password needs at least 8 characters.",
      });
      return;
    }
    if (password !== String(values.get("confirmPassword") ?? "")) {
      setMessage({ tone: "error", text: "Both passwords must match." });
      return;
    }
    const client = authClient();
    if (!client) {
      setMessage({
        tone: "error",
        text: "Password changes are unavailable until the live store reconnects.",
      });
      return;
    }
    setPasswordBusy(true);
    setMessage(null);
    try {
      const result = await client.auth.updateUser({ password });
      if (result.error) throw result.error;
      form.reset();
      setShowNewPassword(false);
      setMessage({
        tone: "success",
        text: "Password saved. You can sign in with it from now on.",
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Your password could not be saved.",
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handlePhotoPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    /* Clear the input so picking the same file again still fires a change. */
    event.target.value = "";
    if (!file || !profile) return;
    setPhotoBusy(true);
    setMessage(null);
    try {
      /* Squared and shrunk before it leaves the browser: the shop only ever
         shows this in a circle, and a camera-sized original both crops badly
         and takes far too long to load. */
      const { path, signedUrl } = await saveMyPhoto(
        createClient(),
        profile,
        await squareImageFile(file),
      );
      setProfile((current) =>
        current ? { ...current, photoPath: path, photoUrl: signedUrl } : current,
      );
      setMessage({ tone: "success", text: "Profile picture updated." });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error ? error.message : "The photo could not be saved.",
      });
    } finally {
      setPhotoBusy(false);
    }
  };

  const handlePhotoRemove = async () => {
    if (!profile?.photoPath) return;
    if (!window.confirm("Remove your profile picture?")) return;
    setPhotoBusy(true);
    setMessage(null);
    try {
      await removeMyPhoto(createClient(), profile);
      setProfile((current) =>
        current ? { ...current, photoPath: null, photoUrl: null } : current,
      );
      setMessage({ tone: "success", text: "Profile picture removed." });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The photo could not be removed.",
      });
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleAddressSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!profile || !editingAddressId) return;
    const input = readAddressForm(new FormData(event.currentTarget));
    setAddressBusy(true);
    setMessage(null);
    try {
      const client = createClient();
      if (editingAddressId === "new") {
        await createMyAddress(client, profile.id, input, addresses.length === 0);
      } else {
        await updateMyAddress(client, profile.id, editingAddressId, input);
      }
      setAddresses(await loadMyAddresses(client, profile.id));
      setEditingAddressId(null);
      setMessage({ tone: "success", text: "Address saved." });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The address could not be saved.",
      });
    } finally {
      setAddressBusy(false);
    }
  };

  const handleAddressDefault = async (addressId: string) => {
    if (!profile) return;
    setAddressBusy(true);
    setMessage(null);
    try {
      const client = createClient();
      await makeAddressDefault(client, profile.id, addressId);
      setAddresses(await loadMyAddresses(client, profile.id));
      setMessage({ tone: "success", text: "Default delivery address updated." });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The default address could not be changed.",
      });
    } finally {
      setAddressBusy(false);
    }
  };

  const handleAddressDelete = async (addressId: string) => {
    if (!profile) return;
    if (!window.confirm("Delete this saved address?")) return;
    setAddressBusy(true);
    setMessage(null);
    try {
      const client = createClient();
      await deleteMyAddress(client, profile.id, addressId);
      setAddresses(await loadMyAddresses(client, profile.id));
      if (editingAddressId === addressId) setEditingAddressId(null);
      setMessage({ tone: "success", text: "Address deleted." });
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "The address could not be deleted.",
      });
    } finally {
      setAddressBusy(false);
    }
  };

  const initials =
    profile?.fullName.trim().slice(0, 2).toUpperCase() ||
    registeredUser?.email?.slice(0, 2).toUpperCase() ||
    "AM";
  const editingAddress =
    editingAddressId && editingAddressId !== "new"
      ? addresses.find((address) => address.id === editingAddressId) ?? null
      : null;
  const tabCounts: Record<AccountTab, number> = {
    overview: 0,
    profile: 0,
    address: addresses.length,
    orders: orders.length,
    dues: dues.outstanding.length,
  };

  /* The name the corner menu greets the shopper by: their own, or the address
     they signed in with. Never a slogan — an invented name is still fake data. */
  const displayName = profile?.fullName.trim() || registeredUser?.email || "";
  const firstName = profile?.fullName.trim().split(/\s+/)[0] ?? "";
  /* The overview's own heading, so the panel needs no second welcome card
     underneath repeating it. */
  const greeting = (() => {
    const hour = new Date().getHours();
    const daypart =
      hour < 5 ? "evening" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
    return `Good ${daypart}${firstName ? `, ${firstName}` : ""}`;
  })();
  /* Counted from the same order list the history tab renders, so the line can
     never claim an order the tabs below do not show. */
  const overviewStatus = openOrderCount
    ? openOrderCount === 1
      ? "1 order is on its way."
      : `${openOrderCount} orders are on their way.`
    : orders.length
      ? "All your orders are settled."
      : "You have not placed an order yet.";

  const goToTab = (next: AccountTab) => {
    setTab(next);
    setUserMenuOpen(false);
  };

  /* Every signed-out state gets its own full page before the shell, so the
     shell below only ever renders for a signed-in customer. The corner menu
     therefore never reaches the server-rendered HTML, and neither does the
     staff shortcut inside it. */
  const accountHeader = (
    <header className="account-header">
      <Link href="/"><img src="/adhel-logo.png" width={185} height={34} alt="Adhel Mart" /></Link>
      <div className="account-header-links">
        {/* The label is dropped on a narrow phone so the logo, this link, and
            the account menu still share one row; the arrow keeps its name. */}
        <Link className="account-header-shop" href="/" aria-label="Continue shopping">
          <ArrowLeft size={15} /> <span>Continue shopping</span>
        </Link>
        {/* The same bell the storefront header shows; opening an update here
            switches to the orders tab in place rather than reloading. */}
        <CustomerOrderNotifications
          userId={registeredUser?.id ?? null}
          onOpenOrders={() => {
            setTab("orders");
            setUserMenuOpen(false);
          }}
        />
        {registeredUser ? (
          <div className="account-user-menu" ref={userMenuRef}>
            <button
              type="button"
              className="account-user-trigger"
              ref={userTriggerRef}
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              title={registeredUser.email ?? undefined}
              onClick={() => setUserMenuOpen((open) => !open)}
            >
              <span className="account-user-avatar">
                {profile?.photoUrl ? (
                  <img src={profile.photoUrl} alt="" width={30} height={30} />
                ) : (
                  initials
                )}
              </span>
              <span className="account-user-name">{displayName}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
            {userMenuOpen ? (
              <div className="account-user-dropdown" role="menu">
                <span className="account-user-email">{registeredUser.email}</span>
                <button type="button" role="menuitem" onClick={() => goToTab("profile")}>
                  <UserRound size={15} aria-hidden="true" /> My profile
                </button>
                <button type="button" role="menuitem" onClick={() => goToTab("address")}>
                  <MapPin size={15} aria-hidden="true" /> Address
                </button>
                {staffAccess ? (
                  <>
                    <span className="account-user-divider" aria-hidden="true" />
                    <Link
                      className="account-user-staff"
                      href="/staff-portal"
                      role="menuitem"
                      onClick={() => setUserMenuOpen(false)}
                    >
                      <ShieldCheck size={15} aria-hidden="true" /> Staff portal
                    </Link>
                  </>
                ) : null}
                <span className="account-user-divider" aria-hidden="true" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={authBusy}
                  onClick={() => void handleSignOut()}
                >
                  <LogOut size={15} aria-hidden="true" />
                  {authBusy ? "Signing out…" : "Sign out"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </header>
  );

  /* The hand-off above is already in flight, so the portal never flashes under
     a "Log in" title on its way out. */
  const leaving = returnPath !== null && registeredUser !== null;

  const accountSkeleton = (
    <div className="account-shell">
      {accountHeader}
      <main id="main-content" tabIndex={-1} className="account-standalone">
        <div className="account-card auth-loading-card"><AccountSkeleton /></div>
      </main>
    </div>
  );

  /* Only the session is worth waiting for here: the form below needs the auth
     client, not the catalog. */
  if (!authReady || leaving) return accountSkeleton;

  /* Ahead of the outage card on purpose. A shopper who is not signed in has
     come for the door, and a storefront read that failed is no reason to lock
     it — the portal behind it is the only part that needs the live store. */
  if (!registeredUser) {
    return (
      <AuthScreen
        authMode={authMode}
        onAuthModeChange={handleAuthModeChange}
        authMethod={authMethod}
        onAuthMethodChange={setAuthMethod}
        message={message}
        working={authWorking}
        onSubmit={handleAuth}
        onForgotPassword={handleForgotPassword}
      />
    );
  }

  if (mode === "unavailable") {
    return (
      <div className="account-shell">
        {accountHeader}
        <main id="main-content" tabIndex={-1} className="account-standalone">
          <div className="orders-empty" role="alert">
            <ShoppingBag size={27} />
            <h2>Your account is unavailable</h2>
            <p>{commerceError ?? "The live store could not be reached."}</p>
            <button
              className="button button-primary"
              type="button"
              onClick={() => void retryConnection()}
            >
              Try again
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (mode === "checking") return accountSkeleton;

  return (
    <div className="account-shell">
      {accountHeader}

      <main id="main-content" tabIndex={-1} className="account-layout">
        <section className="account-orders">
          <div className="account-tabs" role="tablist" aria-label="Account sections">
            {accountTabs.map((entry) => {
              const TabIcon = entry.icon;
              const count = tabCounts[entry.id];
              return (
                <button
                  key={entry.id}
                  id={`account-tab-${entry.id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.id}
                  aria-controls={`account-panel-${entry.id}`}
                  className={tab === entry.id ? "active" : ""}
                  onClick={() => setTab(entry.id)}
                >
                  <TabIcon size={15} />
                  {entry.label}
                  {count ? <span className="tab-count">{count}</span> : null}
                </button>
              );
            })}
          </div>

          {message ? (
            <div
              className={
                message.tone === "error"
                  ? "account-message account-message-error"
                  : "account-message"
              }
              role={message.tone === "error" ? "alert" : undefined}
            >
              {message.tone === "error" ? (
                <AlertCircle size={16} />
              ) : (
                <Check size={16} />
              )}
              {message.text}
            </div>
          ) : null}

          {tab === "overview" ? (
            <div role="tabpanel" id="account-panel-overview" aria-labelledby="account-tab-overview">
              <div className="account-title account-title-row">
                <div>
                  <h1>{greeting}</h1>
                  {!loading && !loadError ? <p>{overviewStatus}</p> : null}
                </div>
                {cart.length ? (
                  <Link className="button button-primary" href="/checkout">
                    <ShoppingCart size={15} /> Checkout ({cart.length})
                  </Link>
                ) : null}
              </div>
              {loading ? (
                <div className="account-card"><AccountSkeleton /></div>
              ) : loadError ? (
                <div className="orders-empty" role="alert"><ShoppingBag size={27} /><h2>Your overview could not be loaded</h2><p>{loadError}</p><button className="button button-primary" type="button" onClick={() => void refreshOrders()}>Try again</button></div>
              ) : (
                <>
                  {dues.outstandingTotal > 0 ? (
                    <button type="button" className="overview-due-alert" onClick={() => setTab("dues")}>
                      <span className="overview-due-icon"><Wallet size={17} /></span>
                      <span className="overview-due-text">
                        <strong>{formatBdt(dues.outstandingTotal)} due to pay</strong>
                        <small>
                          {dues.outstanding.length === 1
                            ? "1 purchase on due (baki)"
                            : `${dues.outstanding.length} purchases on due (baki)`}
                        </small>
                      </span>
                      <ArrowRight size={16} />
                    </button>
                  ) : null}

                  <div className="overview-stats">
                    <button type="button" className="overview-stat" onClick={() => setTab("orders")}>
                      <span className="overview-stat-icon"><Clock3 size={16} /></span>
                      <strong>{openOrderCount}</strong>
                      <small>In progress</small>
                    </button>
                    <button
                      type="button"
                      className={dues.outstandingTotal > 0 ? "overview-stat overview-stat-due" : "overview-stat"}
                      onClick={() => setTab("dues")}
                    >
                      <span className="overview-stat-icon"><Wallet size={16} /></span>
                      <strong>{formatBdt(dues.outstandingTotal)}</strong>
                      <small>Due to pay</small>
                    </button>
                    <button type="button" className="overview-stat" onClick={() => setTab("orders")}>
                      <span className="overview-stat-icon"><ShoppingBag size={16} /></span>
                      <strong>{orders.length}</strong>
                      <small>Total orders</small>
                    </button>
                    <button type="button" className="overview-stat" onClick={() => setTab("orders")}>
                      <span className="overview-stat-icon"><PackageCheck size={16} /></span>
                      <strong>{orders.filter((order) => order.status === "fulfilled").length}</strong>
                      <small>Delivered</small>
                    </button>
                  </div>

                  {latestOrder ? (
                    <div className="account-card overview-latest">
                      <div className="overview-latest-head">
                        <div>
                          <small>{isOpenOrder(latestOrder) ? "Your latest order" : "Your last order"}</small>
                          <strong>{latestOrder.order_number}</strong>
                          <p>{formatDate(latestOrder.created_at)} · {firstItemSummary(latestOrder)} · {formatBdt(Number(latestOrder.total))}</p>
                        </div>
                        <span className={orderChipClass(latestOrder)}>
                          {customerOrderStatusLabel(latestOrder.status, latestOrder.payment_method, latestOrder.payment_status)}
                        </span>
                      </div>
                      {isCounterSale(latestOrder) ? (
                        <p className="order-counter-note"><Store size={15} /> Bought at the shop counter{latestOrder.payment_method === "due" ? " on due (baki)" : ""}.</p>
                      ) : (
                        <OrderProgress order={latestOrder} />
                      )}
                      <div className="overview-latest-actions">
                        <button className="button button-secondary" type="button" onClick={() => openOrder(latestOrder.id)}>
                          View details <ArrowRight size={15} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="orders-empty"><Sparkles size={27} /><h2>No orders yet</h2><p>Every order you place is tracked here.</p><Link href="/" className="button button-primary">Start shopping</Link></div>
                  )}

                  {buyAgain.length ? (
                    <div className="account-card overview-buy-again">
                      <div className="account-card-head">
                        <h2>Buy again</h2>
                      </div>
                      <div className="buy-again-grid">
                        {buyAgain.map(({ product }) => (
                          <article className="buy-again-card" key={product.sku}>
                            <Link className="buy-again-media" href={productPath(product.sku)}>
                              {product.image ? (
                                <img src={product.image} alt="" loading="lazy" />
                              ) : (
                                <span aria-hidden="true">{product.glyph}</span>
                              )}
                            </Link>
                            <div className="buy-again-body">
                              <Link href={productPath(product.sku)}>{product.name}</Link>
                              <small>{product.unit}</small>
                              <div className="buy-again-foot">
                                <strong>{formatBdt(product.price)}</strong>
                                <button
                                  type="button"
                                  aria-label={`Add ${product.name} to basket`}
                                  disabled={reorderBusyKey !== null}
                                  onClick={() => void handleReorder([{ sku: product.sku, quantity: 1 }], `sku:${product.sku}`)}
                                >
                                  {reorderBusyKey === `sku:${product.sku}` ? <Clock3 size={15} /> : <Plus size={15} />}
                                </button>
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {tab === "dues" ? (
            <div role="tabpanel" id="account-panel-dues" aria-labelledby="account-tab-dues">
              <div className="account-title"><h1>My dues</h1></div>
              {loading ? (
                <div className="account-card"><AccountSkeleton /></div>
              ) : loadError ? (
                <div className="orders-empty" role="alert"><Wallet size={27} /><h2>Your dues could not be loaded</h2><p>{loadError}</p><button className="button button-primary" type="button" onClick={() => void refreshOrders()}>Try again</button></div>
              ) : (
                <>
                  <div className={dues.outstandingTotal > 0 ? "dues-hero" : "dues-hero dues-hero-clear"}>
                    <span className="dues-hero-icon">{dues.outstandingTotal > 0 ? <Wallet size={21} /> : <Check size={21} />}</span>
                    <div>
                      <small>Outstanding due</small>
                      <strong>{formatBdt(dues.outstandingTotal)}</strong>
                      <p>
                        {dues.outstanding.length
                          ? `${dues.outstanding.length === 1 ? "1 purchase" : `${dues.outstanding.length} purchases`} to settle at the shop or with the rider.`
                          : "Nothing to pay."}
                      </p>
                    </div>
                    <a className="dues-call" href="tel:+8801712345678"><Phone size={15} /> Call the shop</a>
                  </div>

                  {dues.outstanding.length ? (
                    <section className="dues-section">
                      <h2>Waiting to be settled</h2>
                      <div className="dues-list">
                        {dues.outstanding.map((order) => (
                          <button type="button" className="due-row" key={order.id} onClick={() => openOrder(order.id)}>
                            <span className="due-row-icon"><Store size={16} /></span>
                            <span className="due-row-main">
                              <strong>{order.order_number}</strong>
                              <small>{firstItemSummary(order)} · {formatDate(order.created_at)}</small>
                            </span>
                            <span className="due-row-amount">
                              <strong>{formatBdt(Number(order.total))}</strong>
                              <DueChip order={order} />
                            </span>
                            <ArrowRight size={15} />
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {dues.cleared.length ? (
                    <section className="dues-section">
                      <h2>Settled dues</h2>
                      <div className="dues-list">
                        {dues.cleared.map((order) => (
                          <button type="button" className="due-row due-row-clear" key={order.id} onClick={() => openOrder(order.id)}>
                            <span className="due-row-icon"><Check size={16} /></span>
                            <span className="due-row-main">
                              <strong>{order.order_number}</strong>
                              <small>{firstItemSummary(order)} · Cleared {formatDate(dueClearedAt(order) ?? order.created_at)}</small>
                            </span>
                            <span className="due-row-amount">
                              <strong>{formatBdt(Number(order.total))}</strong>
                              <DueChip order={order} />
                            </span>
                            <ArrowRight size={15} />
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {!dues.outstanding.length && !dues.cleared.length ? (
                    <div className="orders-empty"><Wallet size={27} /><h2>No due purchases</h2><p>Purchases the shop records on due (baki) appear here.</p></div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {tab === "profile" ? (
            <div role="tabpanel" id="account-panel-profile" aria-labelledby="account-tab-profile">
              <div className="account-title"><h1>My profile</h1></div>
              {accountLoading && !profile ? (
                <div className="account-card"><AccountSkeleton /></div>
              ) : accountError ? (
                <div className="orders-empty" role="alert"><UserRound size={27} /><h2>Profile could not be loaded</h2><p>{accountError}</p><button className="button button-primary" type="button" onClick={() => void refreshAccount()}>Try again</button></div>
              ) : profile ? (
                <div className="account-card">
                  <div className="profile-photo-row">
                    <button
                      type="button"
                      className="profile-photo-tile"
                      data-busy={photoBusy}
                      disabled={photoBusy}
                      aria-label={profile.photoUrl ? "Change your profile picture" : "Upload a profile picture"}
                      onClick={() => photoInputRef.current?.click()}
                    >
                      {profile.photoUrl ? (
                        <img src={profile.photoUrl} alt="" />
                      ) : (
                        initials
                      )}
                      <span>{photoBusy ? <Clock3 size={20} /> : <Camera size={20} />}</span>
                    </button>
                    <div>
                      <strong>Profile picture</strong>
                      <small>JPG, PNG, or WebP up to 5 MB.</small>
                      <div className="profile-photo-actions">
                        <input
                          ref={photoInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          hidden
                          onChange={(event) => void handlePhotoPicked(event)}
                        />
                        <button
                          type="button"
                          disabled={photoBusy}
                          onClick={() => photoInputRef.current?.click()}
                        >
                          <Camera size={15} />
                          {photoBusy
                            ? "Working…"
                            : profile.photoUrl
                              ? "Change picture"
                              : "Upload picture"}
                        </button>
                        {profile.photoUrl ? (
                          <button
                            type="button"
                            className="account-danger"
                            disabled={photoBusy}
                            onClick={() => void handlePhotoRemove()}
                          >
                            <Trash2 size={15} /> Remove
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="account-card-head">
                    <h2>Personal details</h2>
                  </div>
                  <form
                    className="account-form"
                    key={`${profile.id}-${profile.fullName}-${profile.phone}`}
                    onSubmit={handleProfileSave}
                  >
                    <div className="account-field-grid">
                      <label>Full name<input name="fullName" autoComplete="name" maxLength={120} defaultValue={profile.fullName} placeholder="Your name" /></label>
                      <label>Phone<input name="phone" type="tel" autoComplete="tel" maxLength={40} defaultValue={profile.phone} placeholder="+880 1…" /></label>
                      <label className="account-span-2">Email <small>Managed by your sign-in</small><input value={registeredUser?.email ?? profile.email ?? ""} readOnly /></label>
                    </div>
                    <div className="account-form-actions">
                      <button className="button button-primary" type="submit" disabled={profileBusy}>
                        {profileBusy ? "Saving…" : "Save profile"}
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className="orders-empty"><UserRound size={27} /><h2>No customer record yet</h2><p>Place an order and your profile appears here.</p></div>
              )}
              {/* Outside the profile card above: a password belongs to the
                  sign-in, so it is offered even before an order has created a
                  customer record to sit beside. */}
              <div className="account-card">
                <div className="account-card-head">
                  <h2>Password</h2>
                  <p>Sign in without waiting for an email link.</p>
                </div>
                <form className="account-form" onSubmit={handlePasswordSave}>
                  <div className="account-field-grid">
                    <label>
                      New password
                      <span className="account-password-field">
                        <input
                          name="newPassword"
                          type={showNewPassword ? "text" : "password"}
                          autoComplete="new-password"
                          placeholder="At least 8 characters"
                          minLength={8}
                          required
                        />
                        <button
                          type="button"
                          aria-label={showNewPassword ? "Hide password" : "Show password"}
                          onClick={() => setShowNewPassword((current) => !current)}
                        >
                          {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </span>
                    </label>
                    <label>
                      Confirm password
                      <input
                        name="confirmPassword"
                        type={showNewPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Type it again"
                        minLength={8}
                        required
                      />
                    </label>
                  </div>
                  <div className="account-form-actions">
                    <button className="button button-primary" type="submit" disabled={passwordBusy}>
                      <KeyRound size={15} /> {passwordBusy ? "Saving…" : "Save password"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          ) : null}

          {tab === "address" ? (
            <div role="tabpanel" id="account-panel-address" aria-labelledby="account-tab-address">
              <div className="account-title account-title-row">
                <h1>Address</h1>
                {profile && !editingAddressId ? (
                  <button className="button button-primary" type="button" onClick={() => setEditingAddressId("new")}>
                    <Plus size={15} /> Add address
                  </button>
                ) : null}
              </div>
              {accountLoading && !profile ? (
                <div className="account-card"><AccountSkeleton /></div>
              ) : accountError ? (
                <div className="orders-empty" role="alert"><MapPin size={27} /><h2>Addresses could not be loaded</h2><p>{accountError}</p><button className="button button-primary" type="button" onClick={() => void refreshAccount()}>Try again</button></div>
              ) : profile ? (
                <>
                  {addresses.length ? (
                    <div className="address-list">
                      {addresses.map((address) => (
                        <article
                          className={address.is_default ? "address-card is-default" : "address-card"}
                          key={address.id}
                        >
                          <div className="address-card-head">
                            <span className="address-label"><MapPin size={15} /> {address.label}</span>
                            {address.is_default ? <span className="address-default">Default</span> : null}
                          </div>
                          <strong>{address.recipient_name}</strong>
                          <small>{address.phone}</small>
                          <p>{addressSummary(address)}</p>
                          {address.delivery_notes ? <small>Notes: {address.delivery_notes}</small> : null}
                          <div className="address-actions">
                            <button type="button" disabled={addressBusy} onClick={() => setEditingAddressId(address.id)}>
                              <Pencil size={14} /> Edit
                            </button>
                            {!address.is_default ? (
                              <button type="button" disabled={addressBusy} onClick={() => void handleAddressDefault(address.id)}>
                                <Star size={14} /> Make default
                              </button>
                            ) : null}
                            <button type="button" className="account-danger" disabled={addressBusy} onClick={() => void handleAddressDelete(address.id)}>
                              <Trash2 size={14} /> Delete
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : editingAddressId ? null : (
                    <div className="orders-empty"><MapPin size={27} /><h2>No saved address</h2><p>Add where your groceries should be delivered.</p></div>
                  )}

                  {editingAddressId ? (
                    <form className="account-card account-form" key={editingAddressId} onSubmit={handleAddressSave}>
                      <div className="account-card-head">
                        <h2>{editingAddressId === "new" ? "Add an address" : "Edit address"}</h2>
                      </div>
                      <div className="account-field-grid">
                        <label className="account-span-2"><span>Full name<span className="account-required" aria-hidden="true">*</span></span><input name="recipientName" autoComplete="name" placeholder="Recipient name" defaultValue={editingAddress?.recipient_name ?? profile.fullName} required /></label>
                        <label><span>Phone<span className="account-required" aria-hidden="true">*</span></span><input name="phone" type="tel" autoComplete="tel" placeholder="+880 1…" defaultValue={editingAddress?.phone ?? profile.phone} required /></label>
                        <label>Label <small>Names this address</small><input name="label" maxLength={40} placeholder="Home" defaultValue={editingAddress?.label ?? "Home"} /></label>
                        <label className="account-span-2"><span>Street address<span className="account-required" aria-hidden="true">*</span></span><input name="addressLine1" autoComplete="address-line1" placeholder="House, road, or building" defaultValue={editingAddress?.address_line_1 ?? ""} required /></label>
                        <label>Area<input name="area" placeholder="e.g. Dhanmondi" defaultValue={editingAddress?.area ?? ""} /></label>
                        <label><span>City (Dhaka Only)<span className="account-required" aria-hidden="true">*</span></span><input name="city" autoComplete="address-level2" value="Dhaka" readOnly required /></label>
                        <label>Postal code<input name="postalCode" autoComplete="postal-code" placeholder="1209" defaultValue={editingAddress?.postal_code ?? ""} /></label>
                      </div>
                      {/* Checkout collects neither of these, so the form no
                          longer asks for them — but an address saved back when
                          it did must not have them wiped by an edit. */}
                      <input type="hidden" name="addressLine2" defaultValue={editingAddress?.address_line_2 ?? ""} />
                      <input type="hidden" name="deliveryNotes" defaultValue={editingAddress?.delivery_notes ?? ""} />
                      <label className="account-checkbox">
                        <input
                          name="isDefault"
                          type="checkbox"
                          defaultChecked={editingAddress?.is_default ?? addresses.length === 0}
                        />
                        Use this as my default delivery address
                      </label>
                      <div className="account-form-actions">
                        <button className="button button-primary" type="submit" disabled={addressBusy}>
                          {addressBusy ? "Saving…" : "Save address"}
                        </button>
                        <button className="button button-secondary" type="button" disabled={addressBusy} onClick={() => setEditingAddressId(null)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : null}
                </>
              ) : (
                <div className="orders-empty"><MapPin size={27} /><h2>No customer record yet</h2><p>Place an order and your saved addresses appear here.</p></div>
              )}
            </div>
          ) : null}

          {tab === "orders" ? (
            <div role="tabpanel" id="account-panel-orders" aria-labelledby="account-tab-orders">
              <div className="account-title"><h1>Order history</h1></div>
              {loading ? (
                <div className="orders-empty"><Clock3 size={24} /><p>Loading your orders…</p></div>
              ) : loadError ? (
                <div className="orders-empty" role="alert"><ShoppingBag size={27} /><h2>Orders could not be loaded</h2><p>{loadError}</p><button className="button button-primary" type="button" onClick={() => void refreshOrders()}>Try again</button></div>
              ) : orders.length ? (
                <div className="orders-list">
                  {orders.map((order) => {
                    const address = order.shipping_address as {
                      address_line_1?: string;
                      address_line_2?: string;
                      area?: string;
                      city?: string;
                      postal_code?: string;
                    } | null;
                    const deliveryAddress = [
                      address?.address_line_1,
                      address?.address_line_2,
                      address?.area,
                      address?.city,
                      address?.postal_code,
                    ]
                      .filter(Boolean)
                      .join(", ");
                    const paymentStatus = paymentStatuses[order.id];
                    /* A counter sale — and above all a due sale — already put
                       the goods in the customer's hands; "cancelling" it would
                       quietly erase money the shop is owed. Only orders still
                       travelling toward the customer can be called back. */
                    const canCancel =
                      ["pending_payment", "processing"].includes(order.status) &&
                      !isCounterSale(order) &&
                      order.payment_method !== "due" &&
                      Boolean(paymentStatus && unpaidPaymentStatuses.has(paymentStatus));
                    return (
                      <article className="customer-order-card" key={order.id}>
                        <button className="order-summary-button" type="button" onClick={() => setExpanded(expanded === order.id ? null : order.id)}>
                          <span className="order-icon">{isCounterSale(order) ? <Store size={19} /> : <ShoppingBag size={19} />}</span>
                          <span><small>{isCounterSale(order) ? "Shop purchase" : "Order"}</small><strong>{order.order_number}</strong></span>
                          <span><small>Placed</small><strong>{formatDate(order.created_at)}</strong></span>
                          <span><small>Total</small><strong>{formatBdt(Number(order.total))}</strong></span>
                          <span className={orderChipClass(order)}>{customerOrderStatusLabel(order.status, order.payment_method, order.payment_status)}</span>
                          <ChevronDown size={17} className={expanded === order.id ? "expanded" : ""} />
                        </button>
                        {expanded === order.id ? (
                          <div className="order-details">
                            {isCounterSale(order) ? (
                              <p className="order-counter-note order-details-span"><Store size={15} /> Bought at the shop counter{order.payment_method === "due" ? " on due (baki)" : ""} — no delivery to track.</p>
                            ) : orderProgressStep(order.status) >= 0 ? (
                              <div className="order-details-span"><OrderProgress order={order} /></div>
                            ) : null}
                            <div className="order-item-list">
                              <h3>Items</h3>
                              {order.items.map((item) => {
                                const productImage = catalogBySku.get(item.sku)?.image;
                                return (
                                  <div key={item.id}>
                                    {productImage ? (
                                      <img className="order-item-photo" src={productImage} alt="" loading="lazy" />
                                    ) : (
                                      <span className="order-item-glyph">{item.name.slice(0, 1)}</span>
                                    )}
                                    <span><strong>{item.name}</strong><small>{item.variant} · {item.sku}</small></span>
                                    <b>{item.quantity} × {formatBdt(Number(item.unit_price))}</b>
                                  </div>
                                );
                              })}
                              {isCounterSale(order) ? null : (
                                <div className="order-address">
                                  <MapPin size={16} />
                                  <span>
                                    <strong>Delivery address</strong>
                                    <small>{deliveryAddress || "Not recorded"}</small>
                                  </span>
                                </div>
                              )}
                              <button
                                type="button"
                                className="order-reorder-button"
                                disabled={reorderBusyKey !== null}
                                onClick={() => void handleReorder(order.items.map((item) => ({ sku: item.sku, quantity: Number(item.quantity) })), order.id)}
                              >
                                <RotateCcw size={14} />
                                {reorderBusyKey === order.id ? "Adding to basket…" : "Buy these again"}
                              </button>
                            </div>
                            <div className="order-timeline">
                              <h3>Tracking</h3>
                              {order.status === "cancelled" && cancellationReasonFrom(order.events) ? (
                                <p className="order-cancel-reason">
                                  <AlertCircle size={16} />
                                  <span>
                                    <strong>Why this order was cancelled</strong>
                                    <small>{cancellationReasonFrom(order.events)}</small>
                                  </span>
                                </p>
                              ) : null}
                              {/* What is happening to money the shopper has
                                  already sent, and the reference they gave us,
                                  so a mistyped ID can be spotted by the person
                                  best placed to notice. */}
                              {customerOrderStatusNote(order.status, order.payment_method, order.payment_status) ? (
                                <p className="order-payment-note">
                                  {customerOrderStatusNote(order.status, order.payment_method, order.payment_status)}
                                  {order.payment_reference ? (
                                    <> Transaction ID: <b>{order.payment_reference}</b>.</>
                                  ) : null}
                                </p>
                              ) : null}
                              {order.events.map((event, index) => (
                                <div key={`${event.created_at}-${index}`} className="timeline-event">
                                  <span>{index === order.events.length - 1 ? <PackageCheck size={14} /> : <Check size={13} />}</span>
                                  {/* No payment method here on purpose: these
                                      are past events, and a confirmed order
                                      must not have its history relabelled as
                                      still being checked. */}
                                  <div><strong>{customerOrderStatusLabel(event.status)}</strong><small>{event.note ?? "Order updated"} · {formatDate(event.created_at)}</small></div>
                                </div>
                              ))}
                              {!order.events.length ? <div className="timeline-event"><span><ReceiptText size={14} /></span><div><strong>Order received</strong><small>{formatDate(order.created_at)}</small></div></div> : null}
                              {!canCancel &&
                      paymentStateUnknown &&
                      ["pending_payment", "processing"].includes(order.status) &&
                      !isCounterSale(order) &&
                      order.payment_method !== "due" ? (
                        <p className="order-cancel-unavailable">
                          We could not check this order&apos;s payment just now,
                          so it cannot be cancelled here. Refresh in a moment,
                          or call the shop.
                        </p>
                      ) : null}
                      {canCancel ? <button type="button" className="cancel-order-button" onClick={() => void handleCancel(order.id)} disabled={cancellingOrderId === order.id}><RotateCcw size={14} /> {cancellingOrderId === order.id ? "Cancelling…" : "Cancel order"}</button> : null}
                            </div>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="orders-empty"><ShoppingBag size={27} /><h2>No orders yet</h2><p>Your confirmed orders will appear here.</p><Link href="/" className="button button-primary">Start shopping</Link></div>
              )}
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
