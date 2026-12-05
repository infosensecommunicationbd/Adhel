/* The trash: everything staff delete waits here for 30 days and can be put
   back. The rows are written only by the delete functions in the database
   (see 20261112000300_trash_bin.sql); this module reads the list, restores,
   and purges. Only type imports, so the unit tests load it directly. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

export const TRASH_RETENTION_DAYS = 30;

export const TRASH_KINDS = [
  "product",
  "customer",
  "vendor",
  "category",
  "order",
  "purchase_order",
  "coupon",
] as const;

export type TrashKind = (typeof TRASH_KINDS)[number];

export type TrashItem = {
  id: string;
  kind: TrashKind;
  recordId: string;
  label: string;
  detail: string;
  deletedAt: string;
  expiresAt: string;
  deletedBy: string;
  /* How many database rows the snapshot holds, as a rough size. */
  rowCount: number;
};

const KIND_LABELS: Record<TrashKind, string> = {
  product: "Product",
  customer: "Customer",
  vendor: "Vendor",
  category: "Category",
  order: "Order",
  purchase_order: "Purchase order",
  coupon: "Coupon",
};

export function trashKindLabel(kind: TrashKind): string {
  return KIND_LABELS[kind];
}

export function isTrashKind(value: unknown): value is TrashKind {
  return typeof value === "string" && (TRASH_KINDS as readonly string[]).includes(value);
}

/* One row of list_trash(). Anything malformed is dropped rather than shown
   as a half-empty line the operator might restore blind. */
export function toTrashItem(row: unknown): TrashItem | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.record_id !== "string" ||
    typeof record.deleted_at !== "string" ||
    typeof record.expires_at !== "string" ||
    !isTrashKind(record.kind)
  ) {
    return null;
  }
  const rowCount = Number(record.row_count);
  return {
    id: record.id,
    kind: record.kind,
    recordId: record.record_id,
    label: typeof record.label === "string" && record.label.trim() ? record.label : "(unnamed)",
    detail: typeof record.detail === "string" ? record.detail : "",
    deletedAt: record.deleted_at,
    expiresAt: record.expires_at,
    deletedBy: typeof record.deleted_by === "string" ? record.deleted_by : "",
    rowCount: Number.isFinite(rowCount) && rowCount >= 0 ? rowCount : 0,
  };
}

/* Whole days left before the nightly purge takes the item; never negative. */
export function daysUntilPurge(item: Pick<TrashItem, "expiresAt">, now: Date = new Date()): number {
  const remaining = new Date(item.expiresAt).getTime() - now.getTime();
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;
  return Math.ceil(remaining / 86_400_000);
}

export function describeTrashExpiry(item: Pick<TrashItem, "expiresAt">, now: Date = new Date()): string {
  const days = daysUntilPurge(item, now);
  if (days === 0) return "Gone at the next purge";
  if (days === 1) return "Gone tomorrow";
  return `Gone in ${days} days`;
}

export type TrashSkip = { table: string; id: string; reason: string };

export type TrashRestoreResult = {
  kind: TrashKind;
  label: string;
  recordId: string;
  /* Dependent rows that could not come back, with the database's reason. */
  skipped: TrashSkip[];
  /* Stock movements an order restore could not re-apply. */
  stockRestoresSkipped: Array<Record<string, unknown>>;
};

function skipsOf(value: unknown): TrashSkip[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    return [
      {
        table: String(record.table ?? ""),
        id: String(record.id ?? ""),
        reason: String(record.reason ?? ""),
      },
    ];
  });
}

export function toTrashRestoreResult(data: unknown): TrashRestoreResult {
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  return {
    kind: isTrashKind(record.kind) ? record.kind : "product",
    label: typeof record.label === "string" ? record.label : "",
    recordId: typeof record.record_id === "string" ? record.record_id : "",
    skipped: skipsOf(record.skipped),
    stockRestoresSkipped: Array.isArray(record.stock_restores_skipped)
      ? (record.stock_restores_skipped as Array<Record<string, unknown>>)
      : [],
  };
}

/* A one-line account of a restore for the toast: what came back and, when
   something could not, how much. */
export function describeRestore(result: TrashRestoreResult): string {
  const what = `${trashKindLabel(result.kind)} ${result.label}`.trim();
  const problems = result.skipped.length + result.stockRestoresSkipped.length;
  if (problems === 0) return `${what} restored.`;
  return `${what} restored, but ${problems} linked ${problems === 1 ? "record" : "records"} could not come back: ${
    result.skipped[0]?.reason ?? String(result.stockRestoresSkipped[0]?.reason ?? "see the trash log")
  }`;
}

export async function loadTrash(client: Client): Promise<TrashItem[]> {
  const { data, error } = await client.rpc("list_trash");
  if (error) throw new Error(`Load trash: ${error.message}`);
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => {
    const item = toTrashItem(row);
    return item ? [item] : [];
  });
}

export async function restoreFromTrash(client: Client, trashId: string): Promise<TrashRestoreResult> {
  const { data, error } = await client.rpc("restore_from_trash", { trash_id: trashId });
  if (error) throw new Error(`Restore: ${error.message}`);
  return toTrashRestoreResult(data);
}

export async function purgeTrashItem(client: Client, trashId: string): Promise<void> {
  const { error } = await client.rpc("purge_trash_item", { trash_id: trashId });
  if (error) throw new Error(`Delete forever: ${error.message}`);
}

export async function emptyTrash(client: Client): Promise<number> {
  const { data, error } = await client.rpc("empty_trash");
  if (error) throw new Error(`Empty trash: ${error.message}`);
  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const purged = Number(record.purged);
  return Number.isFinite(purged) ? purged : 0;
}
