"use client";

/* Banner artwork is uploaded by an administrator and served straight from
   storage because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  FocusEvent,
  PointerEvent,
  KeyboardEvent,
} from "react";
import { safeHeroButtonUrl } from "../lib/supabase/hero-banner";
import type { HeroBannerConfig } from "../lib/supabase/hero-banner";

/* Overlay colour and strength are two separate settings in the admin, so they
   are combined here rather than in CSS: an rgba string works everywhere, while
   color-mix support is still uneven. */
function overlayFill(color: string, opacity: number): string {
  const hex = color.replace("#", "");
  if (hex.length !== 6) return "transparent";
  const value = Number.parseInt(hex, 16);
  if (!Number.isFinite(value)) return "transparent";
  const clamped = Math.min(Math.max(opacity, 0), 100) / 100;
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${clamped})`;
}

const swipeThreshold = 50;

export function HeroSlider({ config }: { config: HeroBannerConfig }) {
  const { settings } = config;
  const slides = config.slides;
  const count = slides.length;
  const isSlider = count > 1;

  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [documentHidden, setDocumentHidden] = useState(false);
  /* Deliberate, and therefore stickier than the hover and focus pauses: once a
     shopper stops the rotation it stays stopped until they start it again. */
  const [userPaused, setUserPaused] = useState(false);
  const swipeStart = useRef<number | null>(null);

  /* An administrator can delete the slide that is showing, so the rendered
     position is derived rather than trusted. Stepping works from it for the
     same reason: moving on from a slide that no longer exists would jump. */
  const active = index < count ? index : 0;

  const step = useCallback(
    (delta: number) => {
      if (count < 2) return;
      const next = active + delta;
      setIndex(
        settings.infiniteLoop
          ? (next + count) % count
          : Math.min(Math.max(next, 0), count - 1),
      );
    },
    [active, count, settings.infiniteLoop],
  );

  useEffect(() => {
    const onVisibility = () => setDocumentHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  /* Keyboard focus always pauses, whether or not the shop enabled
     pause-on-hover: a carousel that advances under a keyboard user is unusable.
     A mouse click is excluded, because the controls now live inside this
     section: clicking play would leave the button focused and so re-pause the
     rotation the click just asked for. :focus-visible is what draws that line. */
  const paused =
    documentHidden || focused || userPaused || (settings.pauseOnHover && hovered);

  const onFocusCapture = (event: FocusEvent<HTMLElement>) => {
    setFocused(event.target.matches(":focus-visible"));
  };

  useEffect(() => {
    if (!isSlider || !settings.autoplayEnabled || paused) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => step(1), settings.autoplayInterval);
    return () => clearInterval(timer);
  }, [
    isSlider,
    paused,
    settings.autoplayEnabled,
    settings.autoplayInterval,
    step,
  ]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isSlider) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    }
  };

  /* Touch and pen only. A mouse drag across a banner is a text selection or a
     link drag, not a swipe. */
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!isSlider || event.pointerType === "mouse") return;
    swipeStart.current = event.clientX;
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start === null) return;
    const travelled = event.clientX - start;
    if (Math.abs(travelled) < swipeThreshold) return;
    step(travelled < 0 ? 1 : -1);
  };

  const style = {
    "--hero-height-desktop": `${settings.heightDesktop}px`,
    "--hero-height-tablet": `${settings.heightTablet}px`,
    "--hero-height-mobile": `${settings.heightMobile}px`,
    "--hero-overlay": settings.overlayEnabled
      ? overlayFill(settings.overlayColor, settings.overlayOpacity)
      : "transparent",
    "--hero-transition": `${settings.transitionDuration}ms`,
  } as CSSProperties;

  const buttonText = settings.buttonText.trim();
  const buttonUrl = safeHeroButtonUrl(settings.buttonUrl);
  const showButton = buttonText !== "" && buttonUrl !== "";

  if (!count) return null;

  return (
    <section
      className="hero-banner"
      style={style}
      aria-roledescription={isSlider ? "carousel" : undefined}
      aria-label="Featured promotions"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={onFocusCapture}
      onBlur={() => setFocused(false)}
      onKeyDown={onKeyDown}
    >
      {/* The controls sit below rather than over the artwork, so the frame that
          clips the slides is its own element: this one keeps the fixed height
          and the overflow, and the swipe belongs to it alone so a drag across
          the control bar is not read as a slide change. */}
      <div
        className="hero-slider"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        {slides.map((slide, position) => (
          /* inert keeps the shared button of an off-screen slide out of the tab
             order; without it every hidden slide contributes a focus stop. */
          <article
            key={slide.id}
            className={`hero-slide hero-slide-${slide.textPosition} hero-slide-text-${slide.textColor}${
              position === active ? " is-active" : ""
            }`}
            inert={position !== active}
          >
            {/* The heading and description below are real text, so the artwork
                itself is decorative and naming it would announce twice. */}
            <img
              className="hero-slide-image"
              src={slide.imageUrl}
              alt=""
              loading={position === active ? "eager" : "lazy"}
              fetchPriority={position === active ? "high" : "low"}
            />
            <span className="hero-slide-overlay" />
            <div className="hero-slide-content container">
              <h2>{slide.heading}</h2>
              {slide.description ? <p>{slide.description}</p> : null}
              {showButton ? (
                <a className="button button-primary" href={buttonUrl}>
                  {buttonText} <ArrowRight size={17} />
                </a>
              ) : null}
            </div>
          </article>
        ))}
      </div>

      {isSlider ? (
        <div className="hero-controls">
          <button
            type="button"
            className="hero-nav"
            onClick={() => step(-1)}
            disabled={!settings.infiniteLoop && active === 0}
            aria-label="Show previous slide"
          >
            <ChevronLeft size={18} />
          </button>
          <div className="hero-dots">
            {slides.map((slide, position) => (
              <button
                key={slide.id}
                type="button"
                className={position === active ? "is-active" : undefined}
                aria-label={`Go to slide ${position + 1} of ${count}`}
                aria-current={position === active ? "true" : undefined}
                onClick={() => setIndex(position)}
              />
            ))}
          </div>
          <button
            type="button"
            className="hero-nav"
            onClick={() => step(1)}
            disabled={!settings.infiniteLoop && active === count - 1}
            aria-label="Show next slide"
          >
            <ChevronRight size={18} />
          </button>
          {/* Absent when the banner was never set to advance: there is nothing
              to pause, and a dead control invites a click that does nothing. */}
          {settings.autoplayEnabled ? (
            <button
              type="button"
              className="hero-nav hero-play-toggle"
              onClick={() => setUserPaused((current) => !current)}
              aria-label={
                userPaused ? "Resume the slideshow" : "Pause the slideshow"
              }
              aria-pressed={userPaused}
            >
              {userPaused ? <Play size={16} /> : <Pause size={16} />}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
