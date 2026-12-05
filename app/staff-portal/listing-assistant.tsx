"use client";

import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  LISTING_LIMITS,
  formatTagInput,
  normalizeTags,
  parseTagInput,
  type ListingDraft,
} from "@/lib/listing/format";
import styles from "./listing-assistant.module.css";

/* The "Listing & search" section of the product form: the description a
   shopper reads, the title and description Google prints, and the tags the
   shop's own search matches. All four are ordinary form fields the submit
   handler reads by name; the assistant only fills them in. It never saves —
   Save product does, once the person has looked.

   Auto-draft is a per-device preference rather than a shop setting: it
   fires when a new product's name is typed and the description is still
   empty, so a listing typed by hand is never overwritten. */

export type ListingFormFacts = {
  name: string;
  brand?: string;
  category?: string;
  unit?: string;
  variants?: string[];
};

const AUTO_DRAFT_KEY = "adhel.listing-assistant.auto";
const AUTO_DRAFT_DELAY_MS = 1_500;
const MIN_NAME_LENGTH = 3;

/* The preference is read through useSyncExternalStore so the server render
   (no localStorage) and the first client render agree on "off", and the
   checkbox settles to the stored value without a setState in an effect. */
const autoDraftListeners = new Set<() => void>();
let autoDraftOverride: boolean | null = null;

