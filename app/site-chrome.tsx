"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSiteLinks } from "./site-links-context";
import { SocialIcon } from "./social-icons";
import { activeSocialLinks, enabledPaymentMethods } from "../lib/supabase/site-links";
import {
  Banknote,
  ChevronDown,
  CreditCard,
  Landmark,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Truck,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  /* Aliased: the effects below listen for the DOM KeyboardEvent, which shares
     the name. */
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
} from "react";
import type { User } from "@supabase/supabase-js";
import { productPath } from "./data";
import { useCommerce } from "./commerce-context";
import { CustomerOrderNotifications } from "./customer-order-notifications";
import { QuantityUnitControl } from "./quantity-unit-control";
import { createClient } from "../lib/supabase/client";
import { quantityUnitLabel } from "../lib/quantity-units";
import { formatBdt } from "../lib/commerce-totals";

/* The cart drawer is owned by the shell, so any page inside it can open the
   basket without threading state through its own props. */
type ChromeValue = { openCart: () => void };
const ChromeContext = createContext<ChromeValue>({ openCart: () => {} });

/* The main nav and the page it points at are the same list, so the entries live
   in one place and the current page is found by matching the path. */
const NAV_LINKS = [
  { href: "/categories", label: "Categories" },
  { href: "/products", label: "All products" },
  { href: "/deals", label: "Deals" },
  { href: "/hot-products", label: "Hot products" },
  { href: "/delivery", label: "Delivery" },
] as const;

function registeredCustomerEmail(user: User | null): string | null {
  return user && !user.is_anonymous ? (user.email ?? "Customer") : null;
}

function registeredCustomerId(user: User | null): string | null {
  return user && !user.is_anonymous ? user.id : null;
}

export function useStoreChrome() {
  return useContext(ChromeContext);
}

export function StoreShell({
  children,
  search,
  onSearchChange,
}: {
  children: ReactNode;
  search?: string;
  onSearchChange?: (value: string) => void;
}) {
  const [cartOpen, setCartOpen] = useState(false);
  /* Stable, so the drawer's focus trap does not re-run — and yank focus —
     on every basket change while it is open. */
  const closeCart = useCallback(() => setCartOpen(false), []);

  return (
    <ChromeContext.Provider value={{ openCart: () => setCartOpen(true) }}>
      <div className="site-shell">
        <SiteHeader
          search={search}
          onSearchChange={onSearchChange}
          onOpenCart={() => setCartOpen(true)}
        />
        <CartNotice />
        {children}
        <SiteFooter />
        <FloatingCart onOpen={() => setCartOpen(true)} />
        <CartDrawer open={cartOpen} onClose={closeCart} />
      </div>
    </ChromeContext.Provider>
  );
}

/* A refused basket write leaves the store live and sets `error`, but `error`
   was only ever rendered by the store-unavailable screens — so a shopper whose
   Add was rejected saw the button not even change and nothing said why. This
   is the one place every page passes through. */
function CartNotice() {
  const { mode, error } = useCommerce();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (mode !== "live" || !error || error === dismissed) return null;
  return (
    <div className="cart-notice" role="alert">
      <span>{error}</span>
      <button
        type="button"
        onClick={() => setDismissed(error)}
        aria-label="Dismiss"
      >
        <X size={16} />
      </button>
    </div>
  );
}

