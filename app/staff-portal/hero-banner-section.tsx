"use client";

/* Uploaded artwork is previewed straight from storage, or from an object URL
   before it is uploaded, because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import {
  ChevronDown,
  ChevronUp,
  Copy,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { createClient } from "../../lib/supabase/client";
import {
  defaultHeroSettings,
  loadHeroBannerAdmin,
  saveHeroBannerConfig,
  type HeroSlide,
  type HeroTextColor,
  type HeroTextPosition,
} from "../../lib/supabase/hero-banner";
import {
  bannerPathsUnder,
  removeHeroImages,
  uploadHeroImage,
  validateHeroImage,
} from "../../lib/supabase/storage";
import {
  fromHeroDraft,
  heroButtonTextLimit,
  heroDraftEquals,
  heroSlideDescriptionLimit,
  heroSlideHeadingLimit,
  heroTextColors,
  heroTextPositions,
  toHeroDraft,
  validateHeroBanner,
  type DataState,
  type HeroBannerDraft,
  type HeroSettingsDraft,
} from "./admin-data";

type PendingImage = { file: File; previewUrl: string };

/* The client is not passed down. The dashboard keeps its own in a ref, which
   must not be read while rendering, and createClient memoizes one browser
   client per module, so asking for it here returns that same instance. */
type HeroBannerSectionProps = {
  dataState: DataState;
  onToast: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
};

function emptySlide(): HeroSlide {
  return {
    id: crypto.randomUUID(),
    imageUrl: "",
    imagePath: null,
    heading: "",
    description: "",
    textPosition: "center",
    textColor: "light",
    isActive: true,
  };
}

