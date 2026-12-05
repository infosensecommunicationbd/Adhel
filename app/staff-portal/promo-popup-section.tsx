"use client";

/* Settings > Pop-up offer: the pictures that open in the middle of the
   homepage when a shopper arrives, and the window in which they do.

   Same shape as the page-content editor: one draft, one Save, uploads
   deferred until the save so an abandoned edit leaves no file behind. */
/* eslint-disable @next/next/no-img-element */

import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
} from "react";
import { createClient } from "../../lib/supabase/client";
import {
  defaultPromoPopup,
  loadPromoPopup,
  normalizeCouponCode,
  promoPopupAltLimit,
  promoPopupEquals,
  promoPopupSlidesMax,
  promoPopupStatus,
  savePromoPopup,
  validatePromoPopup,
  type PromoImage,
  type PromoPopup,
  type PromoPopupErrors,
  type PromoPopupSlide,
} from "../../lib/supabase/promo-popup";
import {
  bannerPathsUnder,
  removeHeroImages,
  uploadPromoImage,
  validateHeroImage,
} from "../../lib/supabase/storage";
import {
  couponStatus,
  formatCouponOfferLine,
  formatCouponRules,
  listCoupons,
  type Coupon,
} from "../../lib/supabase/coupons";
import type { DataState } from "./admin-data";

type Props = {
  dataState: DataState;
  onToast: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
};

type PendingImage = { file: File; previewUrl: string };

function isPendingUrl(url: string): boolean {
  return url.startsWith("blob:");
}

