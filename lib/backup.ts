/* The portable full-backup archive: one ZIP holding backup.json (every
 * database table as rows) and storage/<bucket>/<key> (every uploaded picture).
 *
 * Deliberately dependency-free, like lib/spreadsheet.ts: the browser, the
 * Cloudflare Worker, and node in the test suite all ship CompressionStream
 * and DecompressionStream, so the whole archive format is a couple of hundred
 * lines instead of a zip library in the bundle. Everything here is pure at the
 * call boundary (bytes in, bytes out) so the tests exercise it without a DOM;
 * talking to Supabase is lib/supabase/backup.ts's job. */

export const BACKUP_FORMAT = "adhel-mart-full-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_MANIFEST_PATH = "backup.json";
export const BACKUP_STORAGE_PREFIX = "storage/";

export type BackupStorageFile = {
  bucket: string;
  /* Object key inside the bucket, e.g. "products/uuid.webp". The bytes live
     in the archive at storage/<bucket>/<path>. */
  path: string;
  contentType: string;
};

export type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  /* The Supabase project URL the backup came from. Rows carry absolute image
     URLs pointing at this origin; a restore onto a different server rewrites
     them to the new origin. */
  storageUrl: string;
  /* Table name → every row, exactly as export_full_backup returned them. */
  tables: Record<string, unknown[]>;
  storageFiles: BackupStorageFile[];
};

export function backupFileName(created: Date): string {
  return `adhel-mart-backup-${created.toISOString().slice(0, 10)}.zip`;
}

/* Throws a message staff can act on rather than a JSON stack trace. */
export function parseBackupManifest(text: string): BackupManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("This file's backup.json is not readable.");
  }
  const manifest = parsed as Partial<BackupManifest> | null;
  if (!manifest || manifest.format !== BACKUP_FORMAT) {
    throw new Error("This is not an Adhel Mart backup file.");
  }
  if (manifest.version !== BACKUP_VERSION) {
    throw new Error(
      `This backup uses format version ${String(manifest.version)}, which this portal cannot restore.`,
    );
  }
  if (
    typeof manifest.storageUrl !== "string" ||
    typeof manifest.tables !== "object" ||
    manifest.tables === null ||
    Array.isArray(manifest.tables) ||
    !Array.isArray(manifest.storageFiles)
  ) {
    throw new Error("This backup file is incomplete and cannot be restored.");
  }
  return manifest as BackupManifest;
}

export function manifestSummary(manifest: BackupManifest): {
  tables: number;
  rows: number;
  files: number;
} {
  const tableNames = Object.keys(manifest.tables);
  return {
    tables: tableNames.length,
    rows: tableNames.reduce(
      (sum, name) => sum + (manifest.tables[name]?.length ?? 0),
      0,
    ),
    files: manifest.storageFiles.length,
  };
}

/* Rows store absolute picture URLs (product images, hero slides, vendor
   logos). Restoring onto a different Supabase project must point them at the
   new project or every picture keeps loading from the server being retired.
   The origins are https URLs, which JSON encodes without escapes, so a
   substring pass over the serialized rows reaches every column at once. */
export function rewriteStorageUrls<T>(
  tables: T,
  fromUrl: string,
  toUrl: string,
): T {
  const from = fromUrl.replace(/\/+$/, "");
  const to = toUrl.replace(/\/+$/, "");
  if (!from || from === to) return tables;
  return JSON.parse(JSON.stringify(tables).split(from).join(to)) as T;
}

/* ---------------------------------------------------------------------- zip */

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = crcTable[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function throughStream(
  bytes: Uint8Array,
  transform: {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<BufferSource>;
  },
): Promise<Uint8Array> {
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      /* These bytes always sit on a plain ArrayBuffer (fetch/file reads);
         the assertion only narrows away the SharedArrayBuffer half of
         Uint8Array's default type argument, which enqueue rejects. */
      controller.enqueue(bytes as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  const reader = source.pipeThrough(transform).getReader();

  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }

  const joined = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.length;
  }
  return joined;
}

export type ZipInput = {
  path: string;
  data: Uint8Array;
};

/* Writes a plain ZIP: deflate when it helps, store when it does not (images
   are already compressed and only grow). Names are UTF-8 (general-purpose
   flag bit 11); timestamps are fixed so identical content produces identical
   bytes, which keeps the tests honest. */
export async function buildZip(entries: ZipInput[]): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const crc = crc32(entry.data);
    const deflated = await throughStream(
      entry.data,
      new CompressionStream("deflate-raw"),
    );
    const useDeflate = deflated.length < entry.data.length;
    const stored = useDeflate ? deflated : entry.data;
    const method = useDeflate ? 8 : 0;

    const local = new Uint8Array(30 + name.length + stored.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true); // version needed to extract
    view.setUint16(6, 0x0800, true); // names are UTF-8
    view.setUint16(8, method, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, stored.length, true);
    view.setUint32(22, entry.data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(stored, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true); // version made by
    centralView.setUint16(6, 20, true); // version needed to extract
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, stored.length, true);
    centralView.setUint32(24, entry.data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);

    offset += local.length;
  }

  const directoryStart = offset;
  const directorySize = centrals.reduce((sum, block) => sum + block.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, directorySize, true);
  eocdView.setUint32(16, directoryStart, true);

  const total = directoryStart + directorySize + eocd.length;
  const archive = new Uint8Array(total);
  let at = 0;
  for (const block of [...locals, ...centrals, eocd]) {
    archive.set(block, at);
    at += block.length;
  }
  return archive;
}

/* Reads the central directory rather than scanning local headers, the same
   way lib/spreadsheet.ts reads workbooks, but returns raw bytes: half the
   archive is pictures, not text. */
export async function readZip(
  data: ArrayBuffer,
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(data);
  const decoder = new TextDecoder();
  const length = view.byteLength;

  let eocd = -1;
  const earliest = Math.max(0, length - 66_000);
  for (let at = length - 22; at >= earliest; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error("This is not a readable backup file.");

  const entryCount = view.getUint16(eocd + 10, true);
  let directoryOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || directoryOffset === 0xffffffff) {
    throw new Error("This backup archive is too large to read.");
  }

  const files = new Map<string, Uint8Array>();
  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(directoryOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(directoryOffset + 10, true);
    const compressedSize = view.getUint32(directoryOffset + 20, true);
    const nameLength = view.getUint16(directoryOffset + 28, true);
    const extraLength = view.getUint16(directoryOffset + 30, true);
    const commentLength = view.getUint16(directoryOffset + 32, true);
    const localHeaderOffset = view.getUint32(directoryOffset + 42, true);
    const name = decoder.decode(
      new Uint8Array(data, directoryOffset + 46, nameLength),
    );

    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error("This backup file is damaged.");
    }
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const start = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const bytes = new Uint8Array(data.slice(start, start + compressedSize));

    if (method === 0) {
      files.set(name, bytes);
    } else if (method === 8) {
      files.set(
        name,
        await throughStream(bytes, new DecompressionStream("deflate-raw")),
      );
    } else {
      throw new Error("This backup uses an unsupported compression method.");
    }

    directoryOffset += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}
