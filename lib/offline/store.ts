/* Local persistence for the staff portal's offline mode.
 *
 * Two IndexedDB stores in the "adhel-offline" database:
 *  - kv:     the last successfully loaded workspace snapshot per staff owner
 *  - outbox: operations recorded offline, waiting to be replayed against
 *            Supabase. Every payload carries its own idempotency key, so a
 *            replay that races or repeats cannot double-apply server-side.
 *
 * Survives logout on purpose: queued sales must never be lost to an expired
 * session. Everything is lazy so the module is safe to import during SSR.
 */

const DB_NAME = "adhel-offline";
const DB_VERSION = 1;
const MAX_ATTEMPTS = 5;

export type OutboxEntry = {
  id: number;
  /* Queued work must only replay under the staff identity that created it.
     Optional keeps pre-upgrade records readable, but callers deliberately do
     not replay those unowned legacy rows automatically. */
  ownerId?: string;
  kind: string;
  payload: unknown;
  attempts: number;
  status: "pending" | "failed";
  lastError?: string;
  createdAt: string;
};

function requireOwnerId(ownerId: string): string {
  const normalized = ownerId.trim();
  if (!normalized) throw new Error("An authenticated staff owner is required.");
  return normalized;
}

function workspaceKey(ownerId: string): string {
  return `workspace:${requireOwnerId(ownerId)}`;
}

/* Pure helpers keep the ownership rules easy to exercise without IndexedDB.
   Legacy unowned rows remain readable in the database but are never returned
   to, counted for, retried by, or replayed as any current employee. */
export function ownedOutboxEntries(
  rows: OutboxEntry[],
  ownerId: string,
): OutboxEntry[] {
  const owner = requireOwnerId(ownerId);
  return rows
    .filter((row) => row.ownerId === owner)
    .sort((a, b) => a.id - b.id);
}

export function resetFailedOutboxEntries(
  rows: OutboxEntry[],
  ownerId: string,
): OutboxEntry[] {
  return ownedOutboxEntries(rows, ownerId)
    .filter((row) => row.status === "failed")
    .map((row) => {
      const reset: OutboxEntry = {
        ...row,
        attempts: 0,
        status: "pending",
      };
      delete reset.lastError;
      return reset;
    });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("outbox")) {
        db.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export async function saveWorkspaceSnapshot(
  data: unknown,
  ownerId: string,
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("kv", "readwrite");
  tx.objectStore("kv").put(
    { savedAt: new Date().toISOString(), data },
    workspaceKey(ownerId),
  );
  await txDone(tx);
  db.close();
}

export async function loadWorkspaceSnapshot(
  ownerId: string,
): Promise<{ savedAt: string; data: unknown } | null> {
  const db = await openDb();
  const tx = db.transaction("kv", "readonly");
  const value = await requestValue(
    tx.objectStore("kv").get(workspaceKey(ownerId)),
  );
  db.close();
  return (value as { savedAt: string; data: unknown } | undefined) ?? null;
}

export async function enqueueOutbox(
  kind: string,
  payload: unknown,
  ownerId: string,
): Promise<void> {
  const owner = requireOwnerId(ownerId);
  const db = await openDb();
  const tx = db.transaction("outbox", "readwrite");
  tx.objectStore("outbox").add({
    ownerId: owner,
    kind,
    payload,
    attempts: 0,
    status: "pending",
    createdAt: new Date().toISOString(),
  });
  await txDone(tx);
  db.close();
}

/* The offline checkout must never acknowledge a sale unless both its outbox
   record and the matching optimistic workspace are durable. One IndexedDB
   transaction makes those writes all-or-nothing. */
export async function enqueueOutboxWithWorkspace(
  kind: string,
  payload: unknown,
  ownerId: string,
  workspace: unknown,
): Promise<string> {
  const owner = requireOwnerId(ownerId);
  const savedAt = new Date().toISOString();
  const db = await openDb();
  const tx = db.transaction(["outbox", "kv"], "readwrite");
  tx.objectStore("outbox").add({
    ownerId: owner,
    kind,
    payload,
    attempts: 0,
    status: "pending",
    createdAt: savedAt,
  });
  tx.objectStore("kv").put(
    { savedAt, data: workspace },
    workspaceKey(owner),
  );
  await txDone(tx);
  db.close();
  return savedAt;
}

export async function listOutbox(ownerId: string): Promise<OutboxEntry[]> {
  const db = await openDb();
  const tx = db.transaction("outbox", "readonly");
  const rows = await requestValue(tx.objectStore("outbox").getAll());
  db.close();
  return ownedOutboxEntries(rows as OutboxEntry[], ownerId);
}

/* Success removes the entry; failure counts an attempt and parks the entry as
   "failed" once MAX_ATTEMPTS is reached so one poisoned operation can never
   block the rest of the queue forever. */
export async function resolveOutboxEntry(
  id: number,
  ownerId: string,
  ok: boolean,
  error?: string,
): Promise<void> {
  const owner = requireOwnerId(ownerId);
  const db = await openDb();
  const tx = db.transaction("outbox", "readwrite");
  const store = tx.objectStore("outbox");
  const entry = (await requestValue(store.get(id))) as OutboxEntry | undefined;
  if (entry?.ownerId === owner) {
    if (ok) {
      store.delete(id);
    } else {
      entry.attempts += 1;
      entry.lastError = error;
      if (entry.attempts >= MAX_ATTEMPTS) entry.status = "failed";
      store.put(entry);
    }
  }
  await txDone(tx);
  db.close();
}

export async function retryFailedOutboxEntries(ownerId: string): Promise<number> {
  const owner = requireOwnerId(ownerId);
  const db = await openDb();
  const tx = db.transaction("outbox", "readwrite");
  const store = tx.objectStore("outbox");
  const rows = (await requestValue(store.getAll())) as OutboxEntry[];
  const reset = resetFailedOutboxEntries(rows, owner);
  for (const entry of reset) store.put(entry);
  await txDone(tx);
  db.close();
  return reset.length;
}

export async function outboxCounts(
  ownerId: string,
): Promise<{ pending: number; failed: number }> {
  const rows = await listOutbox(ownerId);
  return {
    pending: rows.filter((row) => row.status === "pending").length,
    failed: rows.filter((row) => row.status === "failed").length,
  };
}
