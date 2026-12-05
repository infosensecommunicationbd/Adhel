import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CUSTOMER_IMAGE_BUCKET,
  CUSTOMER_IMAGE_SIGNED_URL_SECONDS,
  customerImageObjectPath,
  isLegacyCustomerImageUrl,
} from "../lib/supabase/storage.ts";

const migration = await readFile(
  new URL(
    "../supabase/migrations/20260806001500_customer_image_privacy.sql",
    import.meta.url,
  ),
  "utf8",
);

test("customer image keys require a stable customer UUID", () => {
  const customerId = "4fcb5d4e-2789-4d98-8b2e-12639496bb12";
  const objectId = "ec7a1bb0-708b-42ce-9998-7b523267badf";
  assert.equal(
    customerImageObjectPath(customerId, "image/webp", objectId),
    `${customerId}/${objectId}.webp`,
  );
  assert.throws(
    () => customerImageObjectPath("Samira", "image/webp", objectId),
    /save the customer/i,
  );
  assert.throws(
    () => customerImageObjectPath(customerId, "image/webp", "../portrait"),
    /safe customer image path/i,
  );
  assert.throws(
    () => customerImageObjectPath(customerId, "image/svg+xml", objectId),
    /JPG, PNG, or WebP/i,
  );
  assert.equal(CUSTOMER_IMAGE_BUCKET, "customer-images");
  assert.ok(CUSTOMER_IMAGE_SIGNED_URL_SECONDS <= 60 * 60);
});

test("only http(s) values are recognized as legacy public customer photos", () => {
  assert.equal(isLegacyCustomerImageUrl("https://legacy.test/customer.webp"), true);
  assert.equal(isLegacyCustomerImageUrl(" HTTP://legacy.test/customer.jpg "), true);
  assert.equal(isLegacyCustomerImageUrl("customer-id/customer.webp"), false);
  assert.equal(isLegacyCustomerImageUrl("data:image/png;base64,unsafe"), false);
});

test("customer media migration creates private staff-only storage", () => {
  assert.match(
    migration,
    /values\s*\(\s*'customer-images',\s*'customer-images',\s*false,/i,
  );
  for (const action of ["select", "insert", "update", "delete"]) {
    assert.match(
      migration,
      new RegExp(
        `customer_images_storage_staff_[\\s\\S]+on storage\\.objects for ${action}[\\s\\S]+private\\.is_staff\\(\\)`,
        "i",
      ),
    );
  }
  assert.match(
    migration,
    /product_images_storage_manager_insert[\s\S]+foldername\(name\)[\s\S]+<> 'customers'/i,
  );
  assert.doesNotMatch(
    migration,
    /delete\s+from\s+storage\.objects|delete\s+from\s+storage\.buckets/i,
  );
});

test("photo RPCs use customer UUID and private paths, never display names", () => {
  assert.match(
    migration,
    /drop function if exists public\.set_customer_photo\(text, text\)/i,
  );
  assert.match(
    migration,
    /function public\.set_customer_photo\(\s*customer_id uuid,\s*new_photo_path text/i,
  );
  assert.match(
    migration,
    /split_part\(v_path, '\/', 1\) <> customer_id::text/i,
  );
  assert.match(
    migration,
    /storage\.objects[\s\S]+bucket_id = 'customer-images'[\s\S]+o\.name = v_path/i,
  );
  assert.match(
    migration,
    /returns table \(customer_id uuid, photo_path text\)/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.set_customer_photo\(uuid, text\)\s+to authenticated/i,
  );
  assert.doesNotMatch(
    migration,
    /grant execute on function public\.set_customer_photo[^;]+to anon/i,
  );
});

test("staff source signs private paths and wires photos by returned customer ID", async () => {
  const [storageSource, adminSource, pageSource, operations] = await Promise.all([
    readFile(new URL("../lib/supabase/storage.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/supabase/admin.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../OPERATIONS.md", import.meta.url), "utf8"),
  ]);

  const customerStorage = storageSource.slice(
    storageSource.indexOf("Customer portraits are personal data"),
    storageSource.indexOf("export async function removeHeroImages"),
  );
  assert.match(customerStorage, /CUSTOMER_IMAGE_BUCKET/);
  assert.match(customerStorage, /createSignedUrl/);
  assert.doesNotMatch(customerStorage, /PRODUCT_IMAGE_BUCKET|getPublicUrl/);

  assert.match(adminSource, /customer_id: customerId/);
  assert.match(adminSource, /new_photo_path: photoPath/);
  assert.match(adminSource, /byCustomerId\[row\.customer_id\]/);
  assert.match(adminSource, /customerImageSignedUrl\(\s*client,\s*path,?\s*\)/);

  assert.match(pageSource, /customerPhotos\[customer\.id\]/);
  assert.match(pageSource, /createdCustomer\.customer_id/);
  assert.match(pageSource, /saleResult\.customer_id/);
  assert.doesNotMatch(pageSource, /customerPhotos\[customer\.name\]/);
  assert.match(operations, /Legacy public customer-photo cleanup/);
  assert.match(operations, /Never bulk-delete the `customers\/` prefix/i);
});
