"use client";

/* Settings > Coupons: the codes a shopper can type at checkout, each a flat
   amount or a percentage off, with an optional window, minimum basket, use
   limit, maximum discount, and a first-order-only switch. What is saved here is what public.place_order applies, so the
   list below is the whole truth about what a code will do. */

import { Pencil, Plus, Save, Ticket, Trash2, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "../../lib/supabase/client";
import { formatBdt } from "../../lib/commerce-totals";
import {
  couponDiscount,
  couponStatus,
  createCoupon,
  deleteCoupon,
  formatCouponBenefit,
  formatCouponBenefitPhrase,
  formatCouponOfferLine,
  formatCouponRules,
  listCoupons,
  normalizeCouponCode,
  updateCoupon,
  validateCouponInput,
  type Coupon,
  type CouponErrors,
  type CouponInput,
  type CouponKind,
} from "../../lib/supabase/coupons";
import type { DataState } from "./admin-data";
import { fromLocalInput, toLocalInput } from "./promo-popup-section";

type Props = {
  dataState: DataState;
  onToast: (message: string) => void;
};

/* Kept as strings while the manager types: a controlled number input that
   reparses on every keystroke fights anyone clearing a field to retype it. */
type Draft = {
  code: string;
  kind: CouponKind;
  value: string;
  minSubtotal: string;
  startsAt: string;
  endsAt: string;
  maxUses: string;
  note: string;
  isActive: boolean;
  firstOrderOnly: boolean;
  maxDiscount: string;
};

const emptyDraft: Draft = {
  code: "",
  kind: "percent",
  value: "",
  minSubtotal: "0",
  startsAt: "",
  endsAt: "",
  maxUses: "",
  note: "",
  isActive: true,
  firstOrderOnly: false,
  maxDiscount: "",
};

function toDraft(coupon: Coupon): Draft {
  return {
    code: coupon.code,
    kind: coupon.kind,
    value: String(coupon.value),
    minSubtotal: String(coupon.minSubtotal),
    startsAt: toLocalInput(coupon.startsAt),
    endsAt: toLocalInput(coupon.endsAt),
    maxUses: coupon.maxUses === null ? "" : String(coupon.maxUses),
    note: coupon.note,
    isActive: coupon.isActive,
    firstOrderOnly: coupon.firstOrderOnly,
    maxDiscount: coupon.maxDiscount === null ? "" : String(coupon.maxDiscount),
  };
}

function toInput(draft: Draft): CouponInput {
  const number = (value: string) => (value.trim() ? Number(value) : Number.NaN);
  return {
    code: normalizeCouponCode(draft.code),
    kind: draft.kind,
    value: number(draft.value),
    minSubtotal: draft.minSubtotal.trim() ? Number(draft.minSubtotal) : 0,
    startsAt: fromLocalInput(draft.startsAt),
    endsAt: fromLocalInput(draft.endsAt),
    maxUses: draft.maxUses.trim() ? Number(draft.maxUses) : null,
    note: draft.note,
    isActive: draft.isActive,
    firstOrderOnly: draft.firstOrderOnly,
    maxDiscount:
      draft.maxDiscount.trim() && draft.kind === "percent"
        ? Number(draft.maxDiscount)
        : null,
  };
}

function describeValue(
  coupon: Pick<Coupon, "kind" | "value" | "maxDiscount" | "firstOrderOnly">,
): string {
  return formatCouponBenefit(coupon);
}

const statusLabel: Record<ReturnType<typeof couponStatus>, string> = {
  ok: "Active",
  inactive: "Off",
  not_started: "Scheduled",
  expired: "Expired",
  exhausted: "Used up",
  not_first_order: "Active",
  not_found: "Off",
  min_subtotal: "Active",
};

export function CouponsSection({ dataState, onToast }: Props) {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [errors, setErrors] = useState<CouponErrors>({});
  const [saving, setSaving] = useState(false);

  /* The clock the status pills read, kept in state so a render is pure and
     a coupon that expires while the page is open changes pill on its own. */
  const [now, setNow] = useState(() => Date.now());

  const loading = dataState === "live" && !loaded;
  const busy = loading || saving;
  const previewCap =
    draft.kind === "percent" && Number(draft.maxDiscount) > 0
      ? Number(draft.maxDiscount)
      : null;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    void (async () => {
      try {
        const rows = await listCoupons(createClient());
        if (active) setCoupons(rows);
      } catch {
        if (active) onToast("The coupons could not be read.");
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [dataState, onToast]);

  const startNew = () => {
    setEditingId(null);
    setDraft(emptyDraft);
    setErrors({});
    setFormOpen(true);
  };

  const startEdit = (coupon: Coupon) => {
    setEditingId(coupon.id);
    setDraft(toDraft(coupon));
    setErrors({});
    setFormOpen(true);
  };

  const cancel = () => {
    setFormOpen(false);
    setEditingId(null);
    setDraft(emptyDraft);
    setErrors({});
  };

  const set = (changes: Partial<Draft>, errorKey?: keyof CouponErrors) => {
    setDraft((current) => ({ ...current, ...changes }));
    if (errorKey) {
      setErrors((current) => {
        if (!(errorKey in current)) return current;
        const next = { ...current };
        delete next[errorKey];
        return next;
      });
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (dataState !== "live") {
      onToast("Connect to the live store before changing coupons.");
      return;
    }
    const input = toInput(draft);
    const problems = validateCouponInput(input);
    if (Object.keys(problems).length) {
      setErrors(problems);
      return;
    }
    setSaving(true);
    try {
      const client = createClient();
      const saved = editingId
        ? await updateCoupon(client, editingId, input)
        : await createCoupon(client, input);
      setCoupons((current) =>
        editingId
          ? current.map((row) => (row.id === saved.id ? saved : row))
          : [saved, ...current],
      );
      onToast(editingId ? `Coupon ${saved.code} updated.` : `Coupon ${saved.code} created.`);
      cancel();
    } catch (error: unknown) {
      onToast(error instanceof Error ? error.message : "The coupon could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (coupon: Coupon) => {
    if (!window.confirm(`Delete coupon ${coupon.code}? Shoppers will no longer be able to use it.`)) {
      return;
    }
    setSaving(true);
    try {
      await deleteCoupon(createClient(), coupon.id);
      setCoupons((current) => current.filter((row) => row.id !== coupon.id));
      if (editingId === coupon.id) cancel();
      onToast(`Coupon ${coupon.code} deleted.`);
    } catch (error: unknown) {
      onToast(error instanceof Error ? error.message : "The coupon could not be deleted.");
    } finally {
      setSaving(false);
    }
  };

  const field = (
    label: string,
    key: keyof Draft & keyof CouponErrors,
    options: { type?: string; hint?: string; placeholder?: string; step?: string; min?: string } = {},
  ) => (
    <label>
      <span className="field-label">{label}</span>
      <input
        type={options.type ?? "text"}
        value={String(draft[key])}
        placeholder={options.placeholder}
        step={options.step}
        min={options.min}
        disabled={busy}
        aria-invalid={errors[key] ? true : undefined}
        onChange={(event) => set({ [key]: event.target.value } as Partial<Draft>, key)}
      />
      {options.hint ? <small className="field-hint">{options.hint}</small> : null}
      {errors[key] ? <small className="hero-field-error">{errors[key]}</small> : null}
    </label>
  );

  return (
    <div className="hero-admin homepage-content-editor promo-editor" aria-label="Coupons">
      <section className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Coupons</h2>
          {!formOpen ? (
            <button type="button" className="admin-primary-button" disabled={busy || dataState !== "live"} onClick={startNew}>
              <Plus size={15} aria-hidden="true" /> New coupon
            </button>
          ) : null}
        </div>
        <p className="form-note">
          A shopper types a code at checkout and the discount comes off the
          basket. A percentage is capped at 100%; a flat amount never takes
          off more than the basket. Delivery is charged on the basket before
          the discount, so a coupon never changes the delivery charge.
          To advertise a code, put it on the pop-up offer.
        </p>
        {dataState !== "live" ? (
          <p className="form-note">Coupons can only be changed against the live store.</p>
        ) : null}

        {formOpen ? (
          <form className="coupon-form" onSubmit={(event) => void handleSubmit(event)}>
            <div className="form-grid form-grid-2">
              {field("Code", "code", { placeholder: "EID10", hint: "Letters, numbers, - and _. Shoppers can type it in any case." })}
              <label>
                <span className="field-label">Discount type</span>
                <select
                  value={draft.kind}
                  disabled={busy}
                  onChange={(event) => set({ kind: event.target.value as CouponKind }, "value")}
                >
                  <option value="percent">Percentage off</option>
                  <option value="flat">Flat amount off</option>
                </select>
              </label>
              {field(draft.kind === "percent" ? "Percent off" : "Amount off (৳)", "value", {
                type: "number",
                step: "0.01",
                min: "0",
                placeholder: draft.kind === "percent" ? "10" : "100",
                hint: draft.kind === "percent" ? "Between 0 and 100." : "Never more than the basket itself.",
              })}
              {draft.kind === "percent"
                ? field("Maximum discount (৳)", "maxDiscount", {
                    type: "number",
                    step: "0.01",
                    min: "0",
                    placeholder: "50",
                    hint: "Caps what the percentage can take off, e.g. 10% capped at ৳50. Leave empty for no cap.",
                  })
                : null}
              {field("Minimum basket (৳)", "minSubtotal", {
                type: "number",
                step: "0.01",
                min: "0",
                hint: "0 for no minimum.",
              })}
              {field("Starts", "startsAt", { type: "datetime-local", hint: "Leave empty to start right away." })}
              {field("Ends", "endsAt", { type: "datetime-local", hint: "Leave empty for no end. Times are in your local time." })}
              {field("Use limit", "maxUses", { type: "number", step: "1", min: "1", hint: "How many orders may use it in total. Leave empty for no limit." })}
              {field("Note for staff", "note", { placeholder: "Optional, e.g. Eid campaign" })}
            </div>
            <label className="content-block-toggle">
              <input
                type="checkbox"
                checked={draft.firstOrderOnly}
                disabled={busy}
                onChange={(event) => set({ firstOrderOnly: event.target.checked })}
              />
              First order only (the customer&apos;s phone number and account must have no earlier order that was not cancelled)
            </label>
            <label className="content-block-toggle">
              <input
                type="checkbox"
                checked={draft.isActive}
                disabled={busy}
                onChange={(event) => set({ isActive: event.target.checked })}
              />
              Coupon is on
            </label>
            <p className="form-note coupon-shopper-preview" aria-live="polite">
              {Number(draft.value) > 0 ? (
                <>
                  Shoppers will see:{" "}
                  <strong>
                    {draft.code.trim()
                      ? formatCouponOfferLine({
                          code: normalizeCouponCode(draft.code) || draft.code.trim().toUpperCase(),
                          kind: draft.kind,
                          value: Number(draft.value),
                          firstOrderOnly: draft.firstOrderOnly,
                          maxDiscount: previewCap,
                        })
                      : formatCouponBenefitPhrase({
                          kind: draft.kind,
                          value: Number(draft.value),
                          firstOrderOnly: draft.firstOrderOnly,
                          maxDiscount: previewCap,
                        })}
                  </strong>
                  {(() => {
                    const rules = formatCouponRules({
                      minSubtotal: draft.minSubtotal.trim() ? Number(draft.minSubtotal) : 0,
                      endsAt: fromLocalInput(draft.endsAt),
                    });
                    return rules ? <> · {rules}</> : null;
                  })()}
                  . Change the discount type or value above to update this — no deploy needed.
                  {(() => {
                    const value = Number(draft.value);
                    return (
                      <>
                        {" "}Example: a {formatBdt(1000)} basket gets{" "}
                        <strong>
                          {formatBdt(
                            couponDiscount(
                              { kind: draft.kind, value, maxDiscount: previewCap },
                              1000,
                            ),
                          )}
                        </strong>{" "}off and a {formatBdt(200)} basket gets{" "}
                        <strong>
                          {formatBdt(
                            couponDiscount(
                              { kind: draft.kind, value, maxDiscount: previewCap },
                              200,
                            ),
                          )}
                        </strong>
                        .
                      </>
                    );
                  })()}
                </>
              ) : (
                <>Enter a discount value to preview what shoppers will see on Hot deals and the pop-up.</>
              )}
            </p>
            <div className="hero-save-bar">
              <button type="button" className="table-action" disabled={busy} onClick={cancel}>
                <X size={14} /> Cancel
              </button>
              <button type="submit" className="admin-primary-button" disabled={busy || dataState !== "live"}>
                <Save size={15} aria-hidden="true" />
                {saving ? "Saving…" : editingId ? "Save changes" : "Create coupon"}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="admin-card">
        <div className="inventory-heading">
          <h2>All coupons</h2>
        </div>
        {loading ? (
          <div className="admin-empty-state">Loading coupons…</div>
        ) : !coupons.length ? (
          <div className="admin-empty-state">No coupons yet. Create one to give shoppers a code.</div>
        ) : (
          <ul className="coupon-list">
            {coupons.map((coupon) => {
              const status = couponStatus(coupon, now, null);
              return (
                <li key={coupon.id} className="coupon-row">
                  <span className="coupon-row-icon"><Ticket size={18} aria-hidden="true" /></span>
                  <div className="coupon-row-main">
                    <div className="coupon-row-head">
                      <code>{coupon.code}</code>
                      <strong>{describeValue(coupon)}</strong>
                      <span className={`coupon-status coupon-status-${status}`}>{statusLabel[status]}</span>
                    </div>
                    <small>
                      {coupon.firstOrderOnly ? "First order only · " : ""}
                      {coupon.minSubtotal > 0 ? `Min. basket ${formatBdt(coupon.minSubtotal)} · ` : ""}
                      {coupon.startsAt ? `From ${new Date(coupon.startsAt).toLocaleString()} · ` : ""}
                      {coupon.endsAt ? `Until ${new Date(coupon.endsAt).toLocaleString()} · ` : "No end · "}
                      Used {coupon.timesUsed}{coupon.maxUses !== null ? ` of ${coupon.maxUses}` : ""}
                      {coupon.note ? ` · ${coupon.note}` : ""}
                    </small>
                  </div>
                  <div className="hero-upload-actions">
                    <button type="button" className="table-action" disabled={busy} onClick={() => startEdit(coupon)}>
                      <Pencil size={14} /> Edit
                    </button>
                    <button type="button" className="table-action hero-danger" disabled={busy} onClick={() => void handleDelete(coupon)}>
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
