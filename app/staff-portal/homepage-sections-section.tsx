"use client";

/* Product thumbnails in the picker come straight from their stored URL because
   the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import {
  ChevronDown,
  ChevronUp,
  Copy,
  GripVertical,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DragEvent } from "react";
import { createClient } from "../../lib/supabase/client";
import {
  loadHomepageSectionsAdmin,
  saveHomepageSections,
  type HomepageTitleAlignment,
} from "../../lib/supabase/homepage-sections";
import {
  fromHomepageDraft,
  homepageDraftEquals,
  homepageMaxProducts,
  homepageMinProducts,
  homepageSectionTitleLimit,
  homepageTitleAlignments,
  toHomepageDraft,
  validateHomepageSections,
  type DataState,
  type HomepageSectionDraft,
  type InventoryItem,
} from "./admin-data";

/* The client is not passed down, for the reason given in hero-banner-section:
   the dashboard keeps its own in a ref that must not be read while rendering,
   and createClient memoizes one browser client per module.

   inventory is passed, because the picker needs the variant list the dashboard
   has already loaded, and loading it a second time here would be a wasted read
   of data the page is holding. */
type HomepageSectionsProps = {
  dataState: DataState;
  inventory: InventoryItem[];
  onToast: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
};

/* How many search results a section shows at once. A picker that renders the
   whole catalog turns every keystroke into a full re-render and buries the
   match someone is looking for. */
const pickerResultLimit = 8;

function emptySection(): HomepageSectionDraft {
  return {
    id: crypto.randomUUID(),
    title: "",
    titleAlignment: "center",
    maxProducts: "8",
    isActive: true,
    products: [],
  };
}

