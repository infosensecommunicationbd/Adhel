"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deriveCategories,
  type Category,
  type Product,
} from "./data";
import { createClient } from "../lib/supabase/client";
import {
  loadStorefrontCatalog,
  toStorefrontProducts,
} from "../lib/supabase/catalog";
import {
  defaultHeroSettings,
  loadHeroBannerConfig,
  type HeroBannerConfig,
} from "../lib/supabase/hero-banner";
import {
  fallbackHomepageSections,
  loadHomepageSections,
  type HomepageSection,
} from "../lib/supabase/homepage-sections";
import {
  defaultHomepageContent,
  loadHomepageContent,
  type HomepageContent,
} from "../lib/supabase/homepage-content";
import type {
  CartResult,
  CustomerOrder,
  Database,
  OrderPlacementResult,
} from "../lib/supabase/database.types";
import {
  cancelOrder as cancelSupabaseOrder,
  ensureShopperSession,
  getShopperSession,
  loadCart,
  loadOrders,
  placeOrder,
  setCartItem,
  type StorefrontPaymentMethod,
} from "../lib/supabase/commerce";
import {
  guestCartStorageKey,
  parseGuestCart,
  planGuestCartMerge,
  serializeGuestCart,
  setGuestCartLine,
  type GuestCartLine,
} from "../lib/guest-cart";
import { validateBkashReference, validateBkashSender } from "../lib/bkash";
import {
  clampStoredQuantity,
  maxStoredLineQuantity,
  roundStoredQuantity,
} from "../lib/quantity-units";
import {
  calculateCommerceTotals,
  defaultDeliverySettings,
  type DeliverySettings,
} from "../lib/commerce-totals";
import { loadDeliverySettings } from "../lib/supabase/delivery-settings";
import {
  checkCoupon,
  couponDiscount,
  type CouponCheck,
  type CouponKind,
} from "../lib/supabase/coupons";

export type CartLine = Product & {
  quantity: number;
  variantId?: string;
};

export type CheckoutInput = {
  customerName: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  area?: string;
  city: string;
  postalCode?: string;
  deliveryNotes?: string;
  paymentMethod: StorefrontPaymentMethod;
  /* Only meaningful for bkash: the transaction ID from the shopper's payment
     message, and the number they sent it from. */
  paymentReference?: string;
  paymentSender?: string;
  notes?: string;
  /* The coupon the shopper applied, if any. */
  couponCode?: string;
};

/* The coupon as checked by the database, held so the preview can follow the
   basket: a percentage recomputes as lines change, and a minimum basket
   that is no longer met shows no discount rather than a stale one. */
export type AppliedCoupon = {
  code: string;
  kind: CouponKind;
  value: number;
  minSubtotal: number;
  maxDiscount: number | null;
  firstOrderOnly: boolean;
};

/* `live` means the catalog loaded; it says nothing about a session. A guest
   with a working catalog is live and can fill a basket. */
type CommerceMode = "checking" | "unavailable" | "live";

/* Whose basket this is. A guest has no Supabase session and their basket
   lives in this browser alone; signed_in covers any session at all, an
   anonymous one from an earlier guest order included, and the basket is the
   server's. */
export type CommerceShopper = "guest" | "signed_in";

type CommerceContextValue = {
  cart: CartLine[];
  cartCount: number;
  subtotal: number;
  /* What the applied coupon takes off this basket right now; 0 without one
     or while the basket is under the coupon's minimum. */
  discount: number;
  deliveryFee: number;
  total: number;
  coupon: AppliedCoupon | null;
  mode: CommerceMode;
  shopper: CommerceShopper;
  error: string | null;
  catalog: Product[];
  catalogCategories: Category[];
  heroBanner: HeroBannerConfig;
  /* What delivery costs and the basket size that makes it free, as the shop
     has them set. The same row place_order charges against. */
  deliverySettings: DeliverySettings;
  homepageSections: HomepageSection[];
  /* The editable blocks below the product grid, as the shop has them set. */
  homepageContent: HomepageContent;
  addToCart: (product: Product) => Promise<void>;
  setCartQuantity: (product: Product, quantity: number) => Promise<void>;
  retryConnection: () => Promise<void>;
  submitOrder: (input: CheckoutInput) => Promise<OrderPlacementResult>;
  /* Asks the database about a code and keeps it if it can apply. The
     answer is returned so checkout can word the outcome. */
  applyCoupon: (code: string, phone?: string) => Promise<CouponCheck>;
  removeCoupon: () => void;
  getOrders: () => Promise<CustomerOrder[]>;
  cancelOrder: (orderId: string, reason: string) => Promise<void>;
};

const CommerceContext = createContext<CommerceContextValue | null>(null);
/* The pre-guest-basket "recovery hint": a mirror of the server basket that
   init used to push back into an empty server basket. Nothing reads it any
   more — that push is exactly what silently re-merged an old basket — so it
   is removed once on init and never written again. */
