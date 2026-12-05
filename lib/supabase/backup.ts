/* Driving a full backup through the signed-in staff client.
 *
 * The database half goes through the admin-only export/import RPCs; this file
 * adds the pictures: every object in the three buckets is downloaded into the
 * archive on export and uploaded back on restore. No service key is involved —
 * the staff session's own storage permissions cover all three buckets. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";
import {
  BACKUP_FORMAT,
  BACKUP_MANIFEST_PATH,
  BACKUP_STORAGE_PREFIX,
  BACKUP_VERSION,
  buildZip,
  parseBackupManifest,
  readZip,
  rewriteStorageUrls,
  type BackupManifest,
  type BackupStorageFile,
  type ZipInput,
} from "../backup";
import {
  CUSTOMER_IMAGE_BUCKET,
  CUSTOMER_IMAGE_SIGNED_URL_SECONDS,
  HERO_BANNER_BUCKET,
  PRODUCT_IMAGE_BUCKET,
} from "./storage";

type Client = SupabaseClient<Database>;

export const BACKUP_BUCKETS = [
  PRODUCT_IMAGE_BUCKET,
  HERO_BANNER_BUCKET,
  CUSTOMER_IMAGE_BUCKET,
] as const;

/* One line of progress at a time; the section shows it under the button. */
export type BackupProgress = (message: string) => void;

const LIST_PAGE = 1000;

async function listBucketFiles(
  client: Client,
  bucket: string,
): Promise<BackupStorageFile[]> {
  const files: BackupStorageFile[] = [];
  const prefixes: string[] = [""];

  while (prefixes.length) {
    const prefix = prefixes.pop() ?? "";
    let offset = 0;
    for (;;) {
      const { data, error } = await client.storage
        .from(bucket)
        .list(prefix, { limit: LIST_PAGE, offset });
      if (error) {
        throw new Error(`Unable to list ${bucket}: ${error.message}`);
      }
      for (const entry of data ?? []) {
        const path = prefix ? `${prefix}/${entry.name}` : entry.name;
        /* Folders come back without an object id; recurse into them. */
        if (!entry.id) {
          prefixes.push(path);
        } else {
          const metadata = entry.metadata as { mimetype?: string } | null;
          files.push({
            bucket,
            path,
            contentType: metadata?.mimetype ?? "application/octet-stream",
          });
        }
      }
      if (!data || data.length < LIST_PAGE) break;
      offset += data.length;
    }
  }

  return files;
}

export type BackupExport = {
  archive: Uint8Array;
  manifest: BackupManifest;
};

export async function exportFullBackup(
  client: Client,
  storageUrl: string,
  onProgress: BackupProgress,
): Promise<BackupExport> {
  onProgress("Reading every table from the database…");
  const { data, error } = await client.rpc("export_full_backup");
  if (error) throw new Error(`Unable to export the database: ${error.message}`);

  const payload = data as { tables?: Record<string, unknown[]> } | null;
  if (!payload?.tables) {
    throw new Error("The database export came back empty.");
  }

  const storageFiles: BackupStorageFile[] = [];
  for (const bucket of BACKUP_BUCKETS) {
    onProgress(`Listing pictures in ${bucket}…`);
    storageFiles.push(...(await listBucketFiles(client, bucket)));
  }

  const entries: ZipInput[] = [];
  for (const [index, file] of storageFiles.entries()) {
    onProgress(`Downloading picture ${index + 1} of ${storageFiles.length}…`);
    const { data: blob, error: downloadError } = await client.storage
      .from(file.bucket)
      .download(file.path);
    if (downloadError || !blob) {
      throw new Error(
        `Unable to download ${file.bucket}/${file.path}: ${downloadError?.message ?? "no data"}`,
      );
    }
    entries.push({
      path: `${BACKUP_STORAGE_PREFIX}${file.bucket}/${file.path}`,
      data: new Uint8Array(await blob.arrayBuffer()),
    });
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    storageUrl,
    tables: payload.tables,
    storageFiles,
  };

  onProgress("Packing the backup file…");
  const archive = await buildZip([
    {
      path: BACKUP_MANIFEST_PATH,
      data: new TextEncoder().encode(JSON.stringify(manifest)),
    },
    ...entries,
  ]);

  return { archive, manifest };
}

export type BackupArchive = {
  manifest: BackupManifest;
  files: Map<string, Uint8Array>;
};

export async function openBackupArchive(
  data: ArrayBuffer,
): Promise<BackupArchive> {
  const files = await readZip(data);
  const manifestBytes = files.get(BACKUP_MANIFEST_PATH);
  if (!manifestBytes) {
    throw new Error("This is not an Adhel Mart backup file.");
  }
  return {
    manifest: parseBackupManifest(new TextDecoder().decode(manifestBytes)),
    files,
  };
}

export type RestoreResult = {
  tables: Record<string, number>;
  uploaded: number;
  /* Objects the archive named but could not deliver, for the report. */
  failedUploads: string[];
};

export async function restoreFullBackup(
  client: Client,
  storageUrl: string,
  archive: BackupArchive,
  onProgress: BackupProgress,
): Promise<RestoreResult> {
  /* Rows still point their picture URLs at the server the backup came from;
     aim them here before they are written. */
  const tables = rewriteStorageUrls(
    archive.manifest.tables,
    archive.manifest.storageUrl,
    storageUrl,
  );

  onProgress("Restoring the database…");
  const { data, error } = await client.rpc("import_full_backup", {
    payload: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      tables: tables as Json,
    },
  });
  if (error) throw new Error(`Unable to restore the database: ${error.message}`);

  const counts =
    (data as { tables?: Record<string, number> } | null)?.tables ?? {};

  let uploaded = 0;
  const failedUploads: string[] = [];
  for (const [index, file] of archive.manifest.storageFiles.entries()) {
    const label = `${file.bucket}/${file.path}`;
    onProgress(
      `Uploading picture ${index + 1} of ${archive.manifest.storageFiles.length}…`,
    );
    const bytes = archive.files.get(
      `${BACKUP_STORAGE_PREFIX}${file.bucket}/${file.path}`,
    );
    if (!bytes) {
      failedUploads.push(label);
      continue;
    }
    /* Personal photos keep their short cache policy; public art keeps the
       immutable-key year, matching how the portal uploads them. */
    const cacheControl =
      file.bucket === CUSTOMER_IMAGE_BUCKET
        ? String(CUSTOMER_IMAGE_SIGNED_URL_SECONDS)
        : "31536000";
    const { error: uploadError } = await client.storage
      .from(file.bucket)
      .upload(file.path, new Blob([bytes as BlobPart], { type: file.contentType }), {
        cacheControl,
        contentType: file.contentType,
        upsert: true,
      });
    if (uploadError) {
      failedUploads.push(label);
    } else {
      uploaded += 1;
    }
  }

  return { tables: counts, uploaded, failedUploads };
}