export function HomepageSectionsSection({
  dataState,
  inventory,
  onToast,
  onDirtyChange,
}: HomepageSectionsProps) {
  const initial = useMemo(() => toHomepageDraft([]), []);
  const [baseline, setBaseline] = useState<HomepageSectionDraft[]>(initial);
  const [draft, setDraft] = useState<HomepageSectionDraft[]>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const loading = dataState === "live" && !loaded;

  /* Every reference is labelled from here rather than from the draft, which is
     why the admin read does not bother joining the SKU. */
  const variantsById = useMemo(
    () => new Map(inventory.map((item) => [item.id, item])),
    [inventory],
  );

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    loadHomepageSectionsAdmin(createClient())
      .then((sections) => {
        if (!active) return;
        const next = toHomepageDraft(sections);
        setBaseline(next);
        setDraft(next);
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoaded(true);
        onToast(
          error instanceof Error
            ? error.message
            : "The homepage sections could not be loaded.",
        );
      });
    return () => {
      active = false;
    };
  }, [dataState, onToast]);

  const dirty = useMemo(
    () => !homepageDraftEquals(draft, baseline),
    [baseline, draft],
  );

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

  const updateSection = (id: string, patch: Partial<HomepageSectionDraft>) => {
    setDraft((current) =>
      current.map((section) =>
        section.id === id ? { ...section, ...patch } : section,
      ),
    );
  };

  const addSection = () => {
    const section = emptySection();
    setDraft((current) => [...current, section]);
    setExpanded((current) => ({ ...current, [section.id]: true }));
  };

  const duplicateSection = (id: string) => {
    const source = draft.find((section) => section.id === id);
    if (!source) return;
    const nextId = crypto.randomUUID();
    setDraft((current) => {
      const index = current.findIndex((section) => section.id === id);
      if (index < 0) return current;
      const next = [...current];
      next.splice(index + 1, 0, {
        ...source,
        id: nextId,
        title: `${source.title} copy`,
        products: source.products.map((product) => ({ ...product })),
      });
      return next;
    });
    setExpanded((current) => ({ ...current, [nextId]: true }));
  };

  const deleteSection = (id: string) => {
    setDraft((current) => current.filter((section) => section.id !== id));
  };

  const moveSection = (from: number, to: number) => {
    if (to < 0 || to >= draft.length || from === to) return;
    setDraft((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setAnnouncement(`Section moved to position ${to + 1} of ${draft.length}.`);
  };

  /* Products are ordered too: the array position is what the carousel renders,
     so the picker has to be able to promote a line as well as add one. */
  const moveProduct = (sectionId: string, from: number, to: number) => {
    const section = draft.find((entry) => entry.id === sectionId);
    if (!section || to < 0 || to >= section.products.length || from === to) {
      return;
    }
    const products = [...section.products];
    const [moved] = products.splice(from, 1);
    products.splice(to, 0, moved);
    updateSection(sectionId, { products });
    setAnnouncement(
      `Product moved to position ${to + 1} of ${products.length}.`,
    );
  };

  const toggleProduct = (sectionId: string, item: InventoryItem) => {
    const section = draft.find((entry) => entry.id === sectionId);
    if (!section) return;
    const exists = section.products.some(
      (product) => product.variantId === item.id,
    );
    updateSection(sectionId, {
      products: exists
        ? section.products.filter((product) => product.variantId !== item.id)
        : [...section.products, { variantId: item.id, sku: item.sku }],
    });
    if (!exists) clearError(`section.${sectionId}.products`);
  };

  const removeProduct = (sectionId: string, variantId: string) => {
    const section = draft.find((entry) => entry.id === sectionId);
    if (!section) return;
    updateSection(sectionId, {
      products: section.products.filter(
        (product) => product.variantId !== variantId,
      ),
    });
  };

  const discard = () => {
    if (!window.confirm("Discard unsaved homepage section changes?")) return;
    setErrors({});
    setDraft(baseline);
  };

  const save = async () => {
    if (dataState !== "live") {
      onToast("Reconnect to publish homepage section changes.");
      return;
    }
    const found = validateHomepageSections(draft);
    const problems = Object.keys(found);
    if (problems.length > 0) {
      setErrors(found);
      /* A collapsed card would hide its own error, so open every card that has
         one before pointing at the count. */
      setExpanded((current) => {
        const next = { ...current };
        draft.forEach((section) => {
          if (problems.some((key) => key.startsWith(`section.${section.id}.`))) {
            next[section.id] = true;
          }
        });
        return next;
      });
      onToast(
        problems.length === 1
          ? "Fix 1 field before saving."
          : `Fix ${problems.length} fields before saving.`,
      );
      return;
    }

    setErrors({});
    setSaving(true);

    try {
      const saved = await saveHomepageSections(
        createClient(),
        fromHomepageDraft(draft),
      );
      const savedDraft = toHomepageDraft(saved);
      setBaseline(savedDraft);
      setDraft(savedDraft);
      onToast("Homepage sections published.");
    } catch (error: unknown) {
      onToast(
        error instanceof Error
          ? error.message
          : "The homepage sections could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  const onDragStart = (event: DragEvent<HTMLLIElement>, id: string) => {
    setDragId(id);
    event.dataTransfer.effectAllowed = "move";
    /* Firefox refuses to start a drag that carries no data. */
    event.dataTransfer.setData("text/plain", id);
  };

  const onDragOver = (event: DragEvent<HTMLLIElement>, id: string) => {
    if (!dragId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (id !== dragId && id !== dropId) setDropId(id);
  };

  const onDrop = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.preventDefault();
    if (!dragId || dragId === id) return;
    moveSection(
      draft.findIndex((section) => section.id === dragId),
      draft.findIndex((section) => section.id === id),
    );
  };

  /* The only handler that also runs when a drag is cancelled with Escape or
     dropped outside, so every reset belongs here. */
  const onDragEnd = () => {
    setDragId(null);
    setDropId(null);
    setArmedId(null);
  };

  const sectionCount = draft.length;

  return (
    <div className="hero-admin home-admin">
      <div className="inventory-heading hero-slides-heading">
        <div>
          <h2>Sections</h2>
          <p>
            {loading
              ? "Loading…"
              : `${sectionCount} ${sectionCount === 1 ? "section" : "sections"}`}
          </p>
        </div>
        <button type="button" className="section-primary" onClick={addSection}>
          <Plus size={14} /> Add section
        </button>
      </div>

      {sectionCount === 0 ? (
        <div className="admin-card admin-empty-state">
          <p>No sections yet.</p>
        </div>
      ) : null}

      <ol className="hero-slide-list">
        {draft.map((section, index) => {
          const isOpen = expanded[section.id] === true;
          const hasError = Object.keys(errors).some((key) =>
            key.startsWith(`section.${section.id}.`),
          );
          const query = (queries[section.id] ?? "").trim().toLowerCase();
          const chosen = new Set(
            section.products.map((product) => product.variantId),
          );
          const matches = query
            ? inventory.filter(
                (item) =>
                  item.product.toLowerCase().includes(query) ||
                  item.variant.toLowerCase().includes(query) ||
                  item.sku.toLowerCase().includes(query),
              )
            : inventory;
          const shown = matches.slice(0, pickerResultLimit);
          /* A half-typed or cleared count means the limit is unknown, not zero.
             Treating it as zero would dim every chosen product mid-keystroke,
             which reads as having lost the selection. */
          const limit = Number.parseInt(section.maxProducts, 10);
          const displayed =
            Number.isFinite(limit) && limit > 0
              ? Math.min(section.products.length, limit)
              : section.products.length;

          return (
            <li
              key={section.id}
              className={`hero-slide-card admin-card${
                dragId === section.id ? " is-dragging" : ""
              }${dropId === section.id ? " is-drop-target" : ""}`}
              draggable={armedId === section.id}
              onDragStart={(event) => onDragStart(event, section.id)}
              onDragOver={(event) => onDragOver(event, section.id)}
              onDragLeave={() =>
                setDropId((current) =>
                  current === section.id ? null : current,
                )
              }
              onDrop={(event) => onDrop(event, section.id)}
              onDragEnd={onDragEnd}
            >
              <div className="hero-slide-header">
                {/* Dragging is armed from the handle only: a permanently
                    draggable card turns text selection inside its own inputs
                    into a card drag in Firefox and Safari. */}
                <span
                  className="hero-drag-handle"
                  aria-hidden="true"
                  onPointerDown={() => setArmedId(section.id)}
                >
                  <GripVertical size={16} />
                </span>
                <button
                  type="button"
                  className="hero-slide-toggle"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setExpanded((current) => ({
                      ...current,
                      [section.id]: !isOpen,
                    }))
                  }
                >
                  <ChevronDown
                    size={15}
                    className={isOpen ? "is-open" : undefined}
                  />
                  <span className="hero-slide-label">
                    <strong>{section.title || "Untitled section"}</strong>
                    <small>
                      {section.products.length}{" "}
                      {section.products.length === 1 ? "product" : "products"}{" "}
                      selected
                    </small>
                  </span>
                  {hasError ? (
                    <span className="hero-slide-flag">Needs attention</span>
                  ) : null}
                  {!section.isActive ? (
                    <span className="hero-slide-flag hero-slide-hidden">
                      Hidden
                    </span>
                  ) : null}
                </button>
                <div className="row-actions">
                  {/* Touch devices never fire HTML5 drag events, so on a phone
                      these buttons are the only way to reorder. */}
                  <button
                    type="button"
                    className="table-action"
                    aria-label={`Move section ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() => moveSection(index, index - 1)}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="table-action"
                    aria-label={`Move section ${index + 1} down`}
                    disabled={index === sectionCount - 1}
                    onClick={() => moveSection(index, index + 1)}
                  >
                    <ChevronDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="table-action"
                    aria-label={`Duplicate section ${index + 1}`}
                    onClick={() => duplicateSection(section.id)}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    className="table-action hero-danger"
                    aria-label={`Delete section ${index + 1}`}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete the "${section.title || `section ${index + 1}`}" homepage section? The change applies when you press Save.`,
                        )
                      ) {
                        deleteSection(section.id);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {isOpen ? (
                <div className="hero-slide-body">
                  <div className="form-grid">
                    <label className="form-span-2">
                      Section title
                      <input
                        value={section.title}
                        maxLength={homepageSectionTitleLimit}
                        placeholder="Trending this week"
                        aria-invalid={
                          errors[`section.${section.id}.title`]
                            ? true
                            : undefined
                        }
                        onChange={(event) => {
                          updateSection(section.id, {
                            title: event.target.value,
                          });
                          clearError(`section.${section.id}.title`);
                        }}
                      />
                      {errors[`section.${section.id}.title`] ? (
                        <small className="hero-field-error">
                          {errors[`section.${section.id}.title`]}
                        </small>
                      ) : null}
                    </label>

                    <fieldset className="hero-text-position form-span-2">
                      <legend>Title alignment</legend>
                      {homepageTitleAlignments.map((option) => (
                        <label key={option.value}>
                          <input
                            type="radio"
                            name={`alignment-${section.id}`}
                            checked={section.titleAlignment === option.value}
                            onChange={() =>
                              updateSection(section.id, {
                                titleAlignment:
                                  option.value as HomepageTitleAlignment,
                              })
                            }
                          />
                          {option.label}
                        </label>
                      ))}
                    </fieldset>

                    <label>
                      Number of products to display
                      <input
                        type="number"
                        min={homepageMinProducts}
                        max={homepageMaxProducts}
                        value={section.maxProducts}
                        aria-invalid={
                          errors[`section.${section.id}.maxProducts`]
                            ? true
                            : undefined
                        }
                        onChange={(event) => {
                          updateSection(section.id, {
                            maxProducts: event.target.value,
                          });
                          clearError(`section.${section.id}.maxProducts`);
                        }}
                      />
                      {errors[`section.${section.id}.maxProducts`] ? (
                        <small className="hero-field-error">
                          {errors[`section.${section.id}.maxProducts`]}
                        </small>
                      ) : (
                        <small className="workflow-hint">
                          The row shows this many of the products below, in the
                          order they are listed.
                        </small>
                      )}
                    </label>
                  </div>

                  <div className="home-picker">
                    <div className="home-picker-column">
                      <h3>
                        Selected products
                        <span>
                          {section.products.length} selected
                          {section.products.length > displayed
                            ? ` · showing first ${displayed}`
                            : ""}
                        </span>
                      </h3>
                      {section.products.length === 0 ? (
                        <p className="home-picker-empty">
                          Nothing chosen yet. Search on the right to add
                          products.
                        </p>
                      ) : (
                        <ol className="home-picker-selected">
                          {section.products.map((product, position) => {
                            const item = variantsById.get(product.variantId);
                            /* A product archived after it was chosen still has
                               a row here, with a way to remove it, rather than
                               vanishing and leaving a count nobody can explain. */
                            const label = item
                              ? `${item.product} · ${item.variant}`
                              : "Unavailable product";
                            const isOverflow = position >= displayed;
                            return (
                              <li
                                key={product.variantId}
                                className={
                                  isOverflow ? "is-beyond-limit" : undefined
                                }
                              >
                                <span className="home-picker-rank">
                                  {position + 1}
                                </span>
                                {item?.imageUrl ? (
                                  <img src={item.imageUrl} alt="" />
                                ) : (
                                  <span className="home-picker-thumb" />
                                )}
                                <span className="home-picker-label">
                                  <strong>{label}</strong>
                                  <small>{item?.sku ?? product.sku}</small>
                                </span>
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="table-action"
                                    aria-label={`Move ${label} up`}
                                    disabled={position === 0}
                                    onClick={() =>
                                      moveProduct(
                                        section.id,
                                        position,
                                        position - 1,
                                      )
                                    }
                                  >
                                    <ChevronUp size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    className="table-action"
                                    aria-label={`Move ${label} down`}
                                    disabled={
                                      position === section.products.length - 1
                                    }
                                    onClick={() =>
                                      moveProduct(
                                        section.id,
                                        position,
                                        position + 1,
                                      )
                                    }
                                  >
                                    <ChevronDown size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    className="table-action hero-danger"
                                    aria-label={`Remove ${label}`}
                                    onClick={() =>
                                      removeProduct(
                                        section.id,
                                        product.variantId,
                                      )
                                    }
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                      {errors[`section.${section.id}.products`] ? (
                        <small className="hero-field-error">
                          {errors[`section.${section.id}.products`]}
                        </small>
                      ) : null}
                    </div>

                    <div className="home-picker-column">
                      <h3>Add products</h3>
                      <label className="home-picker-search">
                        <Search size={16} aria-hidden="true" />
                        <span className="sr-only">
                          Search products for {section.title || "this section"}
                        </span>
                        <input
                          value={queries[section.id] ?? ""}
                          placeholder="Search products or SKUs…"
                          onChange={(event) =>
                            setQueries((current) => ({
                              ...current,
                              [section.id]: event.target.value,
                            }))
                          }
                        />
                      </label>
                      {shown.length === 0 ? (
                        <p className="home-picker-empty">
                          No products match that search.
                        </p>
                      ) : (
                        <ul className="home-picker-results">
                          {shown.map((item) => {
                            const selected = chosen.has(item.id);
                            return (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  className={
                                    selected ? "is-selected" : undefined
                                  }
                                  aria-pressed={selected}
                                  onClick={() =>
                                    toggleProduct(section.id, item)
                                  }
                                >
                                  {item.imageUrl ? (
                                    <img src={item.imageUrl} alt="" />
                                  ) : (
                                    <span className="home-picker-thumb" />
                                  )}
                                  <span className="home-picker-label">
                                    <strong>
                                      {item.product} · {item.variant}
                                    </strong>
                                    <small>{item.sku}</small>
                                  </span>
                                  {selected ? <X size={14} /> : <Plus size={14} />}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {matches.length > shown.length ? (
                        <small className="workflow-hint">
                          {matches.length - shown.length} more match. Keep
                          typing to narrow this down.
                        </small>
                      ) : null}
                    </div>
                  </div>

                  <label className="hero-toggle-row">
                    <input
                      type="checkbox"
                      checked={section.isActive}
                      onChange={(event) =>
                        updateSection(section.id, {
                          isActive: event.target.checked,
                        })
                      }
                    />
                    Show this section on the home page
                  </label>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <button
        type="button"
        className="add-purchase-order-line hero-add-slide"
        onClick={addSection}
      >
        <Plus size={15} /> Add new section
      </button>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      <div className="hero-save-bar">
        <span>{dirty ? "Unsaved changes" : "All saved"}</span>
        <div className="row-actions">
          <button
            type="button"
            className="table-action"
            disabled={!dirty || saving}
            onClick={discard}
          >
            Discard
          </button>
          <button
            type="button"
            className="admin-primary-button"
            disabled={!dirty || saving || dataState !== "live"}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