function clone(popup: PromoPopup): PromoPopup {
  return JSON.parse(JSON.stringify(popup)) as PromoPopup;
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/* The schedule is stored as UTC instants and edited in the manager's own
   local time, which is what a datetime-local input speaks. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function describeStatus(popup: PromoPopup, now: number): string {
  const format = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString() : "";
  switch (promoPopupStatus(popup, now)) {
    case "live":
      return popup.endsAt
        ? `Live now, until ${format(popup.endsAt)}`
        : "Live now, with no end set";
    case "scheduled":
      return `Scheduled to start ${format(popup.startsAt)}`;
    case "ended":
      return `Ended ${format(popup.endsAt)}`;
    default:
      return popup.enabled
        ? "Off: add at least one picture"
        : "Off: switch on “Show on the homepage” above, then save";
  }
}

export function PromoPopupSection({ dataState, onToast, onDirtyChange }: Props) {
  const [draft, setDraft] = useState<PromoPopup>(() => clone(defaultPromoPopup));
  const [baseline, setBaseline] = useState<PromoPopup>(() => clone(defaultPromoPopup));
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStep, setSaveStep] = useState<string | null>(null);
  const [errors, setErrors] = useState<PromoPopupErrors>({});
  const [pending, setPending] = useState<Record<string, PendingImage>>({});
  const [stalePaths, setStalePaths] = useState<string[]>([]);
  /* Seconds while the manager types; parsed on change. */
  const [intervalText, setIntervalText] = useState("2");
  /* The clock the status line reads, kept in state so a render is pure and
     the line moves from "scheduled" to "live" on its own. */
  const [now, setNow] = useState(() => Date.now());
  /* The shop's coupons, so a code typed here can be checked against them
     before Save: the storefront prints a code only while its coupon is
     valid, and a code that quietly never appears is the worst outcome. */
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);

  const loading = dataState === "live" && !loaded;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const dirty = !promoPopupEquals(draft, baseline) || Object.keys(pending).length > 0;

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    void (async () => {
      try {
        const client = createClient();
        const [popup, codes] = await Promise.all([
          loadPromoPopup(client),
          listCoupons(client).catch(() => null),
        ]);
        if (!active) return;
        setBaseline(popup);
        setDraft(clone(popup));
        setIntervalText(String(popup.intervalMs / 1000));
        setCoupons(codes);
      } catch {
        if (active) onToast("The pop-up offer could not be read.");
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [dataState, onToast]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const clearError = useCallback((key: string) => {
    setErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const update = (changes: Partial<PromoPopup>, errorKey?: string) => {
    setDraft((current) => ({ ...current, ...changes }));
    if (errorKey) clearError(errorKey);
  };

  const updateSlide = (
    index: number,
    changes: Partial<PromoPopupSlide>,
    errorKey?: string,
  ) => {
    update(
      {
        slides: draft.slides.map((slide, i) =>
          i === index ? { ...slide, ...changes } : slide,
        ),
      },
      errorKey,
    );
  };

  const choosePicture = (
    event: ChangeEvent<HTMLInputElement>,
    place: (image: PromoImage) => void,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = validateHeroImage(file);
    if (problem) {
      onToast(problem);
      return;
    }
    const previewUrl = URL.createObjectURL(file);
    setPending((current) => ({ ...current, [previewUrl]: { file, previewUrl } }));
    place({ url: previewUrl, path: null });
  };

  const forget = (image: PromoImage | null) => {
    if (!image) return;
    if (isPendingUrl(image.url)) {
      setPending((current) => {
        const next = { ...current };
        delete next[image.url];
        return next;
      });
      URL.revokeObjectURL(image.url);
    } else {
      /* Only the pop-up's own uploads are ever deleted; a slide pointed at a
         hero or homepage picture must not take that picture with it. */
      setStalePaths((current) => [
        ...current,
        ...bannerPathsUnder("popup", [image.path]),
      ]);
    }
  };

  const handleSave = async () => {
    if (dataState !== "live") {
      onToast("Connect to the live store before changing the pop-up.");
      return;
    }
    const problems = validatePromoPopup(draft);
    if (draft.couponCode && coupons) {
      const match = coupons.find((coupon) => coupon.code === draft.couponCode);
      if (!match) {
        problems.couponCode =
          "No coupon has this code. Create it under Settings › Coupons first, or clear this field.";
      } else if (couponStatus(match, Date.now(), null) !== "ok") {
        problems.couponCode =
          "This coupon is not usable right now (off, expired, not started, or used up), so the pop-up would not show it. Fix the coupon or clear this field.";
      }
    }
    if (Object.keys(problems).length) {
      setErrors(problems);
      const count = Object.keys(problems).length;
      onToast(count === 1 ? "Fix 1 field before saving." : `Fix ${count} fields before saving.`);
      return;
    }

    setErrors({});
    setSaving(true);
    const client = createClient();
    const uploaded: string[] = [];

    try {
      const entries = Object.values(pending);
      const uploadedByPreview = new Map<string, PromoImage>();
      for (const image of entries) {
        setSaveStep(`Uploading picture ${uploaded.length + 1} of ${entries.length}…`);
        const { path, publicUrl } = await uploadPromoImage(client, image.file);
        uploaded.push(path);
        uploadedByPreview.set(image.previewUrl, { url: publicUrl, path });
      }

      const next: PromoPopup = {
        ...clone(draft),
        slides: draft.slides.map((slide) => ({
          ...slide,
          id: slide.id.startsWith("new-") ? crypto.randomUUID() : slide.id,
          image: isPendingUrl(slide.image.url)
            ? (uploadedByPreview.get(slide.image.url) ?? slide.image)
            : slide.image,
        })),
      };

      setSaveStep("Saving…");
      const saved = await savePromoPopup(client, next);
      setBaseline(saved);
      setDraft(clone(saved));
      entries.forEach((image) => URL.revokeObjectURL(image.previewUrl));
      setPending({});

      const live = new Set(
        saved.slides.map((slide) => slide.image.path).filter(Boolean),
      );
      const orphans = stalePaths.filter((path) => !live.has(path));
      setStalePaths([]);
      await removeHeroImages(client, orphans).catch(() => {});

      /* Saved and shown are two different things; say which one happened. */
      switch (promoPopupStatus(saved, Date.now())) {
        case "live":
          onToast("Pop-up offer published. It is showing on the homepage now.");
          break;
        case "scheduled":
          onToast("Pop-up offer saved. It will show from its start time.");
          break;
        case "ended":
          onToast("Pop-up offer saved, but its end time has already passed, so it will not show.");
          break;
        default:
          onToast(
            saved.slides.length
              ? "Pop-up offer saved, but it is switched off. Turn on “Show on the homepage” and save again to show it."
              : "Pop-up offer saved with no pictures, so it will not show.",
          );
      }
    } catch (error: unknown) {
      if (uploaded.length > 0) {
        await removeHeroImages(client, uploaded).catch(() => {});
      }
      onToast(
        error instanceof Error ? error.message : "The pop-up offer could not be saved.",
      );
    } finally {
      setSaving(false);
      setSaveStep(null);
    }
  };

  const busy = loading || saving;

  return (
    <div className="hero-admin homepage-content-editor promo-editor" aria-label="Pop-up offer">
      <section className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Pop-up offer</h2>
          <label className="content-block-toggle">
            <input
              type="checkbox"
              checked={draft.enabled}
              disabled={busy}
              onChange={(event) => update({ enabled: event.target.checked }, "slides")}
            />
            Show on the homepage
          </label>
        </div>
        <p className="form-note">
          A picture-only offer that opens in the middle of the homepage when a
          shopper arrives, once per visit. Add two or three pictures, set when
          it starts and ends, and press Save. It stops showing on its own the
          moment the end passes.
        </p>
        <p className={`promo-status promo-status-${promoPopupStatus(draft, now)}`}>
          <strong>Status:</strong> {describeStatus(draft, now)}
          {dirty ? " (unsaved changes)" : ""}
        </p>
        {dataState !== "live" ? (
          <p className="form-note">The pop-up can only be changed against the live store.</p>
        ) : null}

        <div className="form-grid form-grid-2">
          <label>
            <span className="field-label">Starts</span>
            <input
              type="datetime-local"
              value={toLocalInput(draft.startsAt)}
              disabled={busy}
              onChange={(event) =>
                update({ startsAt: fromLocalInput(event.target.value) }, "endsAt")
              }
            />
            <small className="field-hint">Leave empty to start right away.</small>
          </label>
          <label>
            <span className="field-label">Ends</span>
            <input
              type="datetime-local"
              value={toLocalInput(draft.endsAt)}
              disabled={busy}
              aria-invalid={errors.endsAt ? true : undefined}
              onChange={(event) =>
                update({ endsAt: fromLocalInput(event.target.value) }, "endsAt")
              }
            />
            <small className="field-hint">Leave empty for no end. Times are in your local time.</small>
            {errors.endsAt ? <small className="hero-field-error">{errors.endsAt}</small> : null}
          </label>
          <label>
            <span className="field-label">Seconds per picture</span>
            <input
              type="number"
              min={1}
              max={30}
              step={0.5}
              value={intervalText}
              disabled={busy}
              aria-invalid={errors.intervalMs ? true : undefined}
              onChange={(event) => {
                setIntervalText(event.target.value);
                const seconds = Number(event.target.value);
                if (Number.isFinite(seconds) && seconds > 0) {
                  update({ intervalMs: Math.round(seconds * 1000) }, "intervalMs");
                }
              }}
            />
            <small className="field-hint">How long each picture stays before the next slides in.</small>
            {errors.intervalMs ? <small className="hero-field-error">{errors.intervalMs}</small> : null}
          </label>
          <label>
            <span className="field-label">Coupon code to show</span>
            <input
              value={draft.couponCode}
              maxLength={32}
              disabled={busy}
              placeholder="Optional, e.g. EID10"
              aria-invalid={errors.couponCode ? true : undefined}
              onChange={(event) =>
                update({ couponCode: normalizeCouponCode(event.target.value) }, "couponCode")
              }
            />
            <small className="field-hint">
              A code from Settings › Coupons. It is printed under the pictures with a Copy button, and only while the coupon itself is valid.
            </small>
            {errors.couponCode ? <small className="hero-field-error">{errors.couponCode}</small> : null}
            {(() => {
              if (!draft.couponCode || !coupons) return null;
              const match = coupons.find((coupon) => coupon.code === draft.couponCode);
              if (!match) return null;
              const rules = formatCouponRules({
                minSubtotal: match.minSubtotal,
                endsAt: match.endsAt,
              });
              return (
                <small className="field-hint coupon-shopper-preview">
                  Shoppers will see:{" "}
                  <strong>{formatCouponOfferLine(match)}</strong>
                  {rules ? <> · {rules}</> : null}
                  . Auto-filled from Settings → Coupons (edit the coupon to change the benefit).
                </small>
              );
            })()}
          </label>
        </div>
      </section>

      <section className="admin-card content-block">
        <div className="inventory-heading">
          <h2>Pictures</h2>
        </div>
        <p className="form-note">
          Up to {promoPopupSlidesMax} pictures, JPG, PNG, or WebP, up to 10 MB
          each. A portrait or square picture fits a phone screen best. Each one
          can open a page when tapped.
        </p>
        {errors.slides ? <small className="hero-field-error">{errors.slides}</small> : null}
        <ol className="content-item-list">
          {draft.slides.map((slide, index) => (
            <li key={slide.id} className="content-item">
              <div className="content-item-head">
                <strong>Picture {index + 1}</strong>
                <div className="hero-upload-actions">
                  <button type="button" className="table-action" disabled={busy || index === 0} aria-label={`Move picture ${index + 1} up`} onClick={() => update({ slides: moveItem(draft.slides, index, index - 1) })}><ArrowUp size={14} /></button>
                  <button type="button" className="table-action" disabled={busy || index === draft.slides.length - 1} aria-label={`Move picture ${index + 1} down`} onClick={() => update({ slides: moveItem(draft.slides, index, index + 1) })}><ArrowDown size={14} /></button>
                  <button type="button" className="table-action hero-danger" disabled={busy} aria-label={`Remove picture ${index + 1}`} onClick={() => { forget(slide.image); update({ slides: draft.slides.filter((_, i) => i !== index) }, "slides"); }}><Trash2 size={14} /></button>
                </div>
              </div>
              <div className="promo-slide-editor">
                <div className="hero-image-field">
                  <div className="hero-image-preview promo-slide-preview">
                    {slide.image.url ? <img src={slide.image.url} alt="" /> : <span>No picture</span>}
                  </div>
                  <div className="hero-upload-actions">
                    <input
                      id={`promo-slide-${slide.id}`}
                      className="sr-only"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy}
                      onChange={(event) =>
                        choosePicture(event, (image) => {
                          forget(slide.image);
                          updateSlide(index, { image }, `slides.${index}.image`);
                        })
                      }
                    />
                    <label className="table-action" htmlFor={`promo-slide-${slide.id}`}>
                      {slide.image.url ? "Replace picture" : "Upload picture"}
                    </label>
                    {isPendingUrl(slide.image.url) ? (
                      <span className="hero-slide-flag">Uploads when you save</span>
                    ) : null}
                  </div>
                  {errors[`slides.${index}.image`] ? (
                    <small className="hero-field-error">{errors[`slides.${index}.image`]}</small>
                  ) : null}
                </div>
                <div className="form-grid">
                  <label>
                    <span className="field-label">Tapping the picture opens</span>
                    <input
                      value={slide.linkUrl}
                      maxLength={2048}
                      disabled={busy}
                      placeholder="/deals — leave empty for no link"
                      aria-invalid={errors[`slides.${index}.linkUrl`] ? true : undefined}
                      onChange={(event) =>
                        updateSlide(index, { linkUrl: event.target.value }, `slides.${index}.linkUrl`)
                      }
                    />
                    {errors[`slides.${index}.linkUrl`] ? (
                      <small className="hero-field-error">{errors[`slides.${index}.linkUrl`]}</small>
                    ) : null}
                  </label>
                  <label>
                    <span className="field-label">Describe the picture</span>
                    <input
                      value={slide.alt}
                      maxLength={promoPopupAltLimit}
                      disabled={busy}
                      placeholder="Read aloud to shoppers who cannot see it"
                      onChange={(event) => updateSlide(index, { alt: event.target.value })}
                    />
                  </label>
                </div>
              </div>
            </li>
          ))}
        </ol>
        {draft.slides.length < promoPopupSlidesMax ? (
          <div className="hero-upload-actions">
            <input
              id="promo-slide-add"
              className="sr-only"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={(event) =>
                choosePicture(event, (image) =>
                  update(
                    {
                      slides: [
                        ...draft.slides,
                        { id: `new-${crypto.randomUUID()}`, image, linkUrl: "", alt: "" },
                      ],
                    },
                    "slides",
                  ),
                )
              }
            />
            <label className="table-action" htmlFor="promo-slide-add">
              <Plus size={14} /> Add a picture
            </label>
          </div>
        ) : null}
      </section>

      <div className="hero-save-bar">
        <button
          type="button"
          className="admin-primary-button"
          disabled={!dirty || busy || dataState !== "live"}
          onClick={() => void handleSave()}
        >
          <Save size={15} aria-hidden="true" />
          {saveStep ?? (saving ? "Saving…" : "Save and publish")}
        </button>
      </div>
    </div>
  );
}
