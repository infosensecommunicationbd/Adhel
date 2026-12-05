"use client";

/* Settings › Social & payments: the social media addresses and the payment
   methods the storefront footer shows. One document, one Save, the same way
   the pop-up offer is edited. */

import { Save } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "../../lib/supabase/client";
import {
  defaultSiteLinks,
  loadSiteLinks,
  normalizeSocialUrl,
  paymentMethods,
  saveSiteLinks,
  siteLinksEquals,
  socialNetworks,
  toSiteLinks,
  validateSiteLinks,
  type SiteLinks,
  type SiteLinksErrors,
} from "../../lib/supabase/site-links";
import { SocialIcon } from "../social-icons";
import type { DataState } from "./admin-data";

type Props = {
  dataState: DataState;
  onToast: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
};

export function SiteLinksSection({ dataState, onToast, onDirtyChange }: Props) {
  const [saved, setSaved] = useState<SiteLinks>(defaultSiteLinks);
  const [draft, setDraft] = useState<SiteLinks>(defaultSiteLinks);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<SiteLinksErrors>({});
  const live = dataState === "live";
  /* Preview mode edits the defaults straight away; live waits for the load. */
  const loading = live && !loaded;
  const dirty = !siteLinksEquals(saved, draft);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    loadSiteLinks(createClient())
      .then((links) => {
        if (cancelled) return;
        setSaved(links);
        setDraft(links);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        onToast(error instanceof Error ? error.message : "Unable to load the site links.");
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [live, onToast]);

  const setSocial = (id: keyof SiteLinks["social"], value: string) => {
    setDraft((current) => ({ ...current, social: { ...current.social, [id]: value } }));
    setErrors((current) => {
      if (!current[`social.${id}`]) return current;
      const next = { ...current };
      delete next[`social.${id}`];
      return next;
    });
  };

  const setPayment = (id: keyof SiteLinks["payments"], value: boolean) => {
    setDraft((current) => ({ ...current, payments: { ...current.payments, [id]: value } }));
    setErrors((current) => {
      if (!current.payments) return current;
      const next = { ...current };
      delete next.payments;
      return next;
    });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = toSiteLinks({
      ...draft,
      social: Object.fromEntries(
        socialNetworks.map((network) => [network.id, normalizeSocialUrl(draft.social[network.id])]),
      ),
    });
    const problems = validateSiteLinks(cleaned);
    setDraft(cleaned);
    setErrors(problems);
    if (Object.keys(problems).length) {
      onToast("Fix the highlighted fields first.");
      return;
    }
    if (!live) {
      onToast("Connect to the live database to save the site links.");
      return;
    }
    setSaving(true);
    try {
      const stored = await saveSiteLinks(createClient(), cleaned);
      setSaved(stored);
      setDraft(stored);
      onToast("Site links published. The footer shows them now.");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Unable to save the site links.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="hero-admin homepage-content-editor promo-editor site-links-editor" onSubmit={submit}>
      <section className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Payment methods</h2>
        </div>
        <p className="form-note">
          Shown under &ldquo;We accept&rdquo; in the storefront footer. Tick what the shop actually takes;
          the checkout itself is unchanged.
        </p>
        <div className="payment-toggle-grid">
          {paymentMethods.map((method) => (
            <label key={method.id} className={`content-block-toggle payment-toggle${draft.payments[method.id] ? " is-on" : ""}`}>
              <input
                type="checkbox"
                checked={draft.payments[method.id]}
                disabled={loading}
                onChange={(event) => setPayment(method.id, event.target.checked)}
              />
              {method.label}
            </label>
          ))}
        </div>
        {errors.payments ? <p className="hero-field-error">{errors.payments}</p> : null}
      </section>

      <section className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Social media</h2>
        </div>
        <p className="form-note">
          Paste the full address of each page. Leave a network empty to keep it out of the footer.
        </p>
        <div className="form-grid social-grid">
          {socialNetworks.map((network) => {
            const key = `social.${network.id}`;
            return (
              <label key={network.id} className="social-field">
                <span className="field-label">{network.label}</span>
                <span className="social-input">
                  <span className="social-input-icon" aria-hidden="true">
                    <SocialIcon network={network.id} size={16} />
                  </span>
                  <input
                    type="text"
                    inputMode="url"
                    value={draft.social[network.id]}
                    placeholder={`https://${network.hosts[0]}/adhelmart`}
                    disabled={loading}
                    aria-invalid={errors[key] ? true : undefined}
                    onChange={(event) => setSocial(network.id, event.target.value)}
                  />
                </span>
                {errors[key] ? <small className="hero-field-error">{errors[key]}</small> : null}
              </label>
            );
          })}
        </div>
      </section>

      <div className="hero-save-bar">
        {!live ? (
          <span className="hero-slide-flag">Preview only — connect to the live database to publish.</span>
        ) : dirty ? (
          <span className="hero-slide-flag">Unpublished changes</span>
        ) : (
          <span className="hero-slide-flag">Live on the storefront</span>
        )}
        <button type="submit" className="admin-primary-button" disabled={saving || loading || !dirty}>
          <Save size={15} /> {saving ? "Publishing…" : "Save and publish"}
        </button>
      </div>
    </form>
  );
}
