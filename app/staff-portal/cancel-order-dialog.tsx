"use client";

/* Asks why an order is being cancelled before it is. The reason and comment
   become the note the customer sees on their account, so the wording here
   is the customer's, not the shop's shorthand. */

import { Ban, X } from "lucide-react";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import {
  buildCancellationNote,
  cancellationCommentMax,
  cancellationReasons,
} from "../../lib/order-cancellation";

type Props = {
  orderNumbers: string[];
  busy: boolean;
  onConfirm: (note: string) => void;
  onClose: () => void;
};

export function CancelOrderDialog({ orderNumbers, busy, onConfirm, onClose }: Props) {
  const [reasonId, setReasonId] = useState(cancellationReasons[0].id);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const count = orderNumbers.length;
  const preview = buildCancellationNote(reasonId, comment);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = buildCancellationNote(reasonId, comment);
    if (result.note === undefined) {
      setError(result.error ?? "Choose a reason for cancelling.");
      return;
    }
    onConfirm(result.note);
  };

  return (
    <div className="admin-modal-layer">
      <button className="admin-modal-backdrop" type="button" onClick={onClose} aria-label="Keep the order" />
      <div className="admin-modal cancel-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button className="modal-close" type="button" onClick={onClose} aria-label="Keep the order">
          <X size={20} />
        </button>
        <header className="modal-heading">
          <span className="modal-icon cancel-dialog-icon">
            <Ban size={20} />
          </span>
          <div className="modal-heading-text">
            <h2 id={titleId}>
              {count === 1 ? `Cancel ${orderNumbers[0]}?` : `Cancel ${count} orders?`}
            </h2>
            <p>
              Reserved stock goes back on the shelf. The customer will see the reason on their
              account.
            </p>
          </div>
        </header>
        <form className="workflow-form-body cancel-dialog-body" onSubmit={submit}>
          <fieldset className="cancel-reason-list">
            <legend className="field-label">Why is it being cancelled?</legend>
            {cancellationReasons.map((reason) => (
              <label key={reason.id} className={`cancel-reason${reasonId === reason.id ? " is-picked" : ""}`}>
                <input
                  type="radio"
                  name="cancel-reason"
                  value={reason.id}
                  checked={reasonId === reason.id}
                  onChange={() => {
                    setReasonId(reason.id);
                    setError(null);
                  }}
                />
                <span>{reason.label}</span>
              </label>
            ))}
          </fieldset>
          <label className="cancel-comment">
            <span className="field-label">
              {reasonId === "other" ? "Tell the customer why" : "Add a comment (optional)"}
            </span>
            <textarea
              value={comment}
              maxLength={cancellationCommentMax}
              rows={3}
              placeholder={
                reasonId === "other"
                  ? "For example: the shop is closed until Monday"
                  : "For example: fresh stock arrives Sunday, order again then"
              }
              onChange={(event) => {
                setComment(event.target.value);
                setError(null);
              }}
            />
            <small className="field-hint">
              {comment.length}/{cancellationCommentMax}
            </small>
          </label>
          {preview.note ? (
            <p className="cancel-preview">
              <strong>The customer will read:</strong> {preview.note}
            </p>
          ) : null}
          {error ? (
            <p className="hero-field-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="hero-save-bar">
            <button type="button" className="table-action" onClick={onClose} disabled={busy}>
              Keep the order
            </button>
            <button type="submit" className="admin-primary-button cancel-dialog-confirm" disabled={busy}>
              {busy ? "Cancelling…" : count === 1 ? "Cancel order" : `Cancel ${count} orders`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