const legacyCachedCartKey = "adhel-live-cart-v2";
const checkoutAttemptKey = "adhel-checkout-attempt-v1";

/* Storage holds only a guest's basket, never a mirror of a signed-in basket.
   That keeps two things true: a session that lapses without a SIGNED_OUT
   event cannot leave an account's basket behind for the next guest on this
   browser, and a non-empty guest key seen alongside a session is always a
   guest-to-session transition to merge (a sign-in that reloaded the page),
   never a hint to restore. Returns null when storage itself is unusable so
   the caller can fall back to what it holds in memory. */
function readGuestCart(): GuestCartLine[] | null {
  try {
    return parseGuestCart(window.localStorage.getItem(guestCartStorageKey));
  } catch {
    return null;
  }
}

function writeGuestCart(lines: GuestCartLine[]) {
  try {
    if (lines.length) {
      window.localStorage.setItem(guestCartStorageKey, serializeGuestCart(lines));
    } else {
      window.localStorage.removeItem(guestCartStorageKey);
    }
  } catch {
    /* Private browsing and blocked site data make storage throw. The basket
       still lives in guestLinesRef for this visit; only the next visit loses
       it, which is what such a browser asks for. */
  }
}

const emptyHeroBanner: HeroBannerConfig = {
  settings: defaultHeroSettings,
  slides: [],
};

/* The most of a SKU any basket line may hold: live stock floored to the
   stored precision, under the unit's ceiling. */
function stockLimitFor(product: Product, available: number): number {
  return clampStoredQuantity(
    maxStoredLineQuantity(product.baseUnit),
    Math.max(0, available),
  );
}

/* Cart lines are enriched from whichever catalog is active, so a product
   created in the admin panel renders with its real category and image rather
   than the placeholder fallbacks. */
function liveLinesToCart(
  lines: CartResult["lines"],
  catalogBySku: ReadonlyMap<string, Product>,
): CartLine[] {
  return lines.flatMap((line) => {
    const catalogProduct = catalogBySku.get(line.sku);
    if (!catalogProduct) return [];
    return {
      ...catalogProduct,
      id: line.variant_id,
      price: Number(line.price),
      stock: Number(line.available),
      quantity: roundStoredQuantity(Number(line.quantity)),
      variantId: line.variant_id,
    };
  });
}

/* A guest line is a SKU and a quantity; everything the shopper sees — price,
   stock, name, image — is the live catalog's, read afresh on every call, so
   the stored basket can never quote a price the database does not. Quantities
   are clamped to live stock and the unit ceiling and a SKU the catalog no
   longer carries is dropped, which is what clampServerCart does to a server
   basket. Also returns the lines as they should now be stored. */
function guestLinesToCart(
  lines: GuestCartLine[],
  catalogBySku: ReadonlyMap<string, Product>,
): { cart: CartLine[]; lines: GuestCartLine[] } {
  const cart: CartLine[] = [];
  const kept: GuestCartLine[] = [];
  for (const line of lines) {
    const product = catalogBySku.get(line.sku);
    if (!product) continue;
    const quantity = Math.min(
      stockLimitFor(product, product.stock),
      roundStoredQuantity(line.quantity),
    );
    if (quantity <= 0) continue;
    cart.push({ ...product, quantity, variantId: product.id });
    kept.push({ sku: product.sku, quantity });
  }
  return { cart, lines: kept };
}

/* Catalog pushes can change price and stock while a basket is open. Clamp
   every server line that no longer fits available stock or the unit ceiling,
   writing each change back, and return the basket as the server now holds it. */
async function clampServerCart(
  client: SupabaseClient<Database>,
  serverCart: CartResult,
  catalogBySku: ReadonlyMap<string, Product>,
): Promise<CartResult> {
  let current = serverCart;
  for (const line of serverCart.lines) {
    const product = catalogBySku.get(line.sku);
    if (!product) continue;
    const quantity = Number(line.quantity);
    const reconciledQuantity = Math.min(
      clampStoredQuantity(quantity, Math.max(0, Number(line.available))),
      maxStoredLineQuantity(product.baseUnit),
    );
    if (reconciledQuantity !== quantity) {
      current = await setCartItem(client, line.sku, reconciledQuantity);
    }
  }
  return current;
}

/* If a price, available quantity, or any product detail shown in the basket
   changed since the shopper last saw it, checkout pauses once so the refreshed
   line and total can render before an order is placed. */
function cartPresentationChanged(before: CartLine[], after: CartLine[]): boolean {
  if (before.length !== after.length) return true;
  const afterBySku = new Map(after.map((line) => [line.sku, line]));

  return before.some((line) => {
    const next = afterBySku.get(line.sku);
    return !next ||
      line.id !== next.id ||
      line.name !== next.name ||
      line.baseUnit !== next.baseUnit ||
      line.unit !== next.unit ||
      line.price !== next.price ||
      line.compareAt !== next.compareAt ||
      line.category !== next.category ||
      line.brand !== next.brand ||
      line.stock !== next.stock ||
      line.badge !== next.badge ||
      line.glyph !== next.glyph ||
      line.image !== next.image ||
      line.quantity !== next.quantity;
  });
}

