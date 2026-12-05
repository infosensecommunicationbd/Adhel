/* No "use client" directive: shared by the portal (browser File uploads) and
   the MCP server (Workers also expose File/Blob/crypto.randomUUID). */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

type Client = SupabaseClient<Database>;

export const HERO_BANNER_BUCKET = "hero-banners";
export const HERO_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const HERO_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/* Advisory only. The bucket's own allowed_mime_types and file_size_limit are
   what actually enforce this, because a browser check is trivially bypassed;
   this exists to fail fast with a readable message. */
export function validateHeroImage(file: File): string | null {
  if (!EXTENSION_BY_TYPE[file.type]) {
    return "Choose a JPG, PNG, or WebP image.";
  }
  if (file.size > HERO_IMAGE_MAX_BYTES) {
    return "That image is larger than 10 MB. Choose a smaller file.";
  }
  return null;
}

export function heroImagePublicUrl(client: Client, path: string): string {
  /* getPublicUrl resolves a URL from configuration and never round-trips, so
     unlike every other call in this folder it returns no error to check. */
  const { data } = client.storage.from(HERO_BANNER_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

/* The key is random and the extension comes from the reported MIME type, never
   from file.name, which is user-supplied and may be absent or contain path
   separators. Keys are immutable: replacing a slide image writes a new object,
   so the long cache header can never serve a stale picture. */
export async function uploadHeroImage(
  client: Client,
  file: File,
): Promise<{ path: string; publicUrl: string }> {
  const problem = validateHeroImage(file);
  if (problem) throw new Error(problem);

  const path = `slides/${crypto.randomUUID()}.${EXTENSION_BY_TYPE[file.type]}`;
  const { error } = await client.storage
    .from(HERO_BANNER_BUCKET)
    .upload(path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });

  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  return { path, publicUrl: heroImagePublicUrl(client, path) };
}

/* The hero, the homepage blocks, and the pop-up offer share one bucket under
   their own prefixes, and each editor may retire a file it stops pointing
   at. A slide or block can be pointed at another feature's picture through
   the connector, so a retire is limited to the caller's own prefix: the
   others' files are never deleted from here. */
export type BannerPrefix = "slides" | "homepage" | "popup";

export function bannerPathsUnder(
  prefix: BannerPrefix,
  paths: Array<string | null | undefined>,
): string[] {
  return paths.filter(
    (path): path is string =>
      typeof path === "string" && path.startsWith(`${prefix}/`),
  );
}

/* Pictures for the editable homepage blocks (the promise banner's photos and
   the offer banner's artwork) share the hero-banners bucket under their own
   prefix: the same ceiling and allow-list suit them, staff already hold write
   access, and removeHeroImages works on any key in the bucket. */
export async function uploadHomepageImage(
  client: Client,
  file: File,
): Promise<{ path: string; publicUrl: string }> {
  const problem = validateHeroImage(file);
  if (problem) throw new Error(problem);

  const path = `homepage/${crypto.randomUUID()}.${EXTENSION_BY_TYPE[file.type]}`;
  const { error } = await client.storage
    .from(HERO_BANNER_BUCKET)
    .upload(path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });

  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  return { path, publicUrl: heroImagePublicUrl(client, path) };
}

/* Pop-up offer pictures: the same bucket and rules as the homepage blocks,
   under their own prefix so a retired campaign's files are easy to tell
   apart from the banner's. */
export async function uploadPromoImage(
  client: Client,
  file: File,
): Promise<{ path: string; publicUrl: string }> {
  const problem = validateHeroImage(file);
  if (problem) throw new Error(problem);

  const path = `popup/${crypto.randomUUID()}.${EXTENSION_BY_TYPE[file.type]}`;
  const { error } = await client.storage
    .from(HERO_BANNER_BUCKET)
    .upload(path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });

  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  return { path, publicUrl: heroImagePublicUrl(client, path) };
}