function readAutoDraftPreference(): boolean {
  if (autoDraftOverride !== null) return autoDraftOverride;
  try {
    return window.localStorage.getItem(AUTO_DRAFT_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeAutoDraft(listener: () => void): () => void {
  autoDraftListeners.add(listener);
  return () => autoDraftListeners.delete(listener);
}

function writeAutoDraftPreference(value: boolean): void {
  /* Kept in memory as well, so private mode or a full store still flips the
     checkbox for this visit. */
  autoDraftOverride = value;
  try {
    window.localStorage.setItem(AUTO_DRAFT_KEY, value ? "1" : "0");
  } catch {
    /* The in-memory value above is the fallback. */
  }
  for (const listener of autoDraftListeners) listener();
}

type DraftResponse = {
  draft: ListingDraft;
  sources: { url: string; title: string }[];
  model: string;
  searched: boolean;
};

type Status =
  | { kind: "idle" }
  | { kind: "ok"; message: string; sources: DraftResponse["sources"] }
  | { kind: "error"; message: string };

function Counter({ used, max }: { used: number; max: number }) {
  return (
    <span
      className={used > max ? styles.counterOver : styles.counter}
      aria-label={`${used} of ${max} characters`}
    >
      {used}/{max}
    </span>
  );
}

export function ListingAssistantFields({
  mode,
  initial,
  facts,
}: {
  mode: "create" | "edit";
  initial: ListingDraft;
  facts: ListingFormFacts;
}) {
  const [description, setDescription] = useState(initial.description);
  const [seoTitle, setSeoTitle] = useState(initial.seoTitle);
  const [seoDescription, setSeoDescription] = useState(initial.seoDescription);
  const [tagsText, setTagsText] = useState(formatTagInput(initial.tags));
  const [sourceUrl, setSourceUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const auto = useSyncExternalStore(
    subscribeAutoDraft,
    readAutoDraftPreference,
    () => false,
  );

  const runDraft = async (trigger: "button" | "auto") => {
    const name = facts.name.trim();
    if (!name) {
      setStatus({ kind: "error", message: "Type the product name first." });
      return;
    }
    if (!isSupabaseConfigured()) {
      setStatus({
        kind: "error",
        message: "The assistant needs the shop's database connection.",
      });
      return;
    }
    setBusy(true);
    setStatus({ kind: "idle" });
    try {
      const { data } = await createClient().auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in again to use the assistant.");
      const response = await fetch("/api/listing-assistant", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name,
          brand: facts.brand?.trim() || undefined,
          category: facts.category?.trim() || undefined,
          unit: facts.unit?.trim() || undefined,
          variants: facts.variants
            ?.map((entry) => entry.trim())
            .filter(Boolean),
          notes: notes.trim() || undefined,
          existing_description: description.trim() || undefined,
          source_url: sourceUrl.trim() || undefined,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | DraftResponse
        | { code?: string; message?: string }
        | null;
      if (!response.ok || !payload || !("draft" in payload)) {
        const message =
          payload && "message" in payload && payload.message
            ? payload.message
            : "The draft could not be written just now.";
        throw new Error(message);
      }
      setDescription(payload.draft.description);
      setSeoTitle(payload.draft.seoTitle);
      setSeoDescription(payload.draft.seoDescription);
      setTagsText(formatTagInput(payload.draft.tags));
      const how = payload.searched
        ? "a web search"
        : payload.sources.length
          ? "the link you gave"
          : "your details only";
      setStatus({
        kind: "ok",
        message: `${trigger === "auto" ? "Auto-drafted" : "Drafted"} with ${payload.model} from ${how}. Check every line before saving.`,
        sources: payload.sources,
      });
    } catch (error) {
      setStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "The draft could not be written just now.",
      });
    } finally {
      setBusy(false);
    }
  };

  /* One auto-draft per product name, and only into an empty description.
     The timer resets while the name is still being typed. */
  const autoDraftedFor = useRef<string>("");
  /* The timer below fires with whatever runDraft was current when it went
     off — the latest facts, notes, and link — rather than the closure it was
     scheduled with. */
  const runDraftRef = useRef(runDraft);
  useEffect(() => {
    runDraftRef.current = runDraft;
  });
  const name = facts.name.trim();
  useEffect(() => {
    if (mode !== "create" || !auto || busy) return;
    if (name.length < MIN_NAME_LENGTH || description.trim()) return;
    if (autoDraftedFor.current === name) return;
    const timer = window.setTimeout(() => {
      autoDraftedFor.current = name;
      void runDraftRef.current("auto");
    }, AUTO_DRAFT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [mode, auto, busy, name, description]);

  const tags = normalizeTags(parseTagInput(tagsText));
  const titlePlaceholder = facts.name.trim()
    ? `${facts.name.trim()} — ${facts.unit ?? "pack"}`
    : "Product name first, then brand or size";

  return (
    <section className="form-section">
      <div className="form-section-head">
        <h3>Listing &amp; search</h3>
        <p>
          What shoppers read on the product page, what Google prints for it,
          and the words it is found by. Draft it with AI, then edit anything
          before you save.
        </p>
      </div>

      <div className={styles.assistant}>
        <div className="form-grid form-grid-2">
          <label>
            <span className="field-label">
              Source link <span className="field-optional">optional</span>
            </span>
            <input
              name="aiSourceUrl"
              type="url"
              inputMode="url"
              placeholder="A brand or product page the AI may read"
              value={sourceUrl}
              onChange={(event) => setSourceUrl(event.target.value)}
            />
          </label>
          <label>
            <span className="field-label">
              Extra details for the AI{" "}
              <span className="field-optional">optional</span>
            </span>
            <input
              name="aiNotes"
              placeholder="e.g. 12-piece box, halal, imported from Thailand"
              maxLength={LISTING_LIMITS.notes}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={`button-secondary ${styles.draftButton}`}
            onClick={() => void runDraft("button")}
            disabled={busy}
          >
            {busy ? (
              <Loader2 size={15} className={styles.spin} aria-hidden="true" />
            ) : (
              <Sparkles size={15} aria-hidden="true" />
            )}
            {busy
              ? "Drafting…"
              : description.trim()
                ? "Redraft with AI"
                : "Draft with AI"}
          </button>
          {mode === "create" ? (
            <label className={styles.auto}>
              <input
                type="checkbox"
                checked={auto}
                onChange={(event) =>
                  writeAutoDraftPreference(event.target.checked)
                }
              />
              <span>Auto-draft as soon as I type a product name</span>
            </label>
          ) : null}
        </div>
        {status.kind === "error" ? (
          <p className={styles.error} role="alert">
            {status.message}
          </p>
        ) : null}
        {status.kind === "ok" ? (
          <p className={styles.status} role="status">
            {status.message}
            {status.sources.length ? (
              <>
                {" "}
                Read:{" "}
                {status.sources.map((source, index) => (
                  <span key={source.url}>
                    {index > 0 ? ", " : ""}
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {source.title || source.url}
                    </a>
                  </span>
                ))}
              </>
            ) : null}
          </p>
        ) : null}
      </div>

      <div className="form-grid form-grid-2">
        <label className="form-span-2">
          <span className="field-label">
            Description{" "}
            <Counter
              used={description.length}
              max={LISTING_LIMITS.description}
            />
          </span>
          <textarea
            name="description"
            rows={4}
            maxLength={LISTING_LIMITS.description}
            placeholder="Two to four short sentences: what it is, what it is for, who it suits."
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <small className="field-hint">
            Shown under Overview on the product page.
          </small>
        </label>
        <label>
          <span className="field-label">
            Search title{" "}
            <Counter used={seoTitle.length} max={LISTING_LIMITS.seoTitle} />
          </span>
          <input
            name="seoTitle"
            maxLength={LISTING_LIMITS.seoTitle}
            placeholder={titlePlaceholder}
            value={seoTitle}
            onChange={(event) => setSeoTitle(event.target.value)}
          />
          <small className="field-hint">
            The blue line in Google. “| Adhel Mart” is added automatically.
          </small>
        </label>
        <label>
          <span className="field-label">
            Search description{" "}
            <Counter
              used={seoDescription.length}
              max={LISTING_LIMITS.seoDescription}
            />
          </span>
          <textarea
            name="seoDescription"
            rows={2}
            maxLength={LISTING_LIMITS.seoDescription}
            placeholder="One or two sentences under the title in Google. No prices."
            value={seoDescription}
            onChange={(event) => setSeoDescription(event.target.value)}
          />
        </label>
        <label className="form-span-2">
          <span className="field-label">
            Tags <span className="field-optional">comma-separated</span>
          </span>
          <input
            name="tags"
            placeholder="miniket rice, premium rice, chal, 5 kg"
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
          />
          {tags.length ? (
            <ul className={styles.chips} aria-label="Tags as they will appear">
              {tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          ) : (
            <small className="field-hint">
              Words shoppers search for. Up to {LISTING_LIMITS.tags}; shown on
              the product page and matched by the shop&apos;s search.
            </small>
          )}
        </label>
      </div>
    </section>
  );
}
