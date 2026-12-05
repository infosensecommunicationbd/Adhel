"use client";

import { Check, Loader2, Sparkles, Square } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import { isSupabaseConfigured } from "../../lib/supabase/env";
import { setProductListing } from "../../lib/supabase/admin";
import {
  LISTING_LIMITS,
  formatTagInput,
  normalizeTags,
  parseTagInput,
  type ListingDraft,
} from "../../lib/listing/format";
import type { DataState, InventoryItem } from "./admin-data";
import styles from "./listing-bulk-section.module.css";

/* Settings > AI listings: the listing assistant run across the catalog.

   The shop already has products with a line or two of copy, or none. This
   page walks through them one at a time, asks the same model the product
   form uses to write the description, search title, search description, and
   tags from what the record already says, and shows every draft for review.
   Nothing reaches the storefront until Apply is pressed — the assistant
   drafts, a person publishes. Drafts run one after another because the
   model host answers one request at a time; a hundred at once would only
   queue there. */

type Scope = "missing" | "incomplete" | "all";

type ListingProduct = {
  productId: string;
  name: string;
  brand: string;
  category: string;
  unit: string;
  variants: string[];
  published: boolean;
  current: ListingDraft;
};

type DraftState =
  | { status: "drafting" }
  | { status: "ready"; draft: ListingDraft; model: string }
  | { status: "applied"; draft: ListingDraft }
  | { status: "error"; message: string };

type Props = {
  inventory: InventoryItem[];
  dataState: DataState;
  onToast: (message: string) => void;
  /* Reloads the workspace so the product table shows what was applied. */
  onSaved: () => Promise<void> | void;
};

function groupProducts(inventory: InventoryItem[]): ListingProduct[] {
  const byProduct = new Map<string, ListingProduct>();
  for (const item of inventory) {
    const existing = byProduct.get(item.productId);
    if (existing) {
      if (!existing.variants.includes(item.variant)) {
        existing.variants.push(item.variant);
      }
      continue;
    }
    byProduct.set(item.productId, {
      productId: item.productId,
      name: item.product,
      brand: item.brand,
      category: item.category === "Uncategorised" ? "" : item.category,
      unit: item.unitName,
      variants: [item.variant],
      published: item.published,
      current: {
        description: item.description,
        seoTitle: item.seoTitle,
        seoDescription: item.seoDescription,
        tags: item.tags,
      },
    });
  }
  return [...byProduct.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function isComplete(listing: ListingDraft): boolean {
  return Boolean(
    listing.description.trim() &&
      listing.seoTitle.trim() &&
      listing.seoDescription.trim() &&
      listing.tags.length,
  );
}

function inScope(product: ListingProduct, scope: Scope): boolean {
  if (scope === "all") return true;
  if (scope === "missing") return !product.current.description.trim();
  return !isComplete(product.current);
}

async function requestDraft(
  product: ListingProduct,
  token: string,
): Promise<{ draft: ListingDraft; model: string }> {
  const response = await fetch("/api/listing-assistant", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      name: product.name,
      brand: product.brand || undefined,
      category: product.category || undefined,
      unit: product.unit || undefined,
      variants: product.variants,
      existing_description: product.current.description || undefined,
    }),
  });
  const payload = (await response.json().catch(() => null)) as
    | { draft: ListingDraft; model: string }
    | { message?: string }
    | null;
  if (!response.ok || !payload || !("draft" in payload)) {
    throw new Error(
      (payload && "message" in payload && payload.message) ||
        "The draft could not be written just now.",
    );
  }
  return { draft: payload.draft, model: payload.model };
}

