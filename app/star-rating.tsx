"use client";

import { Star } from "lucide-react";

/* One star vocabulary for the whole shop: the card line, the sidebar filter
   rows, the review summary, and the picker inside the review form. */

const STARS = [1, 2, 3, 4, 5] as const;

/* How much of star n the average covers. 4.3 paints three tenths of the fifth
   star, because rounding it on or off would report a rating nobody gave. */
function fillPercent(value: number, star: number): number {
  const covered = value - (star - 1);
  if (covered >= 1) return 100;
  if (covered <= 0) return 0;
  return Math.round(covered * 100);
}

/* "4" and "4.3", never "4.0", so the spoken label and the printed average
   read the same way. */
function formatRating(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "");
}

/* An outline star with a clipped copy of the filled one laid over it. The clip
   is a width, so a fraction of a star really is that fraction of it. */
function StarFace({ percent, size }: { percent: number; size: number }) {
  return (
    <span className="star-rating-track" style={{ width: size, height: size }}>
      <Star size={size} strokeWidth={1.5} aria-hidden="true" />
      {percent > 0 ? (
        <span className="star-rating-fill" style={{ width: `${percent}%` }}>
          <Star size={size} strokeWidth={1.5} aria-hidden="true" />
        </span>
      ) : null}
    </span>
  );
}

export function StarRating({
  value,
  count,
  size = 14,
  showValue,
  interactive,
  onChange,
}: {
  /* 0 to 5, and fractional averages are kept as they are. */
  value: number;
  /* Number of reviews behind the average, when there is one to report. */
  count?: number;
  size?: number;
  showValue?: boolean;
  /* Turns the row into a rating picker instead of a readout. */
  interactive?: boolean;
  onChange?: (value: number) => void;
}) {
  const rating = Math.min(5, Math.max(0, Number.isFinite(value) ? value : 0));

  const trailing = (
    <>
      {showValue ? (
        <span className="star-rating-value">{formatRating(rating)}</span>
      ) : null}
      {count === undefined ? null : (
        <span className="star-rating-count">({count})</span>
      )}
    </>
  );

  if (interactive) {
    const picked = Math.round(rating);
    return (
      <span
        className="star-rating star-rating-input"
        role="radiogroup"
        aria-label="Rating"
      >
        {STARS.map((star) => (
          <button
            /* A real button, so Enter and Space fire it and Tab reaches every
               star; role="radio" is only here to make aria-checked count. */
            type="button"
            key={star}
            role="radio"
            aria-checked={picked === star}
            aria-label={`${star} star${star === 1 ? "" : "s"}`}
            onClick={() => onChange?.(star)}
          >
            <StarFace percent={fillPercent(rating, star)} size={size} />
          </button>
        ))}
        {trailing}
      </span>
    );
  }

  /* One element for a screen reader rather than five nameless glyphs. */
  return (
    <span
      className="star-rating"
      role="img"
      aria-label={`Rated ${formatRating(rating)} out of 5${
        count === undefined
          ? ""
          : ` from ${count} review${count === 1 ? "" : "s"}`
      }`}
    >
      {STARS.map((star) => (
        <StarFace key={star} percent={fillPercent(rating, star)} size={size} />
      ))}
      {trailing}
    </span>
  );
}
