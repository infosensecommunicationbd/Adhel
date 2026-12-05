import assert from "node:assert/strict";
import test from "node:test";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  backupFileName,
  buildZip,
  crc32,
  manifestSummary,
  parseBackupManifest,
  readZip,
  rewriteStorageUrls,
} from "../lib/backup.ts";

function sampleManifest() {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: "2026-08-19T00:00:00.000Z",
    storageUrl: "https://old-project.supabase.co",
    tables: {
      products: [{ id: "p1" }, { id: "p2" }],
      orders: [{ id: "o1" }],
    },
    storageFiles: [
      { bucket: "product-images", path: "products/a.webp", contentType: "image/webp" },
    ],
  };
}

test("a backup archive round-trips text, binary, and unicode names", async () => {
  const text = new TextEncoder().encode(
    "row,row,row your boat ".repeat(200),
  );
  /* Deterministic bytes that deflate cannot shrink, so the store path runs. */
  const noise = new Uint8Array(4096);
  let seed = 7;
  for (let index = 0; index < noise.length; index += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    noise[index] = seed & 0xff;
  }

  const archive = await buildZip([
    { path: "backup.json", data: text },
    { path: "storage/product-images/ছবি.webp", data: noise },
    { path: "empty.bin", data: new Uint8Array(0) },
  ]);

  const files = await readZip(archive.buffer);
  assert.equal(files.size, 3);
  assert.deepEqual(files.get("backup.json"), text);
  assert.deepEqual(files.get("storage/product-images/ছবি.webp"), noise);
  assert.equal(files.get("empty.bin")?.length, 0);
});

test("reading something that is not a zip fails with a readable message", async () => {
  await assert.rejects(
    () => readZip(new TextEncoder().encode("not a zip at all").buffer),
    /not a readable backup file/i,
  );
});

test("crc32 matches the reference value for a known string", () => {
  /* "123456789" → 0xCBF43926 is the standard CRC-32 check value. */
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("the manifest parser accepts a real manifest and names its counts", () => {
  const manifest = parseBackupManifest(JSON.stringify(sampleManifest()));
  const summary = manifestSummary(manifest);
  assert.equal(summary.tables, 2);
  assert.equal(summary.rows, 3);
  assert.equal(summary.files, 1);
});

test("the manifest parser refuses foreign or newer files", () => {
  assert.throws(
    () => parseBackupManifest("{ nope"),
    /not readable/i,
  );
  assert.throws(
    () => parseBackupManifest(JSON.stringify({ format: "other" })),
    /not an Adhel Mart backup/i,
  );
  assert.throws(
    () =>
      parseBackupManifest(
        JSON.stringify({ ...sampleManifest(), version: 99 }),
      ),
    /format version 99/i,
  );
  assert.throws(
    () =>
      parseBackupManifest(
        JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION }),
      ),
    /incomplete/i,
  );
});

test("restoring onto a new project rewrites every stored picture URL", () => {
  const tables = {
    products: [
      {
        image_url:
          "https://old-project.supabase.co/storage/v1/object/public/product-images/products/a.webp",
      },
      { image_url: null },
    ],
    hero_banner_slides: [
      {
        image_url:
          "https://old-project.supabase.co/storage/v1/object/public/hero-banners/slides/b.webp",
        heading: "No URL here",
      },
    ],
  };

  const rewritten = rewriteStorageUrls(
    tables,
    "https://old-project.supabase.co",
    "https://new-project.supabase.co/",
  );

  assert.match(rewritten.products[0].image_url, /^https:\/\/new-project\.supabase\.co\//);
  assert.equal(rewritten.products[1].image_url, null);
  assert.match(
    rewritten.hero_banner_slides[0].image_url,
    /^https:\/\/new-project\.supabase\.co\//,
  );
  assert.equal(rewritten.hero_banner_slides[0].heading, "No URL here");

  /* Same origin on both sides is a no-op, not a mangled document. */
  const unchanged = rewriteStorageUrls(
    tables,
    "https://old-project.supabase.co",
    "https://old-project.supabase.co",
  );
  assert.deepEqual(unchanged, tables);
});

test("the backup file is named for its day", () => {
  assert.equal(
    backupFileName(new Date("2026-08-19T10:30:00Z")),
    "adhel-mart-backup-2026-08-19.zip",
  );
});
