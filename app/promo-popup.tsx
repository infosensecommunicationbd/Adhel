"use client";

/* Offer artwork is uploaded by staff and served straight from storage
   because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import { Check, ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  isPromoPopupLive,
  promoPopupVersion,
  safePromoLinkUrl,
  type PromoPopup as PromoPopupConfig,
} from "../lib/supabase/promo-popup";
import type { PromoCouponOffer } from "../lib/supabase/coupons";

/* The offer pop-up: pictures in the middle of the screen, a close button,
   and nothing a shopper has to work out. It opens once per visit, a beat
   after the page settles, and never again in that visit once closed. It
   also closes itself the moment the offer's end passes while it is open.

   Nothing is rendered on the server: the decision to show it depends on the
   clock and on sessionStorage, and a server that rendered it open would put
   an offer in the HTML that a returning shopper had already closed. */
const openDelayMs = 700;
const swipeThreshold = 40;
const storageKey = (version: string) => `adhel:promo-popup:${version}`;

function wasClosed(version: string): boolean {
  try {
    return window.sessionStorage.getItem(storageKey(version)) === "closed";
  } catch {
    return false;
  }
}

function rememberClosed(version: string) {
  try {
    window.sessionStorage.setItem(storageKey(version), "closed");
  } catch {
    /* A private window that refuses storage shows the pop-up again next
       page load; nothing worse. */
  }
}

export function PromoPopup({
  popup,
  couponOffer,
}: {
  popup: PromoPopupConfig;
  couponOffer: PromoCouponOffer | null;
}) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [copied, setCopied] = useState(false);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const swipeStart = useRef<number | null>(null);

  const version = promoPopupVersion(popup);
  const slides = popup.slides;
  const count = slides.length;
  const active = index < count ? index : 0;

  const close = useCallback(() => {
    setOpen(false);
    rememberClosed(version);
  }, [version]);

  /* Open a beat after arrival, if the offer is live now and was not closed
     earlier in this visit. */
  useEffect(() => {
    if (!isPromoPopupLive(popup, Date.now()) || wasClosed(version)) return;
    const timer = window.setTimeout(() => {
      opener.current = document.activeElement as HTMLElement | null;
      setOpen(true);
    }, openDelayMs);
    return () => window.clearTimeout(timer);
  }, [popup, version]);

  /* While open: the page behind stops scrolling, focus lands on the close
     button, Escape closes, and the offer's own end closes it too. */
  useEffect(() => {
    if (!open) return;
    document.body.classList.add("scroll-locked");
    closeButton.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
      if (count > 1 && event.key === "ArrowRight") setIndex((i) => (i + 1) % count);
      if (count > 1 && event.key === "ArrowLeft") setIndex((i) => (i - 1 + count) % count);
    };
    document.addEventListener("keydown", onKeyDown);

    let endTimer: number | undefined;
    if (popup.endsAt) {
      const remaining = Date.parse(popup.endsAt) - Date.now();
      /* setTimeout overflows past ~24.8 days; a longer window is checked
         again on the next visit anyway. */
      if (remaining <= 2_147_483_647) {
        endTimer = window.setTimeout(() => setOpen(false), Math.max(remaining, 0));
      }
    }

    return () => {
      document.body.classList.remove("scroll-locked");
      document.removeEventListener("keydown", onKeyDown);
      if (endTimer !== undefined) window.clearTimeout(endTimer);
      opener.current?.focus?.();
    };
  }, [open, close, count, popup.endsAt]);

  /* The slides change on their own, and pause while a pointer is on them so
     a shopper reading one is not moved off it. */
  useEffect(() => {
    if (!open || count < 2 || hovered) return;
    const timer = window.setInterval(
      () => setIndex((i) => (i + 1) % count),
      popup.intervalMs,
    );
    return () => window.clearInterval(timer);
  }, [open, count, hovered, popup.intervalMs]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    swipeStart.current = event.clientX;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start === null || count < 2) return;
    const delta = event.clientX - start;
    if (delta <= -swipeThreshold) setIndex((i) => (i + 1) % count);
    else if (delta >= swipeThreshold) setIndex((i) => (i - 1 + count) % count);
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(couponOffer?.code || popup.couponCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* The code is printed beside the button; it can be copied by hand. */
    }
  };

  if (!open || !count) return null;

  const picture = (slide: PromoPopupConfig["slides"][number]): ReactNode => {
    const img = (
      <img
        src={slide.image.url}
        alt={slide.alt}
        draggable={false}
        loading="eager"
      />
    );
    const href = safePromoLinkUrl(slide.linkUrl);
    if (!href) return img;
    const external = /^https?:\/\//i.test(href);
    return external ? (
      <a href={href} target="_blank" rel="noopener noreferrer" onClick={close}>
        {img}
      </a>
    ) : (
      <Link href={href} onClick={close}>
        {img}
      </Link>
    );
  };

  return (
    <div className="promo-popup-backdrop" onClick={close}>
      <div
        className="promo-popup"
        role="dialog"
        aria-modal="true"
        aria-label="Offer"
        onClick={(event) => event.stopPropagation()}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <button
          ref={closeButton}
          type="button"
          className="promo-popup-close"
          aria-label="Close offer"
          onClick={close}
        >
          <X size={18} aria-hidden="true" />
        </button>

        <div
          className="promo-popup-stage"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            swipeStart.current = null;
          }}
        >
          <div
            className="promo-popup-track"
            style={{ transform: `translateX(-${active * 100}%)` }}
          >
            {slides.map((slide, position) => (
              <figure
                key={slide.id}
                className="promo-popup-slide"
                aria-hidden={position !== active}
              >
                {picture(slide)}
              </figure>
            ))}
          </div>
          {count > 1 ? (
            <>
              <button
                type="button"
                className="promo-popup-arrow promo-popup-arrow-prev"
                aria-label="Previous picture"
                onClick={() => setIndex((i) => (i - 1 + count) % count)}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="promo-popup-arrow promo-popup-arrow-next"
                aria-label="Next picture"
                onClick={() => setIndex((i) => (i + 1) % count)}
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </>
          ) : null}
        </div>

        {count > 1 || couponOffer ? (
          <div className="promo-popup-foot">
            {couponOffer ? (
              <div className="promo-popup-coupon">
                <div className="promo-popup-coupon-copy">
                  <span className="promo-popup-coupon-line">
                    <strong>{couponOffer.code}</strong>
                    {" — "}
                    {couponOffer.benefit}
                  </span>
                  {couponOffer.rules ? (
                    <span className="promo-popup-coupon-rules">{couponOffer.rules}</span>
                  ) : (
                    <span className="promo-popup-coupon-rules">Use at checkout</span>
                  )}
                </div>
                <button type="button" onClick={() => void copyCode()}>
                  {copied ? (
                    <>
                      <Check size={14} aria-hidden="true" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" /> Copy
                    </>
                  )}
                </button>
              </div>
            ) : null}
            {count > 1 ? (
              <div className="promo-popup-dots" role="tablist" aria-label="Pictures">
                {slides.map((slide, position) => (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={position === active}
                    aria-label={`Picture ${position + 1} of ${count}`}
                    className={position === active ? "is-active" : undefined}
                    onClick={() => setIndex(position)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
