"use client";

/* Trash: everything staff delete waits here for 30 days. A row can be put
   back whole (restore) or removed early (delete forever); whatever is left
   goes on its own at the nightly purge. The list is the database's, read on
   open and after every action, never a local copy.

   Laid out exactly like the other list pages — the same toolbar row (filter,
   count, actions on the right), the same table card, the same row actions
   and pagination — so it reads as one more list in the portal rather than a
   page of its own. The markup mirrors the Vendors table in page.tsx; the
   classes are shared, the small helpers (row menu, pagination) are repeated
   here because page.tsx keeps its own private. */

import {
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Package,
  RefreshCw,
  Tag,
  Ticket,
  Trash2,
  Truck,
  ShoppingCart,
  UserRound,
  ClipboardList,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import {
  TRASH_KINDS,
  daysUntilPurge,
  describeRestore,
  describeTrashExpiry,
  emptyTrash,
  loadTrash,
  purgeTrashItem,
  restoreFromTrash,
  trashKindLabel,
  type TrashItem,
  type TrashKind,
} from "../../lib/supabase/trash";
import type { DataState } from "./admin-data";

type TrashSectionProps = {
  dataState: DataState;
  /* Only an administrator may empty the whole trash: it holds orders. */
  canEmptyAll: boolean;
  onToast: (message: string) => void;
  /* Reloads the workspace lists (products, customers...) after a restore. */
  onRestored: () => Promise<void> | void;
};

const PAGE_SIZES = [10, 25, 50] as const;

const KIND_ICONS: Record<TrashKind, typeof Package> = {
  product: Package,
  customer: UserRound,
  vendor: Truck,
  category: Tag,
  order: ShoppingCart,
  purchase_order: ClipboardList,
  coupon: Ticket,
};

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/* A database older than this build has no trash yet; say so instead of
   printing PostgREST's missing-function error. */
function readFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : "The trash could not be read.";
  return /list_trash/.test(message) && /find|exist|schema cache/i.test(message)
    ? "The trash is not installed on this database yet; deletes still remove records outright."
    : message;
}