function SiteHeader({
  search,
  onSearchChange,
  onOpenCart,
}: {
  search?: string;
  onSearchChange?: (value: string) => void;
  onOpenCart: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { cartCount, catalog, deliverySettings } = useCommerce();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);
  /* -1 means "nothing highlighted", so Enter still submits the typed query. */
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const searchRef = useRef<HTMLFormElement | null>(null);
  /* True while the page is being scrolled down past the top. Scrolling back
     up a little, or being near the top, brings the bar back. Distance is
     accumulated per direction rather than judged one event at a time: a
     slow thumb or a smooth scroll delivers a few pixels per frame, and
     those still have to add up to a decision. The listener keeps its
     bookkeeping in its own closure so a long scroll costs one state change,
     not one per pixel. */
  const [scrolledDown, setScrolledDown] = useState(false);
  useEffect(() => {
    let lastY = window.scrollY;
    let travelled = 0;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const delta = y - lastY;
        lastY = y;
        if (y <= 8) {
          travelled = 0;
          setScrolledDown(false);
          return;
        }
        if (delta === 0) return;
        travelled = Math.sign(delta) === Math.sign(travelled) ? travelled + delta : delta;
        if (travelled > 24) setScrolledDown(true);
        else if (travelled < -12) setScrolledDown(false);
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
  const headerHidden = scrolledDown && !mobileOpen && !suggestOpen;

  /* A suggestion list left open behind a click reads as a stuck overlay, the
     same way the account menu does. */
  useEffect(() => {
    if (!suggestOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) {
        setSuggestOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [suggestOpen]);
  const [customerEmail, setCustomerEmail] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  /* Staff reach the portal from here rather than retyping the address. The
     shortcut is resolved from the signed-in profile, so a shopper never sees it
     and it never reaches the public HTML. */
  const [staffProfileId, setStaffProfileId] = useState<string | null>(null);
  /* Derived per user id rather than kept as a bare flag, so signing out or
     switching accounts hides the shortcut at once instead of carrying the
     previous profile's answer until the next read lands. */
  const staffAccess = customerId !== null && staffProfileId === customerId;
  const [authReady, setAuthReady] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const accountTriggerRef = useRef<HTMLButtonElement | null>(null);

  /* The shell survives navigation, so a route reached any other way — the back
     gesture, a link in the page body — would otherwise carry the open menu and
     the open mobile nav onto the next screen. Both are shut while the render
     that brings the new path in is still being built, so the new screen is
     never painted with them open. */
  const [panelPath, setPanelPath] = useState(pathname);
  if (panelPath !== pathname) {
    setPanelPath(pathname);
    setAccountMenuOpen(false);
    setMobileOpen(false);
  }

  /* A menu left open behind a click reads as a stuck overlay, so it closes on
     any outside pointer and on Escape. */
  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAccountMenuOpen(false);
      /* Escape is dismissal by keyboard, so focus returns to the control that
         opened the menu instead of falling back to the top of the document. */
      accountTriggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;

    try {
      const client = createClient();
      void client.auth.getUser()
        .then(({ data }) => {
          if (active) {
            setCustomerEmail(registeredCustomerEmail(data.user));
            setCustomerId(registeredCustomerId(data.user));
            setAuthReady(true);
          }
        })
        .catch(() => {
          if (active) setAuthReady(true);
        });
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        if (active) {
          setCustomerEmail(registeredCustomerEmail(session?.user ?? null));
          setCustomerId(registeredCustomerId(session?.user ?? null));
          setAuthReady(true);
        }
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {
      readyTimer = setTimeout(() => {
        if (active) setAuthReady(true);
      }, 0);
    }

    return () => {
      active = false;
      clearTimeout(readyTimer);
      unsubscribe?.();
    };
  }, []);

  /* Same gate as the account page: only an active admin or manager profile
     unlocks the shortcut, and the read runs client-side so the link can never
     be server-rendered into public HTML. */
  useEffect(() => {
    if (!customerId) return;
    let active = true;
    void (async () => {
      try {
        const { data } = await createClient()
          .from("profiles")
          .select("role, is_active")
          .eq("id", customerId)
          .maybeSingle();
        if (!active) return;
        setStaffProfileId(
          data?.is_active === true &&
            (data.role === "admin" || data.role === "manager")
            ? customerId
            : null,
        );
      } catch {
        /* A shopper's profile read can fail offline; the shortcut simply
           stays hidden rather than the menu failing to render. */
        if (active) setStaffProfileId(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [customerId]);

  const [signOutError, setSignOutError] = useState<string | null>(null);
  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await createClient().auth.signOut();
      if (result.error) throw result.error;
      setCustomerEmail(null);
      setCustomerId(null);
      setMobileOpen(false);
      window.location.assign("/");
    } catch (error) {
      /* The label just flipped back from "Signing out…" and the shopper was
         left signed in with no reason given. The account page already says so
         on the same failure. */
      setSignOutError(
        error instanceof Error && error.message
          ? error.message
          : "Could not sign out. Please try again.",
      );
      setSigningOut(false);
    }
  };

  /* The storefront filters its grid as the shopper types, so it owns the value.
     Every other page holds the query locally and hands it to the storefront on
     submit. */
  const controlled = Boolean(onSearchChange);
  const value = controlled ? (search ?? "") : draft;
  const setValue = (next: string) =>
    onSearchChange ? onSearchChange(next) : setDraft(next);

  /* Suggestions come from the catalog the shell already holds, so nothing is
     fetched per keystroke and a shopper can never be offered a product the
     store cannot sell. Two characters is the point where a list stops being
     everything. */
  const trimmedQuery = value.trim().toLowerCase();
  const suggestions =
    trimmedQuery.length < 2
      ? []
      : catalog
          .filter((item) =>
            [item.name, item.brand, item.category, item.sku, ...(item.tags ?? [])].some(
              (field) => field?.toLowerCase().includes(trimmedQuery),
            ),
          )
          .slice(0, 6);

  const openSuggestion = (sku: string) => {
    setSuggestOpen(false);
    setActiveSuggestion(-1);
    router.push(productPath(sku));
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setSuggestOpen(false);
      setActiveSuggestion(-1);
      return;
    }
    if (!suggestions.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSuggestOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = activeSuggestion + step;
      setActiveSuggestion(
        next < -1 ? suggestions.length - 1 : next >= suggestions.length ? -1 : next,
      );
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    /* A highlighted suggestion is what the shopper is looking at, so Enter
       opens it rather than running the raw query. */
    const picked = suggestions[activeSuggestion];
    if (picked) {
      openSuggestion(picked.sku);
      return;
    }
    setSuggestOpen(false);
    /* A catalog page puts its results directly under the header, so submitting
       there only confirms what is already on screen. The homepage's grid sits
       below the hero and several sections, so submitting has to take the
       shopper to the results rather than silently filter something they cannot
       see. */
    if (controlled && pathname !== "/") return;
    const query = value.trim();
    router.push(query ? `/products?q=${encodeURIComponent(query)}` : "/products");
  };

  return (
    <>
      <div className="announcement">
        <div className="container announcement-inner">
          {/* The offer is only advertised while the shop actually gives it;
              with the switch off the bar states the flat charge instead. */}
          <span>
            <Truck size={14} aria-hidden="true" />
            {deliverySettings.freeDeliveryEnabled ? (
              <>
                Free delivery on orders of{" "}
                {formatBdt(deliverySettings.freeDeliveryThreshold)} or more
              </>
            ) : (
              <>
                Flat {formatBdt(deliverySettings.deliveryFee)} delivery on
                every order
              </>
            )}
          </span>
          <span className="announcement-mid">
            <ShoppingBag size={14} aria-hidden="true" />
            Live prices and stock
          </span>
          <span className="announcement-location">
            <MapPin size={14} aria-hidden="true" />
            Delivering across Dhaka
          </span>
        </div>
      </div>

      <header className={`store-header${headerHidden ? " store-header-hidden" : ""}`}>
        <div className="container header-main">
          <Link className="brand" href="/" aria-label="Adhel Mart home">
            <img
              src="/adhel-logo.png"
              width={230}
              height={42}
              alt="Adhel Mart — Food and daily needs"
            />
          </Link>

          <form
            className="header-search"
            onSubmit={handleSubmit}
            role="search"
            ref={searchRef}
          >
            <Search size={19} aria-hidden="true" />
            <label className="sr-only" htmlFor="site-search">
              Search products
            </label>
            <input
              id="site-search"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setSuggestOpen(true);
                setActiveSuggestion(-1);
              }}
              onFocus={() => setSuggestOpen(true)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search groceries, brands, or SKU"
              role="combobox"
              aria-expanded={suggestOpen && suggestions.length > 0}
              aria-controls="site-search-suggestions"
              aria-autocomplete="list"
              aria-activedescendant={
                activeSuggestion >= 0
                  ? `site-search-suggestion-${activeSuggestion}`
                  : undefined
              }
            />
            {value && (
              <button
                type="button"
                className="clear-search"
                onClick={() => {
                  setValue("");
                  setSuggestOpen(false);
                }}
                aria-label="Clear search"
              >
                <X size={16} />
              </button>
            )}
            {suggestOpen && suggestions.length > 0 ? (
              <div
                className="search-suggestions"
                id="site-search-suggestions"
                role="listbox"
                aria-label="Product suggestions"
              >
                {suggestions.map((item, index) => (
                  <button
                    className={`search-suggestion ${
                      index === activeSuggestion ? "search-suggestion-active" : ""
                    }`}
                    id={`site-search-suggestion-${index}`}
                    key={item.sku}
                    type="button"
                    role="option"
                    aria-selected={index === activeSuggestion}
                    onMouseEnter={() => setActiveSuggestion(index)}
                    onClick={() => openSuggestion(item.sku)}
                  >
                    {item.image ? (
                      <img src={item.image} alt="" loading="lazy" />
                    ) : (
                      <span className="search-suggestion-glyph">{item.glyph}</span>
                    )}
                    <span className="search-suggestion-info">
                      <strong>{item.name}</strong>
                      <small>{item.category}</small>
                    </span>
                    <span className="search-suggestion-price">
                      {formatBdt(item.price)}
                    </span>
                  </button>
                ))}
                <button
                  className="search-suggestion-all"
                  type="button"
                  onClick={() => {
                    setSuggestOpen(false);
                    router.push(`/products?q=${encodeURIComponent(value.trim())}`);
                  }}
                >
                  See all results for “{value.trim()}”
                </button>
              </div>
            ) : null}
          </form>

          <div className="header-actions">
            <button
              className="icon-action mobile-menu-button"
              type="button"
              onClick={() => setMobileOpen((open) => !open)}
              aria-expanded={mobileOpen}
              aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            >
              <Menu size={22} />
            </button>
            <div className="customer-auth-actions" aria-label="Customer account">
              {/* Signed-in shoppers get their account controls from the single
                  menu on the nav row, so nothing is repeated here. */}
              {!authReady || customerEmail ? null : (
                <>
                  <Link className="auth-login" href="/login">Log in</Link>
                  <Link className="auth-signup" href="/signup">Sign up</Link>
                </>
              )}
            </div>
            {/* Order updates for a signed-in shopper. The component renders
                nothing without a user id, so the bell never reaches the
                public HTML and never listens for a guest. */}
            <CustomerOrderNotifications
              userId={authReady ? customerId : null}
              onOpenOrders={() => router.push("/account?tab=orders")}
            />
            <button
              className="cart-action"
              type="button"
              onClick={onOpenCart}
              aria-label={`Cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}`}
            >
              <ShoppingBag size={22} />
              <span>Cart</span>
              <strong>{cartCount}</strong>
            </button>
          </div>
        </div>

        <div className={`nav-row ${mobileOpen ? "nav-row-open" : ""}`}>
          <nav className="container nav-inner" aria-label="Main navigation">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={pathname === link.href ? "page" : undefined}
                onClick={() => setMobileOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            {authReady && customerEmail ? (
              <div className="nav-account-menu" ref={accountMenuRef}>
                <button
                  type="button"
                  className="nav-account nav-account-trigger"
                  ref={accountTriggerRef}
                  aria-expanded={accountMenuOpen}
                  aria-haspopup="menu"
                  title={customerEmail}
                  onClick={() => setAccountMenuOpen((open) => !open)}
                >
                  <UserRound size={15} aria-hidden="true" />
                  <span>My account</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                {accountMenuOpen ? (
                  <div className="nav-account-dropdown" role="menu">
                    <span className="nav-account-email">{customerEmail}</span>
                    <Link
                      href="/account"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileOpen(false);
                      }}
                    >
                      <LayoutDashboard size={15} aria-hidden="true" /> Overview
                    </Link>
                    <Link
                      href="/account?tab=profile"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileOpen(false);
                      }}
                    >
                      <UserRound size={15} aria-hidden="true" /> My profile
                    </Link>
                    <Link
                      href="/account?tab=orders"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileOpen(false);
                      }}
                    >
                      <ShoppingBag size={15} aria-hidden="true" /> Order tracking
                    </Link>
                    <Link
                      href="/account?tab=dues"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileOpen(false);
                      }}
                    >
                      <Wallet size={15} aria-hidden="true" /> My dues
                    </Link>
                    <Link
                      href="/account?tab=address"
                      role="menuitem"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileOpen(false);
                      }}
                    >
                      <MapPin size={15} aria-hidden="true" /> Addresses
                    </Link>
                    {staffAccess ? (
                      <>
                        <span
                          className="nav-account-menu-divider"
                          aria-hidden="true"
                        />
                        <Link
                          className="nav-account-staff"
                          href="/staff-portal"
                          role="menuitem"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setMobileOpen(false);
                          }}
                        >
                          <ShieldCheck size={15} aria-hidden="true" /> Staff portal
                        </Link>
                      </>
                    ) : null}
                    <span
                      className="nav-account-menu-divider"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={() => void handleSignOut()}
                    >
                      <LogOut size={15} aria-hidden="true" />
                      {signingOut ? "Signing out…" : "Sign out"}
                    </button>
                    {signOutError ? (
                      <p className="nav-account-menu-error" role="alert">
                        {signOutError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <Link
                className="nav-account"
                href="/account"
                onClick={() => setMobileOpen(false)}
              >
                My account
              </Link>
            )}
            {/* Signed-in shoppers already have the account menu above; only the
                signed-out links still need a mobile home. */}
            {authReady && !customerEmail ? (
              <div className="mobile-auth-links">
                <Link href="/login">Log in</Link>
                <Link href="/signup">Sign up</Link>
              </div>
            ) : null}
          </nav>
        </div>
      </header>
    </>
  );
}