export function ListingBulkSection({
  inventory,
  dataState,
  onToast,
  onSaved,
}: Props) {
  const [scope, setScope] = useState<Scope>("missing");
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [running, setRunning] = useState(false);
  const [applyingAll, setApplyingAll] = useState(false);
  const stopRequested = useRef(false);

  const products = useMemo(() => groupProducts(inventory), [inventory]);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter(
      (product) =>
        inScope(product, scope) &&
        (!needle ||
          `${product.name} ${product.brand} ${product.category}`
            .toLowerCase()
            .includes(needle)),
    );
  }, [products, scope, query]);

  const live = dataState === "live" && isSupabaseConfigured();
  const pending = shown.filter((product) => {
    const state = drafts[product.productId];
    return !state || state.status === "error";
  });
  const ready = shown.filter(
    (product) => drafts[product.productId]?.status === "ready",
  );

  const setDraft = (productId: string, state: DraftState) =>
    setDrafts((current) => ({ ...current, [productId]: state }));

  const updateDraft = (productId: string, patch: Partial<ListingDraft>) =>
    setDrafts((current) => {
      const state = current[productId];
      if (!state || state.status !== "ready") return current;
      return {
        ...current,
        [productId]: { ...state, draft: { ...state.draft, ...patch } },
      };
    });

  const draftAll = async () => {
    if (!live || running) return;
    const { data } = await createClient().auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      onToast("Sign in again to use the listing assistant.");
      return;
    }
    stopRequested.current = false;
    setRunning(true);
    let written = 0;
    let failed = 0;
    for (const product of pending) {
      if (stopRequested.current) break;
      setDraft(product.productId, { status: "drafting" });
      try {
        const result = await requestDraft(product, token);
        setDraft(product.productId, { status: "ready", ...result });
        written += 1;
      } catch (error) {
        failed += 1;
        const message =
          error instanceof Error ? error.message : "The draft failed.";
        setDraft(product.productId, { status: "error", message });
        /* A host that is down fails the same way for every product; one
           report is enough, and the loop stops rather than logging fifty. */
        if (/not configured|could not be reached|rejected/i.test(message)) {
          onToast(message);
          break;
        }
      }
    }
    setRunning(false);
    if (written || failed) {
      onToast(
        `${written} draft${written === 1 ? "" : "s"} ready to review${failed ? `, ${failed} failed` : ""}.`,
      );
    }
  };

  const applyOne = async (product: ListingProduct, refresh = true) => {
    const state = drafts[product.productId];
    if (!state || state.status !== "ready") return false;
    const draft: ListingDraft = {
      description: state.draft.description.trim(),
      seoTitle: state.draft.seoTitle.trim(),
      seoDescription: state.draft.seoDescription.trim(),
      tags: normalizeTags(state.draft.tags),
    };
    try {
      await setProductListing(createClient(), product.productId, draft);
      setDraft(product.productId, { status: "applied", draft });
      if (refresh) {
        onToast(`${product.name} updated on the website.`);
        await onSaved();
      }
      return true;
    } catch (error) {
      onToast(
        error instanceof Error ? error.message : "The listing was not saved.",
      );
      return false;
    }
  };

  const applyAll = async () => {
    if (!ready.length || applyingAll) return;
    setApplyingAll(true);
    let saved = 0;
    for (const product of ready) {
      if (await applyOne(product, false)) saved += 1;
    }
    setApplyingAll(false);
    onToast(`${saved} listing${saved === 1 ? "" : "s"} updated on the website.`);
    await onSaved();
  };

  return (
    <>
      <section className="admin-card">
        <div className="inventory-heading">
          <div>
            <h2>AI listings</h2>
            <p className="form-note">
              Turn a line of copy into a full listing: a description, the title
              and description Google prints, and search tags — written by the
              same model as the website chat, from what each product record
              already says. Review every draft, then apply.
            </p>
          </div>
        </div>
        {!live ? (
          <p className="form-note">
            Listings can only be drafted and applied against the live store.
          </p>
        ) : null}
        <div className={styles.toolbar}>
          <label>
            <span className="field-label">Which products</span>
            <select
              value={scope}
              onChange={(event) => setScope(event.target.value as Scope)}
              disabled={running}
            >
              <option value="missing">Without a description</option>
              <option value="incomplete">Missing any listing field</option>
              <option value="all">All products (redraft everything)</option>
            </select>
          </label>
          <label className={styles.grow}>
            <span className="field-label">Find</span>
            <input
              type="search"
              placeholder="Product, brand, or category"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className={styles.actions}>
            {running ? (
              <button
                type="button"
                className="table-action"
                onClick={() => {
                  stopRequested.current = true;
                }}
              >
                <Square size={14} aria-hidden="true" /> Stop after this one
              </button>
            ) : (
              <button
                type="button"
                className="admin-primary-button"
                disabled={!live || !pending.length}
                onClick={() => void draftAll()}
              >
                <Sparkles size={15} aria-hidden="true" /> Draft{" "}
                {pending.length} product{pending.length === 1 ? "" : "s"}
              </button>
            )}
            <button
              type="button"
              className="admin-primary-button"
              disabled={!live || !ready.length || applyingAll || running}
              onClick={() => void applyAll()}
            >
              {applyingAll ? (
                <Loader2 size={15} className={styles.spin} aria-hidden="true" />
              ) : (
                <Check size={15} aria-hidden="true" />
              )}{" "}
              Apply {ready.length} ready
            </button>
          </div>
        </div>
        <p className={styles.summary}>
          {shown.length} of {products.length} products shown
          {scope === "all"
            ? ". Redrafting keeps the facts in the current copy and rewrites the rest."
            : "."}
        </p>
      </section>

      <section className="admin-card">
        {!shown.length ? (
          <div className="admin-empty-state">
            {products.length
              ? "Nothing to draft here — every product shown already has this."
              : "Loading products…"}
          </div>
        ) : (
          <ul className={styles.list}>
            {shown.map((product) => {
              const state = drafts[product.productId];
              return (
                <li key={product.productId} className={styles.row}>
                  <div className={styles.head}>
                    <div>
                      <strong>{product.name}</strong>
                      <small>
                        {[product.brand, product.category, product.variants.join(" · ")]
                          .filter(Boolean)
                          .join(" · ")}
                        {product.published ? "" : " · hidden from the website"}
                      </small>
                    </div>
                    <span
                      className={
                        state?.status === "applied"
                          ? styles.badgeApplied
                          : state?.status === "error"
                            ? styles.badgeError
                            : styles.badge
                      }
                    >
                      {!state
                        ? product.current.description
                          ? "Has copy"
                          : "No description"
                        : state.status === "drafting"
                          ? "Drafting…"
                          : state.status === "ready"
                            ? `Draft ready · ${state.model}`
                            : state.status === "applied"
                              ? "Applied"
                              : "Failed"}
                    </span>
                  </div>

                  {product.current.description ? (
                    <p className={styles.current}>
                      <span>Now:</span> {product.current.description}
                    </p>
                  ) : null}

                  {state?.status === "error" ? (
                    <p className={styles.error}>{state.message}</p>
                  ) : null}

                  {state?.status === "ready" ? (
                    <div className={styles.draft}>
                      <label>
                        <span className="field-label">
                          Description{" "}
                          <span className={styles.counter}>
                            {state.draft.description.length}/
                            {LISTING_LIMITS.description}
                          </span>
                        </span>
                        <textarea
                          rows={4}
                          maxLength={LISTING_LIMITS.description}
                          value={state.draft.description}
                          onChange={(event) =>
                            updateDraft(product.productId, {
                              description: event.target.value,
                            })
                          }
                        />
                      </label>
                      <div className={styles.grid}>
                        <label>
                          <span className="field-label">
                            Search title{" "}
                            <span className={styles.counter}>
                              {state.draft.seoTitle.length}/
                              {LISTING_LIMITS.seoTitle}
                            </span>
                          </span>
                          <input
                            maxLength={LISTING_LIMITS.seoTitle}
                            value={state.draft.seoTitle}
                            onChange={(event) =>
                              updateDraft(product.productId, {
                                seoTitle: event.target.value,
                              })
                            }
                          />
                        </label>
                        <label>
                          <span className="field-label">
                            Search description{" "}
                            <span className={styles.counter}>
                              {state.draft.seoDescription.length}/
                              {LISTING_LIMITS.seoDescription}
                            </span>
                          </span>
                          <textarea
                            rows={2}
                            maxLength={LISTING_LIMITS.seoDescription}
                            value={state.draft.seoDescription}
                            onChange={(event) =>
                              updateDraft(product.productId, {
                                seoDescription: event.target.value,
                              })
                            }
                          />
                        </label>
                      </div>
                      <label>
                        <span className="field-label">Tags</span>
                        <input
                          value={formatTagInput(state.draft.tags)}
                          onChange={(event) =>
                            updateDraft(product.productId, {
                              tags: parseTagInput(event.target.value),
                            })
                          }
                        />
                      </label>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className="table-action"
                          disabled={running || applyingAll}
                          onClick={() =>
                            setDrafts((current) => {
                              const next = { ...current };
                              delete next[product.productId];
                              return next;
                            })
                          }
                        >
                          Discard
                        </button>
                        <button
                          type="button"
                          className="admin-primary-button"
                          disabled={!live || applyingAll}
                          onClick={() => void applyOne(product)}
                        >
                          <Check size={14} aria-hidden="true" /> Apply to website
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {state?.status === "applied" ? (
                    <p className={styles.applied}>{state.draft.description}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}