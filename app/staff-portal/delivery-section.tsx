"use client";

/* Settings > Delivery: what delivery costs, whether a large enough basket is
   delivered free, and the basket size that earns it.

   None of this is decoration. place_order charges against the same row this
   screen writes, so whatever is saved here is what a shopper is billed — which
   is why the preview below spells the rule out in the words the storefront
   uses, rather than leaving the manager to infer it from the fields. The free
   delivery switch is off: while it stays off the threshold decides nothing and
   no storefront page mentions it. */

import { Save, Truck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  defaultDeliverySettings,
  formatBdt,
  type DeliverySettings,
} from "../../lib/commerce-totals";
import {
  loadDeliverySettings,
  saveDeliverySettings,
} from "../../lib/supabase/delivery-settings";
import { createClient } from "../../lib/supabase/client";
import type { DataState } from "./admin-data";

type DeliverySectionProps = {
  dataState: DataState;
  onToast: (message: string) => void;
};

/* Kept as strings while the manager types: a controlled number input that
   reparses on every keystroke fights anyone clearing a field to retype it. */
type DraftSettings = {
  deliveryFee: string;
  freeDeliveryThreshold: string;
  freeDeliveryEnabled: boolean;
};

function toDraft(settings: DeliverySettings): DraftSettings {
  return {
    deliveryFee: String(settings.deliveryFee),
    freeDeliveryThreshold: String(settings.freeDeliveryThreshold),
    freeDeliveryEnabled: settings.freeDeliveryEnabled,
  };
}

function parseAmount(value: string): number | null {
  const parsed = Number(value.trim());
  if (!value.trim() || !Number.isFinite(parsed) || parsed < 0) return null;
  /* The column is numeric(14,2); anything finer would be rounded by the
     database and the shopper would see a figure the manager never typed. */
  return Math.round(parsed * 100) / 100;
}

export function DeliverySection({ dataState, onToast }: DeliverySectionProps) {
  const [draft, setDraft] = useState<DraftSettings>(() =>
    toDraft(defaultDeliverySettings),
  );
  const [saved, setSaved] = useState<DeliverySettings>(defaultDeliverySettings);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  /* Derived rather than stored, so nothing has to be set synchronously inside
     the effect below — an offline workspace is simply never loading. */
  const loading = dataState === "live" && !loaded;

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    void (async () => {
      try {
        const settings = await loadDeliverySettings(createClient());
        if (!active) return;
        setSaved(settings);
        setDraft(toDraft(settings));
      } catch {
        if (active) onToast("The delivery settings could not be read.");
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [dataState, onToast]);

  const fee = parseAmount(draft.deliveryFee);
  /* Threshold only matters while free delivery is on; when off we persist 0 so
     the staff form never keeps showing an old free-from figure. */
  const threshold = draft.freeDeliveryEnabled
    ? parseAmount(draft.freeDeliveryThreshold)
    : 0;
  const valid = fee !== null && threshold !== null;
  const dirty =
    valid &&
    (fee !== saved.deliveryFee ||
      threshold !== saved.freeDeliveryThreshold ||
      draft.freeDeliveryEnabled !== saved.freeDeliveryEnabled);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (fee === null || threshold === null) {
      onToast(
        draft.freeDeliveryEnabled
          ? "Both figures must be zero or more."
          : "Delivery charge must be zero or more.",
      );
      return;
    }
    if (dataState !== "live") {
      onToast("Connect to the live store before changing delivery charges.");
      return;
    }
    setSaving(true);
    try {
      const next = await saveDeliverySettings(createClient(), {
        deliveryFee: fee,
        freeDeliveryThreshold: threshold,
        freeDeliveryEnabled: draft.freeDeliveryEnabled,
      });
      setSaved(next);
      setDraft(toDraft(next));
      onToast("Delivery charges updated.");
    } catch (error) {
      onToast(
        error instanceof Error
          ? error.message
          : "The delivery settings could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="delivery-settings" aria-label="Delivery charges">
      <form className="admin-card" onSubmit={(event) => void handleSubmit(event)}>
        <div className="inventory-heading"><h2>Delivery charges</h2></div>
        <p className="form-note">
          What the shop charges to deliver an order, and whether a large enough
          basket is delivered free. Everything here is applied when an order is
          placed, and is quoted on the storefront, the delivery page, and by
          the shop assistant. While free delivery is switched off, every order
          pays the charge and the storefront does not mention the offer.
        </p>

        <div className="form-grid form-grid-2">
          <label>
            <span className="field-label">Delivery charge (BDT)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={draft.deliveryFee}
              disabled={loading || saving}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  deliveryFee: event.target.value,
                }))
              }
            />
            <small className="field-hint">Charged on every order.</small>
          </label>

          {draft.freeDeliveryEnabled ? (
            <label>
              <span className="field-label">Free delivery from (BDT)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={draft.freeDeliveryThreshold}
                disabled={loading || saving}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    freeDeliveryThreshold: event.target.value,
                  }))
                }
              />
              <small className="field-hint">
                A basket at or above this pays nothing for delivery.
              </small>
            </label>
          ) : (
            <div className="field-hint" style={{ alignSelf: "end", paddingBottom: 8 }}>
              Free-from threshold is hidden while free delivery is off. Every
              basket pays the delivery charge.
            </div>
          )}
        </div>

        {/* The switch sits below the figures it governs. Off is the shop's
            setting; turning it on is what makes the threshold above count,
            on the storefront and in place_order alike. */}
        <label className="content-block-toggle">
          <input
            type="checkbox"
            checked={draft.freeDeliveryEnabled}
            disabled={loading || saving}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                freeDeliveryEnabled: event.target.checked,
              }))
            }
          />
          Offer free delivery once a basket reaches the figure above
        </label>

        {/* The rule in the shopper's own words, so a mistyped figure is caught
            here rather than on the storefront. */}
        <div className="delivery-preview">
          <Truck size={16} aria-hidden="true" />
          <span>
            {valid ? (
              fee === 0 ? (
                <>Delivery is free on every order.</>
              ) : draft.freeDeliveryEnabled ? (
                <>
                  Delivery costs <strong>{formatBdt(fee)}</strong>, and is free
                  once a basket reaches <strong>{formatBdt(threshold)}</strong>.
                </>
              ) : (
                <>
                  Delivery costs <strong>{formatBdt(fee)}</strong> on every
                  order. Free delivery is switched off.
                </>
              )
            ) : (
              <>Both figures must be zero or more.</>
            )}
          </span>
        </div>

        {dataState !== "live" ? (
          <p className="form-note">
            Delivery charges can only be changed against the live store.
          </p>
        ) : null}

        <div className="form-actions">
          <button
            type="submit"
            className="admin-primary-button"
            disabled={!dirty || saving || loading || dataState !== "live"}
          >
            <Save size={15} aria-hidden="true" />
            {saving ? "Saving…" : "Save delivery charges"}
          </button>
        </div>
      </form>
    </section>
  );
}