/* Product photos share the pre-existing product-images bucket (5 MB ceiling,
   same MIME allow-list, public read). Keys are immutable for the same
   cache-freshness reason as hero slides. */
export const PRODUCT_IMAGE_BUCKET = "product-images";
export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export function validateProductImage(file: File): string | null {
  if (!EXTENSION_BY_TYPE[file.type]) {
    return "Choose a JPG, PNG, or WebP image.";
  }
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
    return "That image is larger than 5 MB. Choose a smaller file.";
  }
  return null;
}

export async function uploadProductImage(
  client: Client,
  file: File,
): Promise<{ path: string; publicUrl: string }> {
  const problem = validateProductImage(file);
  if (problem) throw new Error(problem);

  const path = `products/${crypto.randomUUID()}.${EXTENSION_BY_TYPE[file.type]}`;
  const { error } = await client.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });

  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  const { data } = client.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
  return { path, publicUrl: data.publicUrl };
}

/* Vendor art shares the product-images bucket (same size ceiling and MIME
   allow-list, and staff already hold write access to it). The two prefixes
   keep the vendor's own picture apart from the pictures of the companies
   whose products they carry. */
export async function uploadVendorImage(
  client: Client,
  file: File,
  kind: "logo" | "brand",
): Promise<{ path: string; publicUrl: string }> {
  const problem = validateProductImage(file);
  if (problem) throw new Error(problem);

  const prefix = kind === "logo" ? "vendor-logos" : "vendor-brands";
  const path = `${prefix}/${crypto.randomUUID()}.${EXTENSION_BY_TYPE[file.type]}`;
  const { error } = await client.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });

  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  const { data } = client.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
  return { path, publicUrl: data.publicUrl };
}

/* Customer portraits are personal data and must never enter the public
   product-images bucket. They use a private bucket, are partitioned by the
   customer's stable database ID, and are displayed only through short-lived
   signed URLs. */
export const CUSTOMER_IMAGE_BUCKET = "customer-images";
export const CUSTOMER_IMAGE_SIGNED_URL_SECONDS = 60 * 60;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isLegacyCustomerImageUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function customerImageObjectPath(
  customerId: string,
  mimeType: string,
  objectId = crypto.randomUUID(),
): string {
  if (!UUID_PATTERN.test(customerId)) {
    throw new Error("Save the customer before adding a photo.");
  }
  if (!UUID_PATTERN.test(objectId)) {
    throw new Error("Unable to create a safe customer image path.");
  }
  const extension = EXTENSION_BY_TYPE[mimeType];
  if (!extension) throw new Error("Choose a JPG, PNG, or WebP image.");
  return `${customerId}/${objectId}.${extension}`;
}

export async function customerImageSignedUrl(
  client: Client,
  path: string,
): Promise<string> {
  const { data, error } = await client.storage
    .from(CUSTOMER_IMAGE_BUCKET)
    .createSignedUrl(path, CUSTOMER_IMAGE_SIGNED_URL_SECONDS);
  if (error) {
    throw new Error(`Unable to open the customer image: ${error.message}`);
  }
  return data.signedUrl;
}

export async function uploadCustomerImage(
  client: Client,
  customerId: string,
  file: File,
): Promise<{ path: string; signedUrl: string }> {
  const problem = validateProductImage(file);
  if (problem) throw new Error(problem);

  const path = customerImageObjectPath(customerId, file.type);
  const { error } = await client.storage
    .from(CUSTOMER_IMAGE_BUCKET)
    .upload(path, file, {
      /* Do not give personal data the year-long public-art cache policy. */
      cacheControl: String(CUSTOMER_IMAGE_SIGNED_URL_SECONDS),
      contentType: file.type,
      upsert: false,
    });

  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  return { path, signedUrl: await customerImageSignedUrl(client, path) };
}

export async function removeHeroImages(
  client: Client,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await client.storage
    .from(HERO_BANNER_BUCKET)
    .remove(paths);
  if (error) throw new Error(`Unable to remove the image: ${error.message}`);
}
