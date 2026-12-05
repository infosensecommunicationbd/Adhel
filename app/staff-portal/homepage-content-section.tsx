"use client";

/* Settings > Page content: the words and pictures in the homepage blocks
   below the product grid — the ordering steps, the promise banner, the
   delivery offer banner, the questions, and the contact band.

   Same shape as the hero editor: one draft, one Save, uploads deferred until
   the save so an abandoned edit leaves no file behind. Pictures are previewed
   from an object URL until then. */
/* eslint-disable @next/next/no-img-element */

import {
  ArrowDown,
  ArrowUp,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { createClient } from "../../lib/supabase/client";
import {
  DELIVERY_FEE_TOKEN,
  FREE_DELIVERY_TOKEN,
  defaultHomepageContent,
  homepageContentEquals,
  homepageFaqMax,
  homepagePromiseImagesMax,
  homepageStepsMax,
  homepageTextLimits,
  loadHomepageContent,
  saveHomepageContent,
  validateHomepageContent,
  type HomepageContent,
  type HomepageContentErrors,
  type HomepageImage,
} from "../../lib/supabase/homepage-content";
import {
  bannerPathsUnder,
  removeHeroImages,
  uploadHomepageImage,
  validateHeroImage,
} from "../../lib/supabase/storage";
import type { DataState } from "./admin-data";

type Props = {
  dataState: DataState;
  onToast: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
};

/* A picture chosen but not yet uploaded. Its object URL stands in as the
   image url in the draft until Save swaps it for the storage URL. */
type PendingImage = { file: File; previewUrl: string };

function isPendingUrl(url: string): boolean {
  return url.startsWith("blob:");
}

function clone(content: HomepageContent): HomepageContent {
  return JSON.parse(JSON.stringify(content)) as HomepageContent;
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function HomepageContentSection({
  dataState,
  onToast,
  onDirtyChange,
}: Props) {
  const [draft, setDraft] = useState<HomepageContent>(() =>
    clone(defaultHomepageContent),
  );
  const [baseline, setBaseline] = useState<HomepageContent>(() =>
    clone(defaultHomepageContent),
  );
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStep, setSaveStep] = useState<string | null>(null);
  const [errors, setErrors] = useState<HomepageContentErrors>({});
  /* Keyed by object URL, which is also what the draft carries. */
  const [pending, setPending] = useState<Record<string, PendingImage>>({});
  /* Uploaded files the draft no longer points at; deleted after a save. */
  const [stalePaths, setStalePaths] = useState<string[]>([]);

  const loading = dataState === "live" && !loaded;
  const dirty =
    !homepageContentEquals(draft, baseline) || Object.keys(pending).length > 0;

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    void (async () => {
      try {
        const content = await loadHomepageContent(createClient());
        if (!active) return;
        setBaseline(content);
        setDraft(clone(content));
      } catch {
        if (active) onToast("The homepage content could not be read.");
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

  /* One updater for every block, so a field edit is a single call. */
  const update = <K extends keyof HomepageContent>(
    block: K,
    changes: Partial<HomepageContent[K]>,
    errorKey?: string,
  ) => {
    setDraft((current) => ({
      ...current,
      [block]: { ...current[block], ...changes },
    }));
    if (errorKey) clearError(errorKey);
  };

  const choosePicture = (
    event: ChangeEvent<HTMLInputElement>,
    place: (image: HomepageImage) => void,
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

  /* Forgetting a picture: an unsent upload is revoked on the spot, an
     uploaded one is queued for deletion once the save no longer needs it. */
  const forget = (image: HomepageImage | null) => {
    if (!image) return;
    if (isPendingUrl(image.url)) {
      setPending((current) => {
        const next = { ...current };
        delete next[image.url];
        return next;
      });
      URL.revokeObjectURL(image.url);
    } else {
      /* Only this editor's own uploads are retired; a picture borrowed from
         the hero or the pop-up stays where it is. */
      setStalePaths((current) => [
        ...current,
        ...bannerPathsUnder("homepage", [image.path]),
      ]);
    }
  };

  const resetToDefaults = () => {
    if (
      !window.confirm(
        "Put every block back to the built-in wording and pictures? Your own text is replaced when you press Save.",
      )
    ) {
      return;
    }
    draft.promise.images.forEach(forget);
    forget(draft.offer.image);
    setDraft(clone(defaultHomepageContent));
    setErrors({});
  };

  const handleSave = async () => {
    if (dataState !== "live") {
      onToast("Connect to the live store before changing the homepage.");
      return;
    }
    const problems = validateHomepageContent(draft);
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
      let next = clone(draft);
      const entries = Object.values(pending);
      const uploadedByPreview = new Map<string, HomepageImage>();

      for (const image of entries) {
        setSaveStep(`Uploading picture ${uploaded.length + 1} of ${entries.length}…`);
        const { path, publicUrl } = await uploadHomepageImage(client, image.file);
        uploaded.push(path);
        uploadedByPreview.set(image.previewUrl, { url: publicUrl, path });
      }

      const swap = (image: HomepageImage | null) =>
        image && isPendingUrl(image.url)
          ? (uploadedByPreview.get(image.url) ?? null)
          : image;
      next = {
        ...next,
        promise: {
          ...next.promise,
          images: next.promise.images
            .map(swap)
            .filter((image): image is HomepageImage => image !== null),
        },
        offer: { ...next.offer, image: swap(next.offer.image) },
      };

      setSaveStep("Saving…");
      const saved = await saveHomepageContent(client, next);
      setBaseline(saved);
      setDraft(clone(saved));
      entries.forEach((image) => URL.revokeObjectURL(image.previewUrl));
      setPending({});

      /* Only now that the document no longer points at them. */
      const live = new Set<string>();
      saved.promise.images.forEach((image) => image.path && live.add(image.path));
      if (saved.offer.image?.path) live.add(saved.offer.image.path);
      const orphans = stalePaths.filter((path) => !live.has(path));
      setStalePaths([]);
      await removeHeroImages(client, orphans).catch(() => {});

      onToast("Homepage content published.");
    } catch (error: unknown) {
      if (uploaded.length > 0) {
        await removeHeroImages(client, uploaded).catch(() => {});
      }
      onToast(
        error instanceof Error
          ? error.message
          : "The homepage content could not be saved.",
      );
    } finally {
      setSaving(false);
      setSaveStep(null);
    }
  };

  const busy = loading || saving;
  const L = homepageTextLimits;

  const field = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: {
      limit: number;
      errorKey?: string;
      hint?: string;
      multiline?: boolean;
      span?: boolean;
      placeholder?: string;
    },
  ) => {
    const error = options.errorKey ? errors[options.errorKey] : undefined;
    const shared = {
      value,
      maxLength: options.limit,
      disabled: busy,
      placeholder: options.placeholder,
      "aria-invalid": error ? true : undefined,
    };
    return (
      <label className={options.span ? "form-span-2" : undefined}>
        <span className="field-label">{label}</span>
        {options.multiline ? (
          <textarea
            {...shared}
            rows={3}
            onChange={(event) => onChange(event.target.value)}
          />
        ) : (
          <input {...shared} onChange={(event) => onChange(event.target.value)} />
        )}
        {options.hint ? <small className="field-hint">{options.hint}</small> : null}
        {error ? <small className="hero-field-error">{error}</small> : null}
      </label>
    );
  };

  const blockCard = (
    title: string,
    note: string,
    enabled: boolean,
    onToggle: (enabled: boolean) => void,
    children: ReactNode,
  ) => (
    <section className="admin-card content-block">
      <div className="inventory-heading content-block-heading">
        <h2>{title}</h2>
        <label className="content-block-toggle">
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(event) => onToggle(event.target.checked)}
          />
          Show on the homepage
        </label>
      </div>
      <p className="form-note">{note}</p>
      {children}
    </section>
  );

  const picture = (
    image: HomepageImage | null,
    inputId: string,
    onPick: (image: HomepageImage) => void,
    onRemove: () => void,
    hint: string,
  ) => (
    <div className="hero-image-field">
      <div className="hero-image-preview">
        {image ? <img src={image.url} alt="" /> : <span>No picture</span>}
      </div>
      <div className="hero-upload-actions">
        <input
          id={inputId}
          className="sr-only"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(event) => choosePicture(event, onPick)}
        />
        <label className="table-action" htmlFor={inputId}>
          {image ? "Replace picture" : "Upload picture"}
        </label>
        {image ? (
          <button
            type="button"
            className="table-action hero-danger"
            disabled={busy}
            onClick={onRemove}
          >
            Remove
          </button>
        ) : null}
        {image && isPendingUrl(image.url) ? (
          <span className="hero-slide-flag">Uploads when you save</span>
        ) : null}
        <small className="workflow-hint">{hint}</small>
      </div>
    </div>
  );

  const tokenHint = `Write ${DELIVERY_FEE_TOKEN} anywhere and the live delivery charge from Settings > Delivery is filled in. ${FREE_DELIVERY_TOKEN} fills the free-delivery basket size, which only means something while that offer is switched on there.`;

  return (
    <div className="hero-admin homepage-content-editor" aria-label="Homepage content">
      <section className="admin-card">
        <div className="inventory-heading">
          <h2>Page content</h2>
        </div>
        <p className="form-note">
          The blocks below the product grid on the homepage. Edit any block,
          switch one off, then press Save to publish everything at once.{" "}
          {tokenHint}
        </p>
        {dataState !== "live" ? (
          <p className="form-note">
            Homepage content can only be changed against the live store.
          </p>
        ) : null}
      </section>

      {blockCard(
        "How ordering works",
        "Up to six short steps, shown as numbered cards.",
        draft.steps.enabled,
        (enabled) => update("steps", { enabled }),
        <>
          <div className="form-grid form-grid-2">
            {field("Small heading", draft.steps.kicker, (kicker) => update("steps", { kicker }), { limit: L.kicker })}
            {field("Heading", draft.steps.title, (title) => update("steps", { title }, "steps.title"), { limit: L.title, errorKey: "steps.title" })}
            {field("Link text", draft.steps.linkText, (linkText) => update("steps", { linkText }, "steps.linkUrl"), { limit: L.button, hint: "Leave empty for no link." })}
            {field("Link goes to", draft.steps.linkUrl, (linkUrl) => update("steps", { linkUrl }, "steps.linkUrl"), { limit: 2048, errorKey: "steps.linkUrl", placeholder: "/delivery" })}
          </div>
          {errors["steps.items"] ? (
            <small className="hero-field-error">{errors["steps.items"]}</small>
          ) : null}
          <ol className="content-item-list">
            {draft.steps.items.map((item, index) => (
              <li key={index} className="content-item">
                <div className="content-item-head">
                  <strong>Step {index + 1}</strong>
                  <div className="hero-upload-actions">
                    <button type="button" className="table-action" disabled={busy || index === 0} aria-label={`Move step ${index + 1} up`} onClick={() => update("steps", { items: moveItem(draft.steps.items, index, index - 1) })}><ArrowUp size={14} /></button>
                    <button type="button" className="table-action" disabled={busy || index === draft.steps.items.length - 1} aria-label={`Move step ${index + 1} down`} onClick={() => update("steps", { items: moveItem(draft.steps.items, index, index + 1) })}><ArrowDown size={14} /></button>
                    <button type="button" className="table-action hero-danger" disabled={busy} aria-label={`Remove step ${index + 1}`} onClick={() => update("steps", { items: draft.steps.items.filter((_, i) => i !== index) }, "steps.items")}><Trash2 size={14} /></button>
                  </div>
                </div>
                <div className="form-grid">
                  {field("Title", item.title, (title) => update("steps", { items: draft.steps.items.map((s, i) => (i === index ? { ...s, title } : s)) }, `steps.items.${index}.title`), { limit: L.stepTitle, errorKey: `steps.items.${index}.title`, span: true })}
                  {field("Text", item.text, (text) => update("steps", { items: draft.steps.items.map((s, i) => (i === index ? { ...s, text } : s)) }), { limit: L.stepText, multiline: true, span: true })}
                </div>
              </li>
            ))}
          </ol>
          {draft.steps.items.length < homepageStepsMax ? (
            <button type="button" className="table-action" disabled={busy} onClick={() => update("steps", { items: [...draft.steps.items, { title: "", text: "" }] }, "steps.items")}>
              <Plus size={14} /> Add a step
            </button>
          ) : null}
        </>,
      )}

      {blockCard(
        "The promise banner",
        "The framed banner with a heading, a line of text, up to two buttons, and pictures on the right. With no pictures of its own it shows the shop’s own product photos.",
        draft.promise.enabled,
        (enabled) => update("promise", { enabled }),
        <>
          <div className="form-grid form-grid-2">
            {field("Small heading", draft.promise.kicker, (kicker) => update("promise", { kicker }), { limit: L.kicker })}
            {field("Heading", draft.promise.title, (title) => update("promise", { title }, "promise.title"), { limit: L.title, errorKey: "promise.title" })}
            {field("Text", draft.promise.text, (text) => update("promise", { text }), { limit: L.text, multiline: true, span: true, hint: tokenHint })}
            {field("First button", draft.promise.primaryText, (primaryText) => update("promise", { primaryText }, "promise.primaryUrl"), { limit: L.button, hint: "Leave empty for no button." })}
            {field("First button goes to", draft.promise.primaryUrl, (primaryUrl) => update("promise", { primaryUrl }, "promise.primaryUrl"), { limit: 2048, errorKey: "promise.primaryUrl", placeholder: "#shop" })}
            {field("Second button", draft.promise.secondaryText, (secondaryText) => update("promise", { secondaryText }, "promise.secondaryUrl"), { limit: L.button, hint: "Leave empty for no button." })}
            {field("Second button goes to", draft.promise.secondaryUrl, (secondaryUrl) => update("promise", { secondaryUrl }, "promise.secondaryUrl"), { limit: 2048, errorKey: "promise.secondaryUrl", placeholder: "/deals" })}
          </div>
          <div className="content-pictures">
            {draft.promise.images.map((image, index) => (
              <div key={image.url} className="content-picture">
                <div className="hero-image-preview">
                  <img src={image.url} alt="" />
                </div>
                <div className="hero-upload-actions">
                  <button type="button" className="table-action hero-danger" disabled={busy} onClick={() => { forget(image); update("promise", { images: draft.promise.images.filter((_, i) => i !== index) }, "promise.images"); }}>
                    Remove
                  </button>
                  {isPendingUrl(image.url) ? (
                    <span className="hero-slide-flag">Uploads when you save</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {errors["promise.images"] ? (
            <small className="hero-field-error">{errors["promise.images"]}</small>
          ) : null}
          {draft.promise.images.length < homepagePromiseImagesMax ? (
            <div className="hero-upload-actions">
              <input
                id="content-promise-picture"
                className="sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(event) =>
                  choosePicture(event, (image) =>
                    update("promise", { images: [...draft.promise.images, image] }, "promise.images"),
                  )
                }
              />
              <label className="table-action" htmlFor="content-promise-picture">
                <Plus size={14} /> Add a picture
              </label>
              <small className="workflow-hint">
                Up to {homepagePromiseImagesMax} pictures, JPG, PNG, or WebP, up to 10 MB each. Square photos tile best.
              </small>
            </div>
          ) : null}
        </>,
      )}

      {blockCard(
        "The delivery offer banner",
        "A short banner with copy on the left and a picture on the right.",
        draft.offer.enabled,
        (enabled) => update("offer", { enabled }),
        <>
          <div className="form-grid form-grid-2">
            {field("Small heading", draft.offer.kicker, (kicker) => update("offer", { kicker }), { limit: L.kicker })}
            {field("Heading", draft.offer.title, (title) => update("offer", { title }, "offer.title"), { limit: L.title, errorKey: "offer.title", hint: tokenHint })}
            {field("Text", draft.offer.text, (text) => update("offer", { text }), { limit: L.text, multiline: true, span: true })}
            {field("Button", draft.offer.buttonText, (buttonText) => update("offer", { buttonText }, "offer.buttonUrl"), { limit: L.button, hint: "Leave empty for no button." })}
            {field("Button goes to", draft.offer.buttonUrl, (buttonUrl) => update("offer", { buttonUrl }, "offer.buttonUrl"), { limit: 2048, errorKey: "offer.buttonUrl", placeholder: "/deals" })}
          </div>
          {picture(
            draft.offer.image,
            "content-offer-picture",
            (image) => { forget(draft.offer.image); update("offer", { image }); },
            () => { forget(draft.offer.image); update("offer", { image: null }); },
            "JPG, PNG, or WebP, up to 10 MB. A wide picture works best; it is cropped to the banner’s right half.",
          )}
        </>,
      )}

      {blockCard(
        "Questions shoppers ask",
        "Up to twelve questions, each opening to its answer.",
        draft.faq.enabled,
        (enabled) => update("faq", { enabled }),
        <>
          <div className="form-grid form-grid-2">
            {field("Small heading", draft.faq.kicker, (kicker) => update("faq", { kicker }), { limit: L.kicker })}
            {field("Heading", draft.faq.title, (title) => update("faq", { title }, "faq.title"), { limit: L.title, errorKey: "faq.title" })}
          </div>
          {errors["faq.items"] ? (
            <small className="hero-field-error">{errors["faq.items"]}</small>
          ) : null}
          <ol className="content-item-list">
            {draft.faq.items.map((item, index) => (
              <li key={index} className="content-item">
                <div className="content-item-head">
                  <strong>Question {index + 1}</strong>
                  <div className="hero-upload-actions">
                    <button type="button" className="table-action" disabled={busy || index === 0} aria-label={`Move question ${index + 1} up`} onClick={() => update("faq", { items: moveItem(draft.faq.items, index, index - 1) })}><ArrowUp size={14} /></button>
                    <button type="button" className="table-action" disabled={busy || index === draft.faq.items.length - 1} aria-label={`Move question ${index + 1} down`} onClick={() => update("faq", { items: moveItem(draft.faq.items, index, index + 1) })}><ArrowDown size={14} /></button>
                    <button type="button" className="table-action hero-danger" disabled={busy} aria-label={`Remove question ${index + 1}`} onClick={() => update("faq", { items: draft.faq.items.filter((_, i) => i !== index) }, "faq.items")}><Trash2 size={14} /></button>
                  </div>
                </div>
                <div className="form-grid">
                  {field("Question", item.question, (question) => update("faq", { items: draft.faq.items.map((q, i) => (i === index ? { ...q, question } : q)) }, `faq.items.${index}.question`), { limit: L.question, errorKey: `faq.items.${index}.question`, span: true })}
                  {field("Answer", item.answer, (answer) => update("faq", { items: draft.faq.items.map((q, i) => (i === index ? { ...q, answer } : q)) }, `faq.items.${index}.answer`), { limit: L.answer, errorKey: `faq.items.${index}.answer`, multiline: true, span: true, hint: tokenHint })}
                </div>
              </li>
            ))}
          </ol>
          {draft.faq.items.length < homepageFaqMax ? (
            <button type="button" className="table-action" disabled={busy} onClick={() => update("faq", { items: [...draft.faq.items, { question: "", answer: "" }] }, "faq.items")}>
              <Plus size={14} /> Add a question
            </button>
          ) : null}
        </>,
      )}

      {blockCard(
        "Talk to the team",
        "The dark band with the WhatsApp and email buttons. The number and address come from the shop’s contact details, which the assistant and search listings use too, so they are not edited here.",
        draft.contact.enabled,
        (enabled) => update("contact", { enabled }),
        <div className="form-grid form-grid-2">
          {field("Small heading", draft.contact.kicker, (kicker) => update("contact", { kicker }), { limit: L.kicker })}
          {field("Heading", draft.contact.title, (title) => update("contact", { title }, "contact.title"), { limit: L.title, errorKey: "contact.title" })}
          {field("Text", draft.contact.text, (text) => update("contact", { text }), { limit: L.text, multiline: true, span: true })}
        </div>,
      )}

      <div className="hero-save-bar">
        <button
          type="button"
          className="table-action"
          disabled={busy}
          onClick={resetToDefaults}
        >
          <RotateCcw size={14} /> Built-in wording
        </button>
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