/* initialHeroBanner arrives from the server render so the hero is in the first
   HTML response rather than appearing after hydration. It is the largest thing
   above the fold; loading it client-side like the catalog would show an empty
   band on every visit. initialHomepageSections rides along so live section
   titles can be present in the first response. */
export function CommerceProvider({
  children,
  initialHeroBanner = emptyHeroBanner,
  initialHomepageSections = fallbackHomepageSections,
  initialHomepageContent = defaultHomepageContent,
  initialCatalog = [],
  initialDeliverySettings = defaultDeliverySettings,
}: {
  children: ReactNode;
  initialHeroBanner?: HeroBannerConfig;
  initialHomepageSections?: HomepageSection[];
  initialHomepageContent?: HomepageContent;
  initialCatalog?: Product[];
  /* Server-rendered where the figure is printed above the fold; every other
     page picks it up from the live read in initializeCommerce. */
  initialDeliverySettings?: DeliverySettings;
}) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [mode, setMode] = useState<CommerceMode>("checking");
  const [shopper, setShopper] = useState<CommerceShopper>("guest");
  const [error, setError] = useState<string | null>(null);
  const [coupon, setCoupon] = useState<AppliedCoupon | null>(null);
  const [heroBanner, setHeroBanner] =
    useState<HeroBannerConfig>(initialHeroBanner);
  const [homepageSections, setHomepageSections] = useState<HomepageSection[]>(
    initialHomepageSections,
  );
  const [homepageContent, setHomepageContent] = useState<HomepageContent>(
    initialHomepageContent,
  );
  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings>(
    initialDeliverySettings,
  );
  const [catalog, setCatalog] = useState<Product[]>(initialCatalog);
  const [catalogCategories, setCatalogCategories] = useState<Category[]>(() =>
    deriveCategories(initialCatalog),
  );
  /* addToCart adds one to what is already on the line, and reading that from
     the `cart` closure meant two taps in the same frame both saw the old
     quantity and both wrote the same value — the second tap silently lost.
     The effect below keeps this level with every committed render, and the
     optimistic updater in updateCart moves it on within a frame. */
  const cartRef = useRef<CartLine[]>(cart);
  const clientRef = useRef<SupabaseClient<Database> | null>(null);
  const catalogBySkuRef = useRef<ReadonlyMap<string, Product>>(
    new Map(initialCatalog.map((item) => [item.sku, item])),
  );
  const initializationRef = useRef(0);
  const cartMutationRef = useRef<Promise<void>>(Promise.resolve());
  const checkoutAttemptRef = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  /* The state machine's live position. `shopper` state is the rendered copy;
     callbacks read the ref so a merge that flips it mid-await is seen at
     once, not on the next render. */
  const shopperRef = useRef<CommerceShopper>("guest");
  /* The user id whose server basket the shopper is bound to; null for a
     guest. Auth events repeat — INITIAL_SESSION on subscribe, TOKEN_REFRESHED
     hourly, SIGNED_IN again on focus — so the guest basket merges only when
     this changes. */
  const sessionUserRef = useRef<string | null>(null);
  /* In guest mode this IS the basket. localStorage mirrors it so the next
     visit finds it, but a browser that blocks storage still shops off this. */
  const guestLinesRef = useRef<GuestCartLine[]>([]);

  const applyCatalog = useCallback((live: Product[]) => {
    const bySku = new Map(live.map((item) => [item.sku, item]));
    setCatalog(live);
    setCatalogCategories(deriveCategories(live));
    catalogBySkuRef.current = bySku;
    return bySku;
  }, []);

  const setGuestLines = useCallback((lines: GuestCartLine[]) => {
    guestLinesRef.current = lines;
    writeGuestCart(lines);
  }, []);

  const becomeGuest = useCallback(() => {
    sessionUserRef.current = null;
    shopperRef.current = "guest";
    setShopper("guest");
  }, []);

  /* Re-reads the guest basket against the given catalog: storage first, so a
     line added in another tab is picked up on focus, falling back to memory
     when storage is unusable. Clamps, drops what the catalog lost, renders,
     and writes the clamped lines back. */
  const reconcileGuestCart = useCallback(
    (catalogBySku: ReadonlyMap<string, Product>) => {
      const stored = readGuestCart() ?? guestLinesRef.current;
      const { cart: next, lines } = guestLinesToCart(stored, catalogBySku);
      setGuestLines(lines);
      cartRef.current = next;
      setCart(next);
      return next;
    },
    [setGuestLines],
  );

  /* Catalog pushes can change price and stock while a basket is open. Queue the
     authoritative cart read with cart writes, clamp quantities that no longer
     fit available stock, then enrich every line from the latest catalog. */
  const reconcileCartWithCatalog = useCallback(
    (
      client: SupabaseClient<Database>,
      catalogBySku: ReadonlyMap<string, Product>,
    ) => {
      const operation = cartMutationRef.current.then(async () => {
        const serverCart = await clampServerCart(
          client,
          await loadCart(client),
          catalogBySku,
        );
        const reconciled = liveLinesToCart(serverCart.lines, catalogBySku);
        setCart(reconciled);
        return reconciled;
      });

      cartMutationRef.current = operation.then(() => undefined).catch(() => {});
      return operation;
    },
    [],
  );

  /* A guest whose browser now holds a session — they signed in, or checkout
     just created their anonymous one — brings the local basket with them.
     Each guest line becomes max(server, guest) clamped to live stock; lines
     only the server has stay; the result is clamped like any server basket;
     then the local basket is cleared, so a later sign-out leaves the next
     guest an empty basket rather than this account's. Queued on the cart
     mutation chain so it cannot interleave with a line write. Returns null
     when the basket is already bound to this user, which is how repeated
     auth events for one session become no-ops. */
  const adoptSession = useCallback(
    (
      client: SupabaseClient<Database>,
      userId: string,
    ): Promise<CartLine[]> | null => {
      if (sessionUserRef.current === userId) return null;
      sessionUserRef.current = userId;
      shopperRef.current = "signed_in";
      setShopper("signed_in");

      const operation = cartMutationRef.current.then(async () => {
        const catalogBySku = catalogBySkuRef.current;
        /* Storage first for the same cross-tab reason as reconcileGuestCart. */
        const guestLines = readGuestCart() ?? guestLinesRef.current;
        let serverCart = await loadCart(client);
        const availableFor = new Map(
          serverCart.lines.map((line) => [line.sku, Number(line.available)]),
        );
        const writes = planGuestCartMerge(
          serverCart.lines.map((line) => ({
            sku: line.sku,
            quantity: Number(line.quantity),
          })),
          guestLines,
          (sku) => {
            const product = catalogBySku.get(sku);
            if (!product) return 0;
            return stockLimitFor(product, availableFor.get(sku) ?? product.stock);
          },
        );
        for (const write of writes) {
          serverCart = await setCartItem(client, write.sku, write.quantity);
        }
        serverCart = await clampServerCart(client, serverCart, catalogBySku);
        /* Only once the server holds them: a failed merge leaves the guest
           basket where it is for the retry below. */
        setGuestLines([]);
        const liveCart = liveLinesToCart(serverCart.lines, catalogBySku);
        setCart(liveCart);
        return liveCart;
      });
      cartMutationRef.current = operation.then(() => undefined).catch(() => {});

      return operation.catch((mergeError) => {
        /* The session is real, so line writes keep going to the server, but
           the binding is released so the next auth event for this user —
           TOKEN_REFRESHED comes hourly — runs the merge again with the guest
           lines still in storage. */
        if (sessionUserRef.current === userId) sessionUserRef.current = null;
        setError("Your basket could not be synced to your account. Please try again.");
        throw mergeError;
      });
    },
    [setGuestLines],
  );

  const refreshCatalog = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    const live = await loadStorefrontCatalog(client);
    const bySku = applyCatalog(toStorefrontProducts(live));
    if (shopperRef.current === "guest") {
      reconcileGuestCart(bySku);
      return;
    }
    await reconcileCartWithCatalog(client, bySku);
  }, [applyCatalog, reconcileCartWithCatalog, reconcileGuestCart]);

  const refreshHeroBanner = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    setHeroBanner(await loadHeroBannerConfig(client));
  }, []);

  const refreshHomepageSections = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    setHomepageSections(await loadHomepageSections(client));
  }, []);

  const refreshHomepageContent = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    setHomepageContent(await loadHomepageContent(client));
  }, []);

  /* Keeps the ref level with committed state; the optimistic updater in
     updateCart moves it ahead within a frame, which is the case an effect
     alone cannot cover. */
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const initializeCommerce = useCallback(async () => {
    const run = ++initializationRef.current;
    setMode("checking");
    setError(null);
    setCart([]);
    /* A retry binds afresh: adoptSession would otherwise see the previous
       run's user id and skip the basket read. */
    sessionUserRef.current = null;

    try {
      const client = createClient();
      clientRef.current = client;

      const [
        catalogPayload,
        heroResult,
        sectionsResult,
        contentResult,
        deliveryResult,
      ] = await Promise.all([
        loadStorefrontCatalog(client),
        loadHeroBannerConfig(client).catch(() => null),
        loadHomepageSections(client).catch(() => null),
        loadHomepageContent(client).catch(() => null),
        loadDeliverySettings(client).catch(() => null),
      ]);
      if (run !== initializationRef.current) return;

      const bySku = applyCatalog(toStorefrontProducts(catalogPayload));
      setHeroBanner(heroResult ?? emptyHeroBanner);
      setHomepageSections(sectionsResult ?? []);
      /* Keep what the server rendered if this read failed, as with delivery. */
      if (contentResult) setHomepageContent(contentResult);
      /* Keep whatever the server rendered if this read failed: quoting the
         default over a price the shop actually set would be worse than stale. */
      if (deliveryResult) setDeliverySettings(deliveryResult);

      try {
        window.localStorage.removeItem(legacyCachedCartKey);
      } catch {
        /* Storage blocked: nothing to tidy. */
      }

      /* Look for a session; never create one. An auth hiccup here is not an
         outage — the catalog loaded — so it shops on as a guest. */
      const session = await getShopperSession(client).catch(() => null);
      if (run !== initializationRef.current) return;

      if (session) {
        /* The server basket is the basket. adoptSession also folds in any
           guest lines storage still holds — a sign-in that reloaded the page
           arrives here with both — and clamps the result. */
        const merged = adoptSession(client, session.user.id);
        if (merged) await merged;
      } else {
        becomeGuest();
        reconcileGuestCart(bySku);
      }

      if (run !== initializationRef.current) return;
      setMode("live");
    } catch {
      if (run !== initializationRef.current) return;
      clientRef.current = null;
      setCart([]);
      setMode("unavailable");
      setError("Live store data is unavailable right now. Please try again.");
    }
  }, [adoptSession, applyCatalog, becomeGuest, reconcileGuestCart]);

  useEffect(() => {
    const timer = window.setTimeout(() => void initializeCommerce(), 0);
    return () => {
      window.clearTimeout(timer);
      initializationRef.current += 1;
    };
  }, [initializeCommerce]);

  /* Follows the session for as long as the store is live. A session
     appearing (sign-in on the account page, or another tab's) merges the
     guest basket into it; SIGNED_OUT returns to guest mode with an empty
     basket, because the account's basket must not travel into whoever uses
     this browser next. */
  useEffect(() => {
    const client = clientRef.current;
    if (mode !== "live" || !client) return;

    let disposed = false;
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      /* supabase-js holds its auth lock while it runs these callbacks, and
         the RPCs a merge makes take that lock to read the token, so the work
         is deferred a tick rather than awaited here. The refs are read when
         the tick fires: if submitOrder adopted the session in between, the
         event finds the basket already bound and does nothing. */
      setTimeout(() => {
        if (disposed) return;
        if (event === "SIGNED_OUT") {
          if (shopperRef.current !== "signed_in") return;
          becomeGuest();
          setGuestLines([]);
          cartRef.current = [];
          setCart([]);
          return;
        }
        if (!session) return;
        if (
          event === "SIGNED_IN" ||
          event === "INITIAL_SESSION" ||
          event === "USER_UPDATED" ||
          event === "TOKEN_REFRESHED"
        ) {
          /* adoptSession already reported the failure on `error`. */
          void adoptSession(client, session.user.id)?.catch(() => {});
        }
      }, 0);
    });

    return () => {
      disposed = true;
      subscription.unsubscribe();
    };
  }, [adoptSession, becomeGuest, mode, setGuestLines]);

  const updateCart = useCallback(
    (sku: string, nextQuantity: number, product?: Product) => {
      if (mode !== "live" || !clientRef.current) {
        return Promise.reject(new Error("The live basket is unavailable."));
      }

      const liveProduct = product ?? catalogBySkuRef.current.get(sku);
      const normalizedQuantity = Math.min(
        maxStoredLineQuantity(liveProduct?.baseUnit),
        roundStoredQuantity(Math.max(0, nextQuantity)),
      );

      if (shopperRef.current === "guest") {
        /* No server round trip: the local store is the basket, so the write
           and the "optimistic" render are one synchronous step, and the line
           is enriched from the live catalog exactly as a server line would
           be. A SKU the catalog does not carry is refused as set_cart_item
           would refuse it; removing one is allowed, since a stale line has
           to be removable. */
        const catalogProduct = catalogBySkuRef.current.get(sku);
        if (normalizedQuantity > 0 && !catalogProduct) {
          setError("That basket line could not be updated. Please try again.");
          return Promise.reject(
            new Error("Update cart: that product is not in the catalog."),
          );
        }
        const { cart: next, lines } = guestLinesToCart(
          setGuestCartLine(
            guestLinesRef.current,
            sku,
            catalogProduct
              ? clampStoredQuantity(normalizedQuantity, catalogProduct.stock)
              : 0,
          ),
          catalogBySkuRef.current,
        );
        setGuestLines(lines);
        cartRef.current = next;
        setCart(next);
        setError(null);
        return Promise.resolve();
      }

      setCart((current) => {
        const existing = current.find((line) => line.sku === sku);
        let next: CartLine[];

        if (normalizedQuantity <= 0) {
          next = current.filter((line) => line.sku !== sku);
        } else if (existing) {
          next = current.map((line) =>
            line.sku === sku ? { ...line, quantity: normalizedQuantity } : line,
          );
        } else if (product) {
          next = [...current, { ...product, quantity: normalizedQuantity }];
        } else {
          next = current;
        }

        cartRef.current = next;
        return next;
      });

      const client = clientRef.current;
      const operation = cartMutationRef.current.then(async () => {
        const result = await setCartItem(client, sku, normalizedQuantity);
        const liveCart = liveLinesToCart(result.lines, catalogBySkuRef.current);
        setCart(liveCart);
        /* A line that goes through retires the previous line's complaint;
           left standing it would accuse a basket that is now correct. */
        setError(null);
      });
      cartMutationRef.current = operation.catch(() => {});
      /* One rejected line write is not an outage. Re-read the authoritative
         basket so the optimistic edit rolls back, and leave the store live —
         the quantity control restores its own input from the rejection. */
      return operation.catch(async (cartError) => {
        const live = clientRef.current;
        if (live) {
          try {
            const authoritative = await loadCart(live);
            setCart(
              liveLinesToCart(authoritative.lines, catalogBySkuRef.current),
            );
          } catch {
            /* Leave the basket as it stands rather than blanking it. */
          }
        }
        setError("That basket line could not be updated. Please try again.");
        throw cartError;
      });
    },
    [mode, setGuestLines],
  );

  const addToCart = useCallback(
    async (product: Product) => {
      const existing = cartRef.current.find((line) => line.sku === product.sku);
      const nextQuantity = clampStoredQuantity(
        (existing?.quantity ?? 0) + 1,
        product.stock,
      );
      await updateCart(product.sku, nextQuantity, product);
    },
    [updateCart],
  );

  /* The detail page adds several units at once, so it sets the line quantity in
     a single write instead of calling addToCart in a loop. */
  const setCartQuantity = useCallback(
    async (product: Product, quantity: number) => {
      await updateCart(
        product.sku,
        clampStoredQuantity(quantity, product.stock),
        product,
      );
    },
    [updateCart],
  );

  const submitOrder = useCallback(
    async (input: CheckoutInput) => {
      if (!cart.length) throw new Error("Your basket is empty.");
      if (mode !== "live" || !clientRef.current) {
        throw new Error("Checkout is unavailable until the live store reconnects.");
      }
      if (
        input.paymentMethod !== "cash_on_delivery" &&
        input.paymentMethod !== "bkash"
      ) {
        throw new Error("Choose cash on delivery or bKash.");
      }
      /* A bKash order without a usable transaction ID is an order the shop
         cannot verify, so it is refused here rather than placed and chased
         later. place_order repeats both checks; these two only save a trip. */
      if (input.paymentMethod === "bkash") {
        const problem =
          validateBkashReference(input.paymentReference ?? "") ??
          validateBkashSender(input.paymentSender ?? "");
        if (problem) throw new Error(problem);
      }

      const client = clientRef.current;
      await cartMutationRef.current;

      /* The only call to ensureShopperSession in the storefront. A guest has
         browsed with nothing on the server; ordering is the moment their
         anonymous session — and the customers row place_order fills in with
         their real name and phone — should come to exist. The guest lines
         are then pushed to the server basket by adoptSession, and from here
         on this browser is a signed-in shopper. The SIGNED_IN event this
         raises finds the basket already bound and does nothing. */
      /* Also when a previous merge failed and released the binding: the
         guest lines are still in storage and must reach the server basket
         before the order is read from it. */
      if (shopperRef.current === "guest" || sessionUserRef.current === null) {
        const session = await ensureShopperSession(client);
        const merged = adoptSession(client, session.user.id);
        if (merged) {
          await merged;
        } else {
          await cartMutationRef.current;
        }
      }

      /* The fee is read once when the provider mounts and nothing refreshes
         it — not the realtime channel, not the 60 s poll. place_order charges
         whatever delivery_settings holds at that moment, and the bKash screen
         tells the shopper to send exactly the total shown, so a fee changed
         mid-session means they transfer the wrong amount against an order the
         shop then cannot reconcile. Re-read it with the prices. */
      const [catalogPayload, latestDelivery] = await Promise.all([
        loadStorefrontCatalog(client),
        loadDeliverySettings(client).catch(() => null),
      ]);
      const latestCatalog = toStorefrontProducts(catalogPayload);
      const latestBySku = applyCatalog(latestCatalog);
      const checkoutCart = await reconcileCartWithCatalog(client, latestBySku);
      if (!checkoutCart.length) {
        throw new Error("Your basket no longer contains an available product.");
      }
      /* `cart` is the basket as the shopper saw it when they pressed the
         button — for a guest, the locally enriched one — against the server
         basket about to be charged. Both are priced from the same catalog
         RPC, so only a real change pauses checkout. */
      if (cartPresentationChanged(cart, checkoutCart)) {
        throw new Error(
          "Your basket was refreshed with the latest price and availability. Review the updated total, then place your order again.",
        );
      }
      if (
        latestDelivery &&
        (latestDelivery.deliveryFee !== deliverySettings.deliveryFee ||
          latestDelivery.freeDeliveryThreshold !==
            deliverySettings.freeDeliveryThreshold ||
          latestDelivery.freeDeliveryEnabled !==
            deliverySettings.freeDeliveryEnabled)
      ) {
        /* cartPresentationChanged only compares line fields, so the same
           pause has to be raised here explicitly. */
        setDeliverySettings(latestDelivery);
        throw new Error(
          "The delivery charge changed while you were checking out. Review the updated total, then place your order again.",
        );
      }

      const fingerprint = JSON.stringify({
        items: checkoutCart.map(({ sku, quantity }) => ({ sku, quantity })),
        input,
      });
      let attempt = checkoutAttemptRef.current;
      if (!attempt) {
        try {
          const stored = JSON.parse(
            window.sessionStorage.getItem(checkoutAttemptKey) ?? "null",
          ) as { fingerprint?: string; key?: string } | null;
          if (stored?.fingerprint && stored.key) {
            attempt = { fingerprint: stored.fingerprint, key: stored.key };
          }
        } catch {
          attempt = null;
        }
      }
      if (!attempt || attempt.fingerprint !== fingerprint) {
        attempt = { fingerprint, key: crypto.randomUUID() };
        checkoutAttemptRef.current = attempt;
        /* The matching read is already guarded: some browsers throw on the
           accessor itself rather than returning null. Unguarded here it threw
           before placeOrder and made checkout impossible outright, and the
           ref alone carries the attempt for as long as the page lives. */
        try {
          window.sessionStorage.setItem(
            checkoutAttemptKey,
            JSON.stringify(attempt),
          );
        } catch {
          /* Idempotency across a reload is the only thing lost. */
        }
      }

      const result = await placeOrder(client, {
        items: checkoutCart.map((line) => ({
          sku: line.sku,
          quantity: line.quantity,
        })),
        customerName: input.customerName,
        email: input.email,
        phone: input.phone,
        shippingAddress: {
          address_line_1: input.addressLine1,
          address_line_2: input.addressLine2,
          area: input.area,
          city: input.city,
          postal_code: input.postalCode,
          delivery_notes: input.deliveryNotes,
        },
        paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference?.trim() || undefined,
        paymentSender: input.paymentSender?.trim() || undefined,
        notes: input.notes,
        idempotencyKey: attempt.key,
        couponCode: input.couponCode,
      });

      /* place_order has already converted the server basket; the local one
         was emptied by the merge. Both are cleared again here so nothing a
         race left behind can reappear. */
      cartRef.current = [];
      setCart([]);
      setCoupon(null);
      setGuestLines([]);
      checkoutAttemptRef.current = null;
      /* The order is already placed. Throwing here would surface "checkout
         could not be completed" over an order that exists, with the basket
         emptied and the shopper never sent to the confirmation page. */
      try {
        window.sessionStorage.removeItem(checkoutAttemptKey);
      } catch {
        /* The stale key is harmless: the next attempt has a new fingerprint. */
      }
      return result;
    },
    [
      adoptSession,
      applyCatalog,
      cart,
      deliverySettings,
      mode,
      reconcileCartWithCatalog,
      setGuestLines,
    ],
  );

  /* get_my_orders and cancel_order answer for a session. A guest has none and
     no orders to see, so the RPC's auth error is not worth a round trip; the
     callback identity follows `shopper` so an effect keyed on it re-fetches
     once they sign in. */
  const getOrders = useCallback(async () => {
    if (mode !== "live" || !clientRef.current) {
      throw new Error("Order history is unavailable until the live store reconnects.");
    }
    if (shopper === "guest") throw new Error("Sign in to see your orders.");
    return loadOrders(clientRef.current);
  }, [mode, shopper]);

  const cancelOrder = useCallback(
    async (orderId: string, reason: string) => {
      if (mode !== "live" || !clientRef.current) {
        throw new Error("Orders cannot be changed while the live store is unavailable.");
      }
      if (shopper === "guest") throw new Error("Sign in to manage your orders.");
      await cancelSupabaseOrder(clientRef.current, orderId, reason);
    },
    [mode, shopper],
  );

  /* Keep the storefront in step with the admin panel. Catalog edits arrive over
     realtime; stock does not, because inventory_balances is staff-read only and
     realtime honours row-level security, so a shopper subscription to it would
     receive nothing. Availability is refreshed on focus and on a slow timer —
     and with it the basket, guest or server, is re-clamped to live stock. */
  useEffect(() => {
    const client = clientRef.current;
    if (mode !== "live" || !client) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      /* Creating a product writes products and product_variants, so debounce to
         collapse the burst into one catalog read. */
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshCatalog().catch(() => {});
      }, 300);
    };

    let bannerTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshBanner = () => {
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => {
        void refreshHeroBanner().catch(() => {});
      }, 300);
    };

    let sectionTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshSections = () => {
      clearTimeout(sectionTimer);
      sectionTimer = setTimeout(() => {
        void refreshHomepageSections().catch(() => {});
      }, 300);
    };

    let contentTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshContent = () => {
      clearTimeout(contentTimer);
      contentTimer = setTimeout(() => {
        void refreshHomepageContent().catch(() => {});
      }, 300);
    };

    const channel = client
      .channel("storefront-catalog")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "products" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "product_variants" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "categories" },
        refresh,
      )
      /* Banner edits ride the same channel but their own debounce: saving the
         hero rewrites every slide row at once, and it has no bearing on the
         catalog read. */
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "hero_banner_slides" },
        refreshBanner,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "hero_banner_settings" },
        refreshBanner,
      )
      /* Merchandised sections get their own debounce again: one save rewrites
         every section row and every membership row, and none of it bears on the
         catalog or the banner. */
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "homepage_sections" },
        refreshSections,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "homepage_section_products" },
        refreshSections,
      )
      /* The editable blocks are one row; a save is one event. */
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "homepage_content" },
        refreshContent,
      )
      .subscribe();

    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    const interval = setInterval(refresh, 60_000);

    return () => {
      clearTimeout(timer);
      clearTimeout(bannerTimer);
      clearTimeout(sectionTimer);
      clearTimeout(contentTimer);
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      void client.removeChannel(channel);
    };
  }, [
    mode,
    refreshCatalog,
    refreshHeroBanner,
    refreshHomepageContent,
    refreshHomepageSections,
  ]);

  /* check_coupon is granted to anon, so a guest can apply a code with no
     session at all. */
  const applyCoupon = useCallback(
    async (code: string, phone?: string) => {
      const client = clientRef.current;
      if (mode !== "live" || !client) {
        throw new Error("Coupons can be checked once the live store connects.");
      }
      const { subtotal } = calculateCommerceTotals(cart, deliverySettings);
      const check = await checkCoupon(client, code, subtotal, phone?.trim() || null);
      /* A code that is valid but needs a bigger basket is kept: the
         discount appears as soon as the basket reaches the minimum. */
      if (
        (check.status === "ok" || check.status === "min_subtotal") &&
        check.kind
      ) {
        setCoupon({
          code: check.code,
          kind: check.kind,
          value: check.value,
          minSubtotal: check.minSubtotal,
          maxDiscount: check.maxDiscount,
          firstOrderOnly: check.firstOrderOnly,
        });
      } else {
        setCoupon(null);
      }
      return check;
    },
    [cart, deliverySettings, mode],
  );

  const removeCoupon = useCallback(() => setCoupon(null), []);

  const totals = useMemo(() => {
    const base = calculateCommerceTotals(cart, deliverySettings);
    /* The preview follows the basket; place_order works the real figure out
       again from the same rule at the moment of ordering. */
    const wanted =
      coupon && base.subtotal >= coupon.minSubtotal
        ? couponDiscount(coupon, base.subtotal)
        : 0;
    const { subtotal, discount, deliveryFee, total } = calculateCommerceTotals(
      cart,
      deliverySettings,
      wanted,
    );
    return {
      /* A 500 g line is one basket line, not half an item badge. */
      cartCount: cart.length,
      subtotal,
      discount,
      deliveryFee,
      total,
    };
  }, [cart, coupon, deliverySettings]);

  const value = useMemo<CommerceContextValue>(
    () => ({
      cart,
      ...totals,
      mode,
      shopper,
      error,
      catalog,
      catalogCategories,
      heroBanner,
      homepageSections,
      homepageContent,
      deliverySettings,
      coupon,
      addToCart,
      setCartQuantity,
      retryConnection: initializeCommerce,
      submitOrder,
      applyCoupon,
      removeCoupon,
      getOrders,
      cancelOrder,
    }),
    [
      addToCart,
      applyCoupon,
      cancelOrder,
      cart,
      coupon,
      removeCoupon,
      catalog,
      catalogCategories,
      deliverySettings,
      error,
      getOrders,
      heroBanner,
      homepageContent,
      homepageSections,
      initializeCommerce,
      mode,
      setCartQuantity,
      shopper,
      submitOrder,
      totals,
    ],
  );

  return <CommerceContext.Provider value={value}>{children}</CommerceContext.Provider>;
}

export function useCommerce() {
  const context = useContext(CommerceContext);
  if (!context) throw new Error("useCommerce must be used within CommerceProvider");
  return context;
}
