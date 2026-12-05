"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { StarRating } from "../../star-rating";
import { createClient } from "../../../lib/supabase/client";
import type { SavedProductReviewPayload } from "../../../lib/supabase/database.types";
import {
  canReviewProduct,
  deleteProductReview,
  loadMyProductReview,
  loadProductReviews,
  saveProductReview,
  summarizeReviews,
  type ProductReview,
} from "../../../lib/supabase/reviews";

/* The table refuses a body longer than this, so the shopper is stopped here
   rather than by a round trip that comes back rejected. */
const BODY_LIMIT = 1200;

function formatReviewDate(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ProductReviews({ productId }: { productId: string }) {
  /* Null until the public list has been read. Reviews are an addition to the
     product page, so an unconfigured or unreachable Supabase drops the whole
     section rather than putting an error block where the product should be. */
  const [reviews, setReviews] = useState<ProductReview[] | null>(null);
  /* Unknown until the database answers, and neither the form nor the gate is
     shown on a guess. */
  const [canReview, setCanReview] = useState<boolean | null>(null);
  /* The shopper's own review, read from the database rather than remembered
     from a save, so returning to the page days later still opens the form on
     what they already said. Null also covers a signed-out session. */
  const [myReview, setMyReview] = useState<SavedProductReviewPayload | null>(
    null,
  );
  const [formOpen, setFormOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let client: ReturnType<typeof createClient>;
    try {
      client = createClient();
    } catch {
      return;
    }

    void loadProductReviews(client, productId)
      .then((list) => {
        if (active) setReviews(list);
      })
      .catch(() => {});

    /* Asked alongside the list, never before it: what other shoppers said is
       public, and must not wait on questions about this one. The two shopper
       answers land together, so the form can never be opened on a permission
       that arrived ahead of the review it should be filled with. */
    void Promise.all([
      canReviewProduct(client, productId),
      loadMyProductReview(client, productId),
    ])
      .then(([allowed, mine]) => {
        if (!active) return;
        setCanReview(allowed);
        setMyReview(mine);
      })
      .catch(() => {
        if (active) setCanReview(false);
      });

    return () => {
      active = false;
    };
  }, [productId]);

  const summary = useMemo(() => summarizeReviews(reviews ?? []), [reviews]);

  if (!reviews) return null;

  /* The list and the shopper's own review are re-read together: the average
     under the heading is computed from the list, and the form is filled from
     the review, so a write is only finished once both agree with it. */
  const refresh = async (client: ReturnType<typeof createClient>) => {
    const [list, mine] = await Promise.all([
      loadProductReviews(client, productId),
      loadMyProductReview(client, productId),
    ]);
    setReviews(list);
    setMyReview(mine);
  };

  /* Seeded on every open rather than held in sync, so the form always starts
     from what the database has and a cancelled edit is simply forgotten. */
  const openForm = () => {
    setRating(myReview?.rating ?? 0);
    setBody(myReview?.body ?? "");
    setFormError(null);
    setFormOpen(true);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (rating < 1) {
      setFormError("Choose a star rating first.");
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const client = createClient();
      await saveProductReview(client, productId, rating, body);
      await refresh(client);
      setFormOpen(false);
    } catch (error) {
      /* The database says exactly why it refused the write — a generic line
         here would throw that reason away. */
      setFormError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Remove your review of this product?")) return;
    setBusy(true);
    setFormError(null);
    try {
      const client = createClient();
      await deleteProductReview(client, productId);
      await refresh(client);
      setFormOpen(false);
    } catch (error) {
      setFormError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pdp-reviews">
      <div className="pdp-reviews-head">
        <h2>Customer reviews</h2>
        {canReview ? (
          <button
            type="button"
            className="button button-secondary"
            onClick={openForm}
          >
            {myReview ? "Edit your review" : "Write a review"}
          </button>
        ) : null}
      </div>

      {summary.count > 0 ? (
        <div className="review-summary">
          <div className="review-score">
            {/* "4" and "4.3", the same way StarRating speaks the average, so
                the printed number and the spoken label never disagree. */}
            <strong>{summary.average.toFixed(1).replace(/\.0$/, "")}</strong>
            <StarRating value={summary.average} size={18} />
            <small>
              {summary.count} {summary.count === 1 ? "review" : "reviews"}
            </small>
          </div>
          <div className="review-histogram">
            {[5, 4, 3, 2, 1].map((star) => {
              const count = summary.histogram[star - 1];
              return (
                <div className="review-bar" key={star}>
                  <span>{star}</span>
                  <span className="review-bar-track">
                    <span
                      className="review-bar-fill"
                      style={{
                        width: `${Math.round((count / summary.count) * 100)}%`,
                      }}
                    />
                  </span>
                  <em>{count}</em>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {canReview && formOpen ? (
        <form className="review-form" onSubmit={submit}>
          {/* A label forwards a click on its text to the first control inside
              it, which here would silently pick one star. */}
          <label
            className="review-form-stars"
            onClick={(event) => event.preventDefault()}
          >
            Your rating
            <StarRating
              value={rating}
              size={26}
              interactive
              onChange={setRating}
            />
          </label>
          <textarea
            className="review-form-body"
            aria-label="Your review"
            placeholder="What was it like? (optional)"
            rows={4}
            maxLength={BODY_LIMIT}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="review-form-actions">
            <button
              className="button button-primary"
              type="submit"
              disabled={busy}
            >
              {busy ? "Saving…" : myReview ? "Update review" : "Post review"}
            </button>
            <button
              className="button button-secondary"
              type="button"
              disabled={busy}
              onClick={() => setFormOpen(false)}
            >
              Cancel
            </button>
            {myReview ? (
              <button
                className="button button-secondary"
                type="button"
                disabled={busy}
                onClick={() => void remove()}
              >
                Remove review
              </button>
            ) : null}
          </div>
          {formError ? (
            <p className="review-form-error" role="alert">
              {formError}
            </p>
          ) : null}
        </form>
      ) : null}

      {canReview === false ? (
        <p className="review-gate">
          Only shoppers who have received this product can review it.
        </p>
      ) : null}

      {reviews.length ? (
        <ul className="review-list">
          {reviews.map((entry) => (
            <li className="review-item" key={entry.id}>
              <div className="review-item-head">
                <strong>{entry.author ?? "Adhel shopper"}</strong>
                <StarRating value={entry.rating} size={14} />
                <time dateTime={entry.createdAt}>
                  {formatReviewDate(entry.createdAt)}
                </time>
              </div>
              {entry.body ? <p>{entry.body}</p> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="review-empty">
          No reviews yet. Once you have received this product, you can be the
          first to review it.
        </p>
      )}
    </section>
  );
}
