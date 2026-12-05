"use client";

/* Settings > Maintenance: close the shop to customers without touching
   anything else. While the switch is on, middleware.ts answers every
   storefront page with app/maintenance/route.ts and the database refuses
   shopper orders; the portal, counter sales and the AI connector carry on.
   The switch is read by the edge every few seconds, so a change here shows
   to shoppers within about fifteen seconds of saving. */

import { ExternalLink, Save, Wrench } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  MAX_MAINTENANCE_MESSAGE_LENGTH,
  defaultStoreStatus,
  type StoreStatus,
} from "../../lib/store-status";
import {
  loadStoreStatus,
  saveStoreStatus,
} from "../../lib/supabase/store-settings";
import { createClient } from "../../lib/supabase/client";
import type { DataState } from "./admin-data";

type MaintenanceSectionProps = {
  dataState: DataState;
  onToast: (message: string) => void;
};

export function MaintenanceSection({ dataState, onToast }: MaintenanceSectionProps) {
  const [draft, setDraft] = useState<StoreStatus>(defaultStoreStatus);
  const [saved, setSaved] = useState<StoreStatus>(defaultStoreStatus);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  /* Derived rather than stored, so nothing is set synchronously inside the
     effect below; an offline workspace is simply never loading. */
  const loading = dataState === "live" && !loaded;

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    void (async () => {
      try {
        const status = await loadStoreStatus(createClient());
        if (!active) return;
        setSaved(status);
        setDraft(status);
      } catch {
        if (active) onToast("The shop status could not be read.");
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [dataState, onToast]);

  const dirty =
    draft.maintenanceMode !== saved.maintenanceMode ||
    draft.maintenanceMessage.trim() !== saved.maintenanceMessage;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (dataState !== "live") {
      onToast("Connect to the live store before changing maintenance mode.");
      return;
    }
    if (
      draft.maintenanceMode &&
      !saved.maintenanceMode &&
      !window.confirm(
        "Close the shop to customers now?\n\nEvery storefront page will show the maintenance page and no customer order can be placed until you switch it back off. The staff portal keeps working.",
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const next = await saveStoreStatus(createClient(), draft);
      setSaved(next);
      setDraft(next);
      onToast(
        next.maintenanceMode
          ? "The shop is now closed for maintenance."
          : "The shop is open to customers again.",
      );
    } catch (error) {
      onToast(
        error instanceof Error ? error.message : "The shop status could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="maintenance-settings" aria-label="Maintenance mode">
      <form className="admin-card" onSubmit={(event) => void handleSubmit(event)}>
        <div className="inventory-heading"><h2>Maintenance mode</h2></div>
        <p className="form-note">
          Closing the shop replaces every storefront page with a short notice
          and stops customers placing orders. Everything on this side keeps
          working: the portal, counter sales, stock, and the AI connector.
          Shoppers see the change within about fifteen seconds of saving.
        </p>

        <div
          className={`delivery-preview maintenance-status ${
            saved.maintenanceMode ? "is-closed" : "is-open"
          }`}
          role="status"
        >
          <Wrench size={16} aria-hidden="true" />
          <span>
            {loading ? (
              <>Checking the shop status…</>
            ) : saved.maintenanceMode ? (
              <>
                The shop is <strong>closed for maintenance</strong>. Shoppers
                see the maintenance page.
              </>
            ) : (
              <>
                The shop is <strong>open</strong>. Shoppers see the storefront
                as usual.
              </>
            )}
          </span>
        </div>

        <div className="form-grid form-grid-1">
          <label>
            <span className="field-label">Message shown to shoppers</span>
            <textarea
              rows={3}
              maxLength={MAX_MAINTENANCE_MESSAGE_LENGTH}
              value={draft.maintenanceMessage}
              placeholder={DEFAULT_MAINTENANCE_MESSAGE}
              disabled={loading || saving}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  maintenanceMessage: event.target.value,
                }))
              }
            />
            <small className="field-hint">
              Leave it empty for the built-in wording. The shop email and
              WhatsApp number are always shown underneath.
            </small>
          </label>
        </div>

        <label className="content-block-toggle">
          <input
            type="checkbox"
            checked={draft.maintenanceMode}
            disabled={loading || saving}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                maintenanceMode: event.target.checked,
              }))
            }
          />
          Close the shop for maintenance
        </label>

        {dataState !== "live" ? (
          <p className="form-note">
            Maintenance mode can only be changed against the live store.
          </p>
        ) : null}

        <div className="form-actions">
          <button
            type="submit"
            className="admin-primary-button"
            disabled={!dirty || saving || loading || dataState !== "live"}
          >
            <Save size={15} aria-hidden="true" />
            {saving
              ? "Saving…"
              : draft.maintenanceMode && !saved.maintenanceMode
                ? "Save and close the shop"
                : !draft.maintenanceMode && saved.maintenanceMode
                  ? "Save and reopen the shop"
                  : "Save"}
          </button>
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => window.open("/maintenance", "_blank", "noopener")}
          >
            <ExternalLink size={14} aria-hidden="true" />
            Preview the maintenance page
          </button>
        </div>
      </form>
    </section>
  );
}