export function HeroBannerSection({
  dataState,
  onToast,
  onDirtyChange,
}: HeroBannerSectionProps) {
  const initial = useMemo(
    () => toHeroDraft({ settings: defaultHeroSettings, slides: [] }),
    [],
  );
  const [baseline, setBaseline] = useState<HeroBannerDraft>(initial);
  const [draft, setDraft] = useState<HeroBannerDraft>(initial);
  const [pending, setPending] = useState<Record<string, PendingImage>>({});
  const [stalePaths, setStalePaths] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStep, setSaveStep] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const pendingRef = useRef(pending);

  const loading = dataState === "live" && !loaded;

  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  /* Object URLs outlive the component unless they are released by hand. Read
     from the ref so the sweep sees whatever is pending at unmount rather than
     the map captured when the effect first ran. */
  useEffect(
    () => () => {
      Object.values(pendingRef.current).forEach((image) => {
        URL.revokeObjectURL(image.previewUrl);
      });
    },
    [],
  );

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    loadHeroBannerAdmin(createClient())
      .then((config) => {
        if (!active) return;
        const next = toHeroDraft(config);
        setBaseline(next);
        setDraft(next);
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoaded(true);
        onToast(
          error instanceof Error
            ? error.message
            : "The hero banner could not be loaded.",
        );
      });
    return () => {
      active = false;
    };
  }, [dataState, onToast]);

  const dirty = useMemo(
    () =>
      Object.keys(pending).length > 0 || !heroDraftEquals(draft, baseline),
    [baseline, draft, pending],
  );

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

  const updateSettings = <K extends keyof HeroSettingsDraft>(
    key: K,
    value: HeroSettingsDraft[K],
  ) => {
    setDraft((current) => ({
      ...current,
      settings: { ...current.settings, [key]: value },
    }));
    clearError(`settings.${String(key)}`);
  };

  const updateSlide = (id: string, patch: Partial<HeroSlide>) => {
    setDraft((current) => ({
      ...current,
      slides: current.slides.map((slide) =>
        slide.id === id ? { ...slide, ...patch } : slide,
      ),
    }));
  };

  const addSlide = () => {
    const slide = emptySlide();
    setDraft((current) => ({ ...current, slides: [...current.slides, slide] }));
    setExpanded((current) => ({ ...current, [slide.id]: true }));
  };

  const duplicateSlide = (id: string) => {
    const source = draft.slides.find((slide) => slide.id === id);
    if (!source) return;
    const nextId = crypto.randomUUID();
    /* The copy points at the same storage object rather than duplicating the
       file. A second object URL is created for a pending file so revoking
       stays one-to-one with what was created. */
    const sourcePending = pending[id];
    if (sourcePending) {
      const previewUrl = URL.createObjectURL(sourcePending.file);
      setPending((current) => ({
        ...current,
        [nextId]: { file: sourcePending.file, previewUrl },
      }));
    }
    setDraft((current) => {
      const index = current.slides.findIndex((slide) => slide.id === id);
      if (index < 0) return current;
      const slides = [...current.slides];
      slides.splice(index + 1, 0, { ...source, id: nextId });
      return { ...current, slides };
    });
    setExpanded((current) => ({ ...current, [nextId]: true }));
  };

  /* Duplicated slides share one file, so an object is only queued for deletion
     once nothing else refers to it. */
  const queueStalePath = (slide: HeroSlide | undefined, excludeId: string) => {
    if (!slide?.imagePath) return;
    const path = slide.imagePath;
    const stillUsed = draft.slides.some(
      (other) => other.id !== excludeId && other.imagePath === path,
    );
    if (!stillUsed) setStalePaths((current) => [...current, path]);
  };

  const releasePending = (id: string) => {
    const image = pending[id];
    if (image) URL.revokeObjectURL(image.previewUrl);
    setPending((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const deleteSlide = (id: string) => {
    queueStalePath(
      draft.slides.find((slide) => slide.id === id),
      id,
    );
    releasePending(id);
    setDraft((current) => ({
      ...current,
      slides: current.slides.filter((slide) => slide.id !== id),
    }));
  };

  const moveSlide = (from: number, to: number) => {
    if (to < 0 || to >= draft.slides.length || from === to) return;
    setDraft((current) => {
      const slides = [...current.slides];
      const [moved] = slides.splice(from, 1);
      slides.splice(to, 0, moved);
      return { ...current, slides };
    });
    setAnnouncement(
      `Slide moved to position ${to + 1} of ${draft.slides.length}.`,
    );
  };

  const onSelectImage = (id: string, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    /* Clearing the input is what lets the same file be picked again after a
       Remove: an unchanged value fires no change event. */
    event.target.value = "";
    if (!file) return;
    const problem = validateHeroImage(file);
    if (problem) {
      onToast(problem);
      return;
    }
    const previous = pending[id];
    if (previous) URL.revokeObjectURL(previous.previewUrl);
    const previewUrl = URL.createObjectURL(file);
    setPending((current) => ({ ...current, [id]: { file, previewUrl } }));
    clearError(`slide.${id}.imageUrl`);
  };

  const removeImage = (id: string) => {
    queueStalePath(
      draft.slides.find((slide) => slide.id === id),
      id,
    );
    releasePending(id);
    updateSlide(id, { imageUrl: "", imagePath: null });
  };

  const discard = () => {
    if (!window.confirm("Discard unsaved hero banner changes?")) return;
    Object.values(pending).forEach((image) => {
      URL.revokeObjectURL(image.previewUrl);
    });
    setPending({});
    setStalePaths([]);
    setErrors({});
    setDraft(baseline);
  };

  const save = async () => {
    if (dataState !== "live") {
      onToast("Reconnect to publish hero banner changes.");
      return;
    }
    const pendingIds = new Set(Object.keys(pending));
    const found = validateHeroBanner(draft, pendingIds);
    const problems = Object.keys(found);
    if (problems.length > 0) {
      setErrors(found);
      /* A collapsed card would hide its own error, so open every card that has
         one before pointing at the count. */
      setExpanded((current) => {
        const next = { ...current };
        draft.slides.forEach((slide) => {
          if (problems.some((key) => key.startsWith(`slide.${slide.id}.`))) {
            next[slide.id] = true;
          }
        });
        return next;
      });
      onToast(
        problems.length === 1
          ? "Fix 1 field before saving."
          : `Fix ${problems.length} fields before saving.`,
      );
      return;
    }

    setErrors({});
    setSaving(true);
    const client = createClient();
    const uploaded: string[] = [];

    try {
      let next: HeroBannerDraft = {
        settings: { ...draft.settings },
        slides: draft.slides.map((slide) => ({ ...slide })),
      };

      const entries = Object.entries(pending);
      const replaced: string[] = [];

      for (const [id, image] of entries) {
        setSaveStep(
          `Uploading image ${uploaded.length + 1} of ${entries.length}…`,
        );
        const { path, publicUrl } = await uploadHeroImage(client, image.file);
        uploaded.push(path);
        const previous = next.slides.find((slide) => slide.id === id);
        if (previous?.imagePath) replaced.push(previous.imagePath);
        next = {
          ...next,
          slides: next.slides.map((slide) =>
            slide.id === id
              ? { ...slide, imageUrl: publicUrl, imagePath: path }
              : slide,
          ),
        };
      }

      setSaveStep("Saving…");
      const saved = await saveHeroBannerConfig(client, fromHeroDraft(next));
      const savedDraft = toHeroDraft(saved);
      setBaseline(savedDraft);
      setDraft(savedDraft);
      Object.values(pending).forEach((image) => {
        URL.revokeObjectURL(image.previewUrl);
      });
      setPending({});

      /* Only now that the row no longer points at them. A failure here leaves
         an unreferenced file behind, which is untidy but harmless, so it must
         not turn a successful save into an error. */
      const live = new Set(
        saved.slides.map((slide) => slide.imagePath).filter(Boolean),
      );
      /* Only the hero's own uploads: a slide pointed at a homepage or
         pop-up picture through the connector must not delete that file. */
      const orphans = bannerPathsUnder("slides", [
        ...stalePaths,
        ...replaced,
      ]).filter((path) => !live.has(path));
      setStalePaths([]);
      await removeHeroImages(client, orphans).catch(() => {});

      onToast("Hero banner published.");
    } catch (error: unknown) {
      /* Compensate rather than roll back: the uploads already happened and the
         row that would have referenced them does not exist. */
      if (uploaded.length > 0) {
        await removeHeroImages(client, uploaded).catch(() => {});
      }
      onToast(
        error instanceof Error
          ? error.message
          : "The hero banner could not be saved.",
      );
    } finally {
      setSaving(false);
      setSaveStep(null);
    }
  };

  const onDragStart = (event: DragEvent<HTMLLIElement>, id: string) => {
    setDragId(id);
    event.dataTransfer.effectAllowed = "move";
    /* Firefox refuses to start a drag that carries no data. */
    event.dataTransfer.setData("text/plain", id);
  };

  const onDragOver = (event: DragEvent<HTMLLIElement>, id: string) => {
    if (!dragId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (id !== dragId && id !== dropId) setDropId(id);
  };

  const onDrop = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.preventDefault();
    if (!dragId || dragId === id) return;
    moveSlide(
      draft.slides.findIndex((slide) => slide.id === dragId),
      draft.slides.findIndex((slide) => slide.id === id),
    );
  };

  /* The only handler that also runs when a drag is cancelled with Escape or
     dropped outside, so every reset belongs here. */
  const onDragEnd = () => {
    setDragId(null);
    setDropId(null);
    setArmedId(null);
  };

  const { settings } = draft;
  const slideCount = draft.slides.length;
  const saveLabel = saveStep ?? "Save";

  return (
    <div className="hero-admin">
      <section className="admin-card admin-section-card">
        <div className="inventory-heading">
          <div>
            <h2>Banner settings</h2>
            <p>Shared by every slide</p>
          </div>
        </div>
        <div className="hero-settings-body">
          <div className="form-grid">
            <label>
              Button text
              <input
                value={settings.buttonText}
                maxLength={heroButtonTextLimit}
                placeholder="Shop now"
                aria-invalid={
                  errors["settings.buttonText"] ? true : undefined
                }
                onChange={(event) =>
                  updateSettings("buttonText", event.target.value)
                }
              />
              {errors["settings.buttonText"] ? (
                <small className="hero-field-error">
                  {errors["settings.buttonText"]}
                </small>
              ) : null}
            </label>
            <label>
              Button link
              <input
                value={settings.buttonUrl}
                placeholder="#shop"
                aria-invalid={errors["settings.buttonUrl"] ? true : undefined}
                onChange={(event) =>
                  updateSettings("buttonUrl", event.target.value)
                }
              />
              {errors["settings.buttonUrl"] ? (
                <small className="hero-field-error">
                  {errors["settings.buttonUrl"]}
                </small>
              ) : null}
            </label>
          </div>

          <div className="hero-field-row">
            {(
              [
                ["heightDesktop", "Height, desktop"],
                ["heightTablet", "Height, tablet"],
                ["heightMobile", "Height, mobile"],
              ] as const
            ).map(([field, label]) => (
              <label key={field}>
                {label} (px)
                <input
                  type="number"
                  min={200}
                  max={1200}
                  value={settings[field]}
                  aria-invalid={errors[`settings.${field}`] ? true : undefined}
                  onChange={(event) =>
                    updateSettings(field, event.target.value)
                  }
                />
                {errors[`settings.${field}`] ? (
                  <small className="hero-field-error">
                    {errors[`settings.${field}`]}
                  </small>
                ) : null}
              </label>
            ))}
          </div>

          <label className="hero-toggle-row">
            <input
              type="checkbox"
              checked={settings.overlayEnabled}
              onChange={(event) =>
                updateSettings("overlayEnabled", event.target.checked)
              }
            />
            Darken the image behind the text
          </label>
          <div className="form-grid">
            <label>
              Overlay colour
              <input
                type="color"
                value={settings.overlayColor}
                disabled={!settings.overlayEnabled}
                onChange={(event) =>
                  updateSettings("overlayColor", event.target.value)
                }
              />
            </label>
            <label>
              Overlay strength ({settings.overlayOpacity}%)
              <input
                type="range"
                min={0}
                max={100}
                value={settings.overlayOpacity}
                disabled={!settings.overlayEnabled}
                onChange={(event) =>
                  updateSettings("overlayOpacity", Number(event.target.value))
                }
              />
            </label>
          </div>

          <label className="hero-toggle-row">
            <input
              type="checkbox"
              checked={settings.autoplayEnabled}
              onChange={(event) =>
                updateSettings("autoplayEnabled", event.target.checked)
              }
            />
            Advance slides automatically
          </label>
          <div className="form-grid">
            <label>
              Time on each slide (ms)
              <input
                type="number"
                min={1000}
                max={30000}
                step={500}
                value={settings.autoplayInterval}
                disabled={!settings.autoplayEnabled}
                aria-invalid={
                  errors["settings.autoplayInterval"] ? true : undefined
                }
                onChange={(event) =>
                  updateSettings("autoplayInterval", event.target.value)
                }
              />
              {errors["settings.autoplayInterval"] ? (
                <small className="hero-field-error">
                  {errors["settings.autoplayInterval"]}
                </small>
              ) : null}
            </label>
            <label>
              Fade duration (ms)
              <input
                type="number"
                min={100}
                max={3000}
                step={50}
                value={settings.transitionDuration}
                aria-invalid={
                  errors["settings.transitionDuration"] ? true : undefined
                }
                onChange={(event) =>
                  updateSettings("transitionDuration", event.target.value)
                }
              />
              {errors["settings.transitionDuration"] ? (
                <small className="hero-field-error">
                  {errors["settings.transitionDuration"]}
                </small>
              ) : null}
            </label>
          </div>

          <label className="hero-toggle-row">
            <input
              type="checkbox"
              checked={settings.infiniteLoop}
              onChange={(event) =>
                updateSettings("infiniteLoop", event.target.checked)
              }
            />
            Loop back to the first slide
          </label>
          <label className="hero-toggle-row">
            <input
              type="checkbox"
              checked={settings.pauseOnHover}
              onChange={(event) =>
                updateSettings("pauseOnHover", event.target.checked)
              }
            />
            Pause while the shopper hovers
          </label>

          <p className="form-note">
            A single slide is shown as a plain banner. Arrows, dots, and swiping
            appear once there are two or more.
          </p>
        </div>
      </section>

      <div className="inventory-heading hero-slides-heading">
        <div>
          <h2>Slides</h2>
          <p>
            {loading
              ? "Loading…"
              : `${slideCount} ${slideCount === 1 ? "slide" : "slides"}`}
          </p>
        </div>
        <button type="button" className="section-primary" onClick={addSlide}>
          <Plus size={14} /> Add slide
        </button>
      </div>

      {slideCount === 0 ? (
        <div className="admin-card admin-empty-state">
          <p>No slides yet.</p>
        </div>
      ) : null}

      <ol className="hero-slide-list">
        {draft.slides.map((slide, index) => {
          const image = pending[slide.id];
          const preview = image?.previewUrl ?? slide.imageUrl;
          const isOpen = expanded[slide.id] === true;
          const hasError = Object.keys(errors).some((key) =>
            key.startsWith(`slide.${slide.id}.`),
          );
          return (
            <li
              key={slide.id}
              className={`hero-slide-card admin-card${
                dragId === slide.id ? " is-dragging" : ""
              }${dropId === slide.id ? " is-drop-target" : ""}`}
              draggable={armedId === slide.id}
              onDragStart={(event) => onDragStart(event, slide.id)}
              onDragOver={(event) => onDragOver(event, slide.id)}
              onDragLeave={() =>
                setDropId((current) =>
                  current === slide.id ? null : current,
                )
              }
              onDrop={(event) => onDrop(event, slide.id)}
              onDragEnd={onDragEnd}
            >
              <div className="hero-slide-header">
                {/* Dragging is armed from the handle only: a permanently
                    draggable card turns text selection inside its own inputs
                    into a card drag in Firefox and Safari. */}
                <span
                  className="hero-drag-handle"
                  aria-hidden="true"
                  onPointerDown={() => setArmedId(slide.id)}
                >
                  <GripVertical size={16} />
                </span>
                <button
                  type="button"
                  className="hero-slide-toggle"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setExpanded((current) => ({
                      ...current,
                      [slide.id]: !isOpen,
                    }))
                  }
                >
                  <ChevronDown
                    size={15}
                    className={isOpen ? "is-open" : undefined}
                  />
                  {preview ? (
                    <img className="hero-slide-thumb" src={preview} alt="" />
                  ) : (
                    <span className="hero-slide-thumb" />
                  )}
                  <span className="hero-slide-label">
                    <strong>Slide {index + 1}</strong>
                    <small>{slide.heading || "Untitled slide"}</small>
                  </span>
                  {hasError ? (
                    <span className="hero-slide-flag">Needs attention</span>
                  ) : null}
                  {!slide.isActive ? (
                    <span className="hero-slide-flag hero-slide-hidden">
                      Hidden
                    </span>
                  ) : null}
                </button>
                <div className="row-actions">
                  {/* Touch devices never fire HTML5 drag events, so on a phone
                      these buttons are the only way to reorder. */}
                  <button
                    type="button"
                    className="table-action"
                    aria-label={`Move slide ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() => moveSlide(index, index - 1)}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="table-action"
                    aria-label={`Move slide ${index + 1} down`}
                    disabled={index === slideCount - 1}
                    onClick={() => moveSlide(index, index + 1)}
                  >
                    <ChevronDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="table-action"
                    aria-label={`Duplicate slide ${index + 1}`}
                    onClick={() => duplicateSlide(slide.id)}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    className="table-action hero-danger"
                    aria-label={`Delete slide ${index + 1}`}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete slide ${index + 1}${slide.heading ? ` — "${slide.heading}"` : ""}? The change applies when you press Save.`,
                        )
                      ) {
                        deleteSlide(slide.id);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {isOpen ? (
                <div className="hero-slide-body">
                  <div className="hero-image-field">
                    <div className="hero-image-preview">
                      {preview ? (
                        <img src={preview} alt="" />
                      ) : (
                        <span>No image yet</span>
                      )}
                    </div>
                    <div className="hero-upload-actions">
                      <input
                        id={`hero-file-${slide.id}`}
                        className="sr-only"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(event) => onSelectImage(slide.id, event)}
                      />
                      <label
                        className="table-action"
                        htmlFor={`hero-file-${slide.id}`}
                      >
                        {preview ? "Replace image" : "Upload image"}
                      </label>
                      {preview ? (
                        <button
                          type="button"
                          className="table-action hero-danger"
                          onClick={() => removeImage(slide.id)}
                        >
                          Remove
                        </button>
                      ) : null}
                      {image ? (
                        <span className="hero-slide-flag">
                          Uploads when you save
                        </span>
                      ) : null}
                      <small className="workflow-hint">
                        JPG, PNG, or WebP, up to 10 MB. A wide image around
                        2000&times;850 works best.
                      </small>
                      {errors[`slide.${slide.id}.imageUrl`] ? (
                        <small className="hero-field-error">
                          {errors[`slide.${slide.id}.imageUrl`]}
                        </small>
                      ) : null}
                    </div>
                  </div>

                  <div className="form-grid">
                    <label className="form-span-2">
                      Heading
                      <input
                        value={slide.heading}
                        maxLength={heroSlideHeadingLimit}
                        placeholder="Good choices for your everyday home"
                        aria-invalid={
                          errors[`slide.${slide.id}.heading`] ? true : undefined
                        }
                        onChange={(event) => {
                          updateSlide(slide.id, { heading: event.target.value });
                          clearError(`slide.${slide.id}.heading`);
                        }}
                      />
                      {errors[`slide.${slide.id}.heading`] ? (
                        <small className="hero-field-error">
                          {errors[`slide.${slide.id}.heading`]}
                        </small>
                      ) : null}
                    </label>
                    <label className="form-span-2">
                      Description
                      <textarea
                        rows={3}
                        value={slide.description}
                        maxLength={heroSlideDescriptionLimit}
                        placeholder="One short line under the heading."
                        onChange={(event) => {
                          updateSlide(slide.id, {
                            description: event.target.value,
                          });
                          clearError(`slide.${slide.id}.description`);
                        }}
                      />
                    </label>
                    <fieldset className="hero-text-position form-span-2">
                      <legend>Text position</legend>
                      {heroTextPositions.map((option) => (
                        <label key={option.value}>
                          <input
                            type="radio"
                            name={`position-${slide.id}`}
                            checked={slide.textPosition === option.value}
                            onChange={() =>
                              updateSlide(slide.id, {
                                textPosition: option.value as HeroTextPosition,
                              })
                            }
                          />
                          {option.label}
                        </label>
                      ))}
                    </fieldset>
                    <fieldset className="hero-text-position form-span-2">
                      <legend>Text colour</legend>
                      {heroTextColors.map((option) => (
                        <label key={option.value}>
                          <input
                            type="radio"
                            name={`text-color-${slide.id}`}
                            checked={slide.textColor === option.value}
                            onChange={() =>
                              updateSlide(slide.id, {
                                textColor: option.value as HeroTextColor,
                              })
                            }
                          />
                          {option.label}
                        </label>
                      ))}
                    </fieldset>
                    <label className="hero-toggle-row form-span-2">
                      <input
                        type="checkbox"
                        checked={slide.isActive}
                        onChange={(event) =>
                          updateSlide(slide.id, {
                            isActive: event.target.checked,
                          })
                        }
                      />
                      Show this slide on the storefront
                    </label>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <button
        type="button"
        className="add-purchase-order-line hero-add-slide"
        onClick={addSlide}
      >
        <Plus size={15} /> Add new slide
      </button>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      <div className="hero-save-bar">
        <span>
          {dirty
            ? "Unsaved changes"
            : "All saved"}
        </span>
        <div className="row-actions">
          <button
            type="button"
            className="table-action"
            disabled={!dirty || saving}
            onClick={discard}
          >
            Discard
          </button>
          <button
            type="button"
            className="admin-primary-button"
            disabled={!dirty || saving || dataState !== "live"}
            onClick={() => void save()}
          >
            {saving ? saveLabel : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
