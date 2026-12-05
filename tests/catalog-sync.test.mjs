import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { default: authoredProducts } = await import(
  new URL("../data/products/products.js", import.meta.url).href
);

const seed = await readFile(new URL("../supabase/seed.sql", import.meta.url), "utf8");

test("every authored product carries the SKU that joins it to Supabase", () => {
  assert.ok(authoredProducts.length > 0, "the authored catalog is empty");

  const seen = new Set();
  for (const product of authoredProducts) {
    assert.ok(product.sku, `${product.name} is missing a sku`);
    assert.equal(
      product.sku,
      product.sku.toUpperCase(),
      `${product.sku} must be upper case to match create_catalog_item`,
    );
    assert.ok(!seen.has(product.sku), `${product.sku} is used twice`);
    seen.add(product.sku);
  }
});

test("the seed provisions every authored SKU", () => {
  for (const product of authoredProducts) {
    assert.ok(
      seed.includes(`'${product.sku}'`),
      `supabase/seed.sql does not provision ${product.sku}`,
    );
  }
});

test("the customer runtime never imports the authored seed catalog", async () => {
  const [dataSource, commerceSource, catalogSource] = await Promise.all([
    readFile(new URL("../app/data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/commerce-context.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/supabase/catalog.ts", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(dataSource, /data\/products\/products/);
  assert.doesNotMatch(commerceSource, /authoredBySku|PREVIEW-|adhel-preview-order/);
  assert.doesNotMatch(catalogSource, /authoredBySku|authored\?\./);
  assert.match(catalogSource, /toStorefrontProducts\(catalog: StorefrontCatalog\)/);
});

test("the storefront catalog RPC is readable before a shopper signs in", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260727000900_storefront_catalog.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /create or replace function private\.get_storefront_catalog/);
  assert.match(migration, /security definer/);
  // A definer function bypasses row-level security, so the status filters are
  // the only thing keeping draft and archived products off the storefront.
  assert.match(migration, /p\.status = 'active'/);
  assert.match(migration, /v\.status = 'active'/);
  assert.match(
    migration,
    /grant execute on function public\.get_storefront_catalog\(\) to anon, authenticated/,
  );
  assert.match(migration, /alter table public\.products replica identity full/);
});

test("editing a catalog item cannot change the SKU that carts resolve through", async () => {
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20260727000900_storefront_catalog.sql",
      import.meta.url,
    ),
    "utf8",
  );

  const updateBody = migration.slice(
    migration.indexOf("create or replace function private.update_catalog_item"),
    migration.indexOf("create or replace function public.update_catalog_item"),
  );

  assert.ok(updateBody.length > 0, "update_catalog_item is missing");
  assert.doesNotMatch(updateBody, /set[\s\S]*?\bsku\b\s*=/);
  assert.match(updateBody, /Only an administrator or manager can edit catalog items/);
});