function pageNumbers(page: number, totalPages: number) {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  if (page <= 3) return [1, 2, 3, 4, 5];
  if (page >= totalPages - 2) {
    return [totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }
  return [page - 2, page - 1, page, page + 1, page + 2];
}

/* The ⋮ menu, as the other tables draw it: fixed-positioned from the
   trigger so it escapes the table's scroll clipping, closed by any click,
   scroll, resize or Escape. */
function RowMenu({
  actions,
}: {
  actions: Array<{ label: string; onClick: () => void; danger?: boolean; disabled?: boolean }>;
}) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [position]);

  return (
    <>
      <button
        type="button"
        className="row-menu-trigger"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={Boolean(position)}
        onClick={(event) => {
          event.stopPropagation();
          if (position) {
            setPosition(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setPosition({ top: rect.bottom + 4, left: rect.right });
        }}
      >
        <MoreVertical size={15} />
      </button>
      {position ? (
        <div className="row-menu-list" role="menu" style={{ top: position.top, left: position.left }}>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              className={action.danger ? "row-menu-danger" : undefined}
              disabled={action.disabled}
              onClick={() => {
                setPosition(null);
                action.onClick();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function TrashSection({ dataState, canEmptyAll, onToast, onRestored }: TrashSectionProps) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [kind, setKind] = useState<"all" | TrashKind>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);

  const loading = dataState === "live" && !loaded;

  const refresh = useCallback(async () => {
    try {
      setItems(await loadTrash(createClient()));
      setUnavailable(null);
    } catch (error) {
      setUnavailable(readFailure(error));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (dataState !== "live") return;
    let active = true;
    void (async () => {
      try {
        const rows = await loadTrash(createClient());
        if (!active) return;
        setItems(rows);
        setUnavailable(null);
      } catch (error) {
        if (active) setUnavailable(readFailure(error));
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [dataState]);

  const restore = async (item: TrashItem) => {
    if (
      !window.confirm(
        `Restore ${trashKindLabel(item.kind).toLowerCase()} "${item.label}"?\n\nIt comes back exactly as it was, and anything that pointed at it (order lines, purchase orders) points at it again.`,
      )
    ) {
      return;
    }
    setBusy(item.id);
    try {
      const result = await restoreFromTrash(createClient(), item.id);
      await refresh();
      await onRestored();
      onToast(describeRestore(result));
    } catch (error) {
      onToast(error instanceof Error ? error.message : "The item could not be restored.");
    } finally {
      setBusy(null);
    }
  };

  const purge = async (item: TrashItem) => {
    if (
      !window.confirm(
        `Delete ${trashKindLabel(item.kind).toLowerCase()} "${item.label}" forever?\n\nThis cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy(item.id);
    try {
      await purgeTrashItem(createClient(), item.id);
      await refresh();
      onToast(`${item.label} deleted forever.`);
    } catch (error) {
      onToast(error instanceof Error ? error.message : "The item could not be deleted.");
    } finally {
      setBusy(null);
    }
  };

  const emptyAll = async () => {
    if (
      !window.confirm(
        `Delete all ${items.length} ${items.length === 1 ? "item" : "items"} in the trash forever?\n\nThis cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy("all");
    try {
      const purged = await emptyTrash(createClient());
      await refresh();
      onToast(`Trash emptied: ${purged} ${purged === 1 ? "item" : "items"} deleted forever.`);
    } catch (error) {
      onToast(error instanceof Error ? error.message : "The trash could not be emptied.");
    } finally {
      setBusy(null);
    }
  };

  const counts = new Map<TrashKind, number>();
  for (const item of items) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  const visible = kind === "all" ? items : items.filter((item) => item.kind === kind);

  /* Paging, derived during render the way the other tables do it: a filter
     or size change that leaves the current page past the end snaps back. */
  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  if (currentPage !== page) setPage(currentPage);
  const from = visible.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const to = Math.min(visible.length, currentPage * pageSize);
  const pageItems = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const disabled = busy !== null || dataState !== "live";

  return (
    <>
      <div className="admin-page-toolbar">
        <div className="inventory-toolbar list-toolbar">
          <div className="stock-filter">
            <select
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as "all" | TrashKind);
                setPage(1);
              }}
              aria-label="Filter trash by kind"
            >
              <option value="all">All items</option>
              {TRASH_KINDS.filter((entry) => counts.has(entry)).map((entry) => (
                <option value={entry} key={entry}>
                  {trashKindLabel(entry)}s ({counts.get(entry)})
                </option>
              ))}
            </select>
          </div>
          <span className="inventory-result-count toolbar-result-count">
            {visible.length} of {items.length}
          </span>
        </div>
        <div className="admin-heading-actions">
          <button type="button" onClick={() => void refresh()} disabled={disabled}>
            <RefreshCw size={14} /> Refresh
          </button>
          {canEmptyAll ? (
            <button
              type="button"
              className="bulk-danger"
              onClick={() => void emptyAll()}
              disabled={disabled || items.length === 0}
            >
              <Trash2 size={14} /> Empty trash
            </button>
          ) : null}
        </div>
      </div>

      <section className="admin-card admin-section-card inventory-card-compact" aria-label="Trash">
        <div className="table-scroll">
          <table className="inventory-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Kind</th>
                <th>Deleted</th>
                <th>Expires</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((item) => {
                const Icon = KIND_ICONS[item.kind];
                const days = daysUntilPurge(item);
                return (
                  <tr key={item.id}>
                    <td>
                      <span className="table-product-icon table-product-icon-lg" aria-hidden="true">
                        <Icon size={18} />
                      </span>
                      <div>
                        <strong>{item.label}</strong>
                        {item.detail ? <small>{item.detail}</small> : null}
                      </div>
                    </td>
                    <td>{trashKindLabel(item.kind)}</td>
                    <td>
                      {dateFormat.format(new Date(item.deletedAt))}
                      {item.deletedBy ? (
                        <small className="stock-cell-note"> by {item.deletedBy}</small>
                      ) : null}
                    </td>
                    <td>
                      <span className={`stock-status ${days <= 3 ? "stock-out" : "stock-low"}`}>
                        {describeTrashExpiry(item)}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" disabled={disabled} onClick={() => void restore(item)}>
                          Restore
                        </button>
                        <RowMenu
                          actions={[
                            {
                              label: "Delete forever",
                              danger: true,
                              disabled,
                              onClick: () => void purge(item),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {dataState !== "live" ? (
            <div className="admin-empty-state">The trash can only be read from the live store.</div>
          ) : unavailable ? (
            <div className="admin-empty-state">{unavailable}</div>
          ) : loading ? (
            <div className="admin-empty-state">Reading the trash…</div>
          ) : !visible.length ? (
            <div className="admin-empty-state">
              {items.length ? "Nothing of this kind is in the trash." : "The trash is empty."}
            </div>
          ) : null}
        </div>
        {visible.length ? (
          <div className="table-pagination" role="navigation" aria-label="Pagination">
            <div className="table-pagination-meta">
              <span>
                <strong>{from}</strong>–<strong>{to}</strong> / <strong>{visible.length}</strong> items
              </span>
              <label className="page-size-select">
                <span>Per page</span>
                <select
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                  aria-label="Rows per page"
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="table-pagination-controls">
              <button
                type="button"
                className="page-nav"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
                aria-label="Previous page"
              >
                <ChevronLeft size={16} />
                <span>Previous</span>
              </button>
              <div className="page-numbers">
                {pageNumbers(currentPage, totalPages).map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    className={`page-number${entry === currentPage ? " is-active" : ""}`}
                    onClick={() => setPage(entry)}
                    aria-label={`Page ${entry}`}
                    aria-current={entry === currentPage ? "page" : undefined}
                  >
                    {entry}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="page-nav"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
                aria-label="Next page"
              >
                <span>Next</span>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </>
  );
}