function SiteFooter() {
  const currentYear = new Date().getFullYear();
  const links = useSiteLinks();
  const payments = enabledPaymentMethods(links);
  const social = activeSocialLinks(links);

  return (
    <footer className="store-footer">
      <div className="container footer-grid">
        <div className="footer-brand">
          <img src="/adhel-logo.png" width={205} height={38} alt="Adhel Mart" />
          <p>
            Food and daily needs, selected with care for homes across Dhaka.
            Prices and stock stay in sync with the Adhel staff portal.
          </p>
          <div className="footer-contact">
            <span>
              <MapPin size={14} aria-hidden="true" /> Delivery within Dhaka
            </span>
          </div>
          {payments.length ? (
            <div className="footer-payments">
              <span className="footer-row-label">We accept</span>
              <ul className="footer-payment-list">
                {payments.map((method) => (
                  <li key={method.id} className="footer-payment-chip">
                    {method.id === "bkash" ? (
                      <img src="/bkash-logo.png" alt="" height={16} />
                    ) : method.id === "nagad" ? (
                      <span className="brand-nagad" aria-hidden="true">N</span>
                    ) : method.id === "rocket" ? (
                      <span className="brand-rocket" aria-hidden="true">R</span>
                    ) : method.id === "card" ? (
                      <CreditCard size={15} aria-hidden="true" />
                    ) : method.id === "bank" ? (
                      <Landmark size={15} aria-hidden="true" />
                    ) : (
                      <Banknote size={15} aria-hidden="true" />
                    )}
                    {method.label}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {social.length ? (
            <div className="footer-social">
              <span className="footer-row-label">Follow us</span>
              <ul className="footer-social-list">
                {social.map((entry) => (
                  <li key={entry.id}>
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Adhel Mart on ${entry.label}`}
                      title={entry.label}
                    >
                      <SocialIcon network={entry.id} size={17} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div>
          <strong>Shop</strong>
          <Link href="/categories">Categories</Link>
          <Link href="/products">All products</Link>
          <Link href="/deals">Deals</Link>
          <Link href="/hot-products">Hot products</Link>
        </div>
        <div>
          <strong>Help</strong>
          <Link href="/delivery">Delivery &amp; service</Link>
          <Link href="/account">My account</Link>
          <Link href="/account?tab=orders">Order history</Link>
          <Link href="/account?tab=dues">My dues</Link>
          <Link href="/checkout">Checkout</Link>
        </div>
        <div>
          <strong>Adhel</strong>
          <Link href="/about">About us</Link>
          <Link href="/contact">Contact</Link>
          <Link href="/terms">Terms &amp; conditions</Link>
          <Link href="/signup">Create account</Link>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>© {currentYear} Adhel Mart. All rights reserved.</span>
        <span>খাবার ও নিত্যপ্রয়োজনীয় সামগ্রী</span>
      </div>
    </footer>
  );
}

function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    cart,
    cartCount,
    subtotal,
    deliveryFee,
    deliverySettings,
    mode,
    error,
    setCartQuantity,
    retryConnection,
  } = useCommerce();

  const panelRef = useRef<HTMLElement | null>(null);

  /* The drawer covers the page, so the page stops scrolling underneath it —
     otherwise a scroll aimed at the basket runs the storefront behind instead.
     aria-modal below tells assistive tech the rest of the page is inert, which
     is only true if focus actually behaves that way: it has to move in on open,
     stay inside while the drawer is up, and go back where it came from on
     close. Without that a keyboard user opened the basket and kept tabbing
     through the storefront underneath, with nothing announced. */
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = () =>
      Array.from(panelRef.current?.querySelectorAll<HTMLElement>(selector) ?? []);
    focusables()[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.body.classList.add("scroll-locked");
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("scroll-locked");
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className="drawer-layer" role="presentation">
      <button
        className="drawer-backdrop"
        type="button"
        aria-label="Close cart"
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        className="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Shopping cart"
      >
        <div className="cart-drawer-header">
          <div>
            <span>Your cart</span>
            <strong>
              {cartCount} {cartCount === 1 ? "item" : "items"}
            </strong>
          </div>
          {/* Closing the drawer is exactly "continue shopping", so it sits
              beside the close control rather than competing with checkout. */}
          <button
            type="button"
            className="cart-continue-shopping"
            onClick={onClose}
          >
            Continue shopping
          </button>
          <button type="button" onClick={onClose} aria-label="Close cart">
            <X size={21} />
          </button>
        </div>
        {mode !== "live" ? (
          <div className="cart-empty" role="alert">
            <ShoppingBag size={34} />
            <h3>Live cart unavailable</h3>
            <p>{error ?? "Reconnect to view and update your cart."}</p>
            <button type="button" onClick={() => void retryConnection()}>
              Try again
            </button>
          </div>
        ) : cart.length ? (
          <>
            <div className="cart-lines">
              {cart.map((line) => (
                <article className="cart-line" key={line.id}>
                  <Link
                    className="cart-line-open"
                    href={productPath(line.sku)}
                    onClick={onClose}
                  >
                    <span className="sr-only">View {line.name}</span>
                  </Link>
                  {line.image ? (
                    <img
                      className="cart-line-photo"
                      src={line.image}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <span className="cart-line-glyph">{line.glyph}</span>
                  )}
                  <div className="cart-line-info">
                    <strong>{line.name}</strong>
                    <small>{line.unit} · {formatBdt(line.price)} / {quantityUnitLabel(line.baseUnit)}</small>
                    <span>{formatBdt(line.price * line.quantity)}</span>
                  </div>
                  <QuantityUnitControl
                    className="quantity-control"
                    value={line.quantity}
                    stock={line.stock}
                    baseUnit={line.baseUnit}
                    label={line.name}
                    onChange={(quantity) => setCartQuantity(line, quantity)}
                  />
                  {/* Zero is already how a line leaves the basket, so removing
                      is that same write rather than a second code path. The
                      stepper alone would mean nine clicks to drop nine pieces. */}
                  <button
                    type="button"
                    className="cart-line-remove"
                    onClick={() => void setCartQuantity(line, 0).catch(() => {})}
                    aria-label={`Remove ${line.name} from your cart`}
                    title="Remove"
                  >
                    <Trash2 size={15} />
                  </button>
                </article>
              ))}
            </div>
            <div className="cart-summary">
              <div>
                <span>Subtotal</span>
                <strong>{formatBdt(subtotal)}</strong>
              </div>
              <div>
                <span>Delivery</span>
                <strong>
                  {deliveryFee > 0
                    ? formatBdt(deliveryFee)
                    : deliverySettings.freeDeliveryEnabled
                      ? "Free"
                      : formatBdt(deliverySettings.deliveryFee)}
                </strong>
              </div>
              <Link
                className="cart-checkout-link"
                href="/checkout"
                onClick={onClose}
              >
                Continue to checkout
              </Link>
            </div>
          </>
        ) : (
          <div className="cart-empty">
            <ShoppingBag size={34} />
            <h3>Your cart is empty</h3>
            <p>Add an everyday essential and it will appear here.</p>
            <button type="button" onClick={onClose}>
              Browse products
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

function FloatingCart({ onOpen }: { onOpen: () => void }) {
  const { cartCount: count, subtotal: total } = useCommerce();
  const [bump, setBump] = useState(false);
  const previousCount = useRef(count);

  useEffect(() => {
    if (count === previousCount.current) return;
    const grew = count > previousCount.current;
    previousCount.current = count;
    if (!grew) return;
    setBump(true);
    const timer = window.setTimeout(() => setBump(false), 320);
    return () => window.clearTimeout(timer);
  }, [count]);

  return (
    <button
      type="button"
      className={`floating-cart ${bump ? "floating-cart-bump" : ""}`}
      onClick={onOpen}
      aria-label={`Open cart, ${count} item${count === 1 ? "" : "s"}, subtotal ${formatBdt(total)}`}
    >
      <span className="floating-cart-head">
        <ShoppingCart size={26} aria-hidden="true" />
        <span className="floating-cart-count">
          {count} item{count === 1 ? "" : "s"}
        </span>
      </span>
      <span className="floating-cart-total">{formatBdt(total)}</span>
    </button>
  );
}
