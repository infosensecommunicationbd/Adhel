import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/* lib/mcp/tools.ts imports "server-only", which does not resolve outside a
   bundler, so these read the source the way the migration and assistant
   suites do. That is enough for the invariants worth guarding: this file is
   2,900 lines of tools that mutate the live shop, and every bug found in it
   so far was a rule broken in the text rather than a wrong computation. */
const tools = await readFile(
  new URL("../lib/mcp/tools.ts", import.meta.url),
  "utf8",
);
const auth = await readFile(
  new URL("../lib/mcp/auth.ts", import.meta.url),
  "utf8",
);
const images = await readFile(
  new URL("../lib/mcp/images.ts", import.meta.url),
  "utf8",
);
const route = await readFile(
  new URL("../app/api/mcp/route.ts", import.meta.url),
  "utf8",
);

/* Comments discuss these literals by name; only what the code produces
   counts. */
function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}
const toolsCode = withoutComments(tools);

const toolNames = [...tools.matchAll(/^ {4}name: "([a-z_]+)",$/gm)].map(
  (match) => match[1],
);

test("every tool is registered once", () => {
  assert.ok(toolNames.length >= 60, `only ${toolNames.length} tools found`);
  assert.equal(
    new Set(toolNames).size,
    toolNames.length,
    "two tools share a name; findTool would reach only the first",
  );
});

/* The connector is only as safe as the caller it runs as: an inactive account
   or a manager must not drive the shop through it. */
test("only an active admin may use the connector", () => {
  assert.match(auth, /allowedMcpRoles[^;]*"admin"/s);
  assert.doesNotMatch(auth, /allowedMcpRoles[^;]*"manager"/s);
  assert.match(auth, /is_active/);
});

/* Every read and write must ride the caller's own token so RLS and the role
   guards in the SQL still apply. A tool that built its own client, or reached
   for a service key, would quietly become an admin bypass. */
test("no tool builds its own Supabase client or reads secrets", () => {
  assert.doesNotMatch(tools, /createClient\(/);
  assert.doesNotMatch(tools, /process\.env/);
  assert.doesNotMatch(tools, /SERVICE_ROLE/i);
});

/* A scan or a SKU lookup must match exactly. % and _ are wildcards inside an
   ilike pattern, so an unescaped one turns an exact lookup into a fuzzy one
   and lets a mutation land on a lookalike variant. */
test("every ilike pattern escapes the value it matches", () => {
  const patterns = [...toolsCode.matchAll(/\.ilike\(\s*"[a-z_]+",\s*([^)]+)\)/g)];
  assert.ok(patterns.length >= 8, "ilike call sites not found");
  for (const [call, value] of patterns) {
    assert.match(
      value,
      /likeLiteral\(/,
      `ilike pattern is not escaped with likeLiteral: ${call.trim()}`,
    );
  }
});

/* The workspace substitutes display labels for null columns so the portal's
   tables read well. Returning those as data is the filler the connector must
   never emit, and a model that echoes them back writes them in for real. */
test("list tools never hand back the portal's display placeholders", () => {
  for (const placeholder of [
    "Not assigned",
    "Uncategorised",
    "Unknown supplier",
    "Not set",
  ]) {
    /* The literal is allowed only where it is being stripped back out —
       named as what to remove, never produced as a value. */
    for (const match of toolsCode.matchAll(
      new RegExp(`"${placeholder}"`, "g"),
    )) {
      const before = toolsCode.slice(Math.max(0, match.index - 90), match.index);
      assert.ok(
        /placeholderless\([^)]*$/.test(before) ||
          /=== $/.test(before) ||
          /!== $/.test(before),
        `"${placeholder}" is produced as a value near: ${toolsCode
          .slice(Math.max(0, match.index - 70), match.index + 20)
          .trim()
          .replace(/\s+/g, " ")}`,
      );
    }
  }
});

/* Both of these replace everything they are given. An empty array is valid
   input and clears the storefront, which is also what a model produces when
   it loses the array on the way through. */
test("the replace-all storefront saves refuse to empty themselves silently", () => {
  assert.match(tools, /confirm_remove_all_slides/);
  assert.match(tools, /confirm_remove_all_sections/);
});

/* The rule this repo keeps having to relearn: a staff action with no tool
   means the owner asks for something, is told it happened, and the shop is
   not in that state. */
test("every staff capability has a tool", () => {
  for (const name of [
    "get_delivery_settings",
    "set_delivery_settings",
    "get_backup_summary",
    "update_product_details",
    "add_vendor_product",
    "add_vendor_brand_image",
    "remove_vendor_brand_image",
    "get_customer_photo",
    "set_product_barcode",
    "find_product_by_barcode",
    "create_sale",
    "receive_purchase_order",
    "update_purchase_order",
    "delete_purchase_order",
    "get_promo_popup",
    "save_promo_popup",
    "get_site_links",
    "save_site_links",
    "add_promo_popup_slide",
    "remove_promo_popup_slide",
    "list_coupons",
    "create_coupon",
    "update_coupon",
    "delete_coupon",
  ]) {
    assert.ok(toolNames.includes(name), `${name} is missing from the registry`);
  }
});

/* A field that can be written and never read back is a dead end. */
test("what the tools can write, they can read back", () => {
  const listProducts = tools.slice(
    tools.indexOf('name: "list_products"'),
    tools.indexOf('name: "create_product"'),
  );
  for (const field of ["featured", "description", "image_url"]) {
    assert.match(listProducts, new RegExp(`${field}:`), `list_products drops ${field}`);
  }
  const listVendors = tools.slice(
    tools.indexOf('name: "list_vendors"'),
    tools.indexOf('name: "create_vendor"'),
  );
  for (const field of ["logo_url", "brand_images"]) {
    assert.match(listVendors, new RegExp(`${field}:`), `list_vendors drops ${field}`);
  }
});

/* Symbology is decided in one place so a scanned EAN-13 is filed the same way
   whichever door it came through. */
test("no tool hardcodes a barcode symbology", () => {
  assert.match(tools, /inferBarcodeSymbology/);
  const hardcoded = tools.match(/symbology:\s*"(?!MANUAL)[A-Z0-9_]+"/g) ?? [];
  assert.deepEqual(hardcoded, []);
});

/* The URL is chosen by whoever is talking to the model, and the og:image hop
   lets an attacker-controlled page choose the second one. */
test("image fetching is bounded and cannot reach the private network", () => {
  assert.match(images, /assertReachableHost/);
  assert.match(images, /169\.254|link-local/);
  assert.match(images, /AbortSignal\.timeout/);
  assert.match(images, /redirect: "manual"/);
  /* The cap has to stop the read, not measure it once it is already in memory. */
  assert.match(images, /readCapped/);
  assert.doesNotMatch(images, /await response\.arrayBuffer\(\);\s*\n\s*return toFetchedImage/);
});

/* A write that did not happen must not come back shaped like a success. */
test("a failed write raises rather than reporting itself as done", () => {
  assert.match(
    tools,
    /if \(!saved\) \{\s*throw new Error\(/,
    "set_order_notes must throw when the RPC is absent",
  );
  assert.match(
    tools,
    /description was not saved/,
    "create_product must throw rather than echo a description it skipped",
  );
});

test("the connector says what it cannot do", async () => {
  /* The guidance moved to lib/mcp/instructions.ts so the Telegram agent
     reads the same words; the route must still hand it to clients. */
  const instructions = await readFile(
    new URL("../lib/mcp/instructions.ts", import.meta.url),
    "utf8",
  );
  assert.match(instructions, /update_product_details/);
  assert.match(instructions, /backup/i);
  assert.match(route, /instructions: MCP_INSTRUCTIONS/);
});

/* The listing assistant is reachable from the connector too, and the draft
   it hands back is only a draft: the tool must never write it. */
test("the connector can draft listing copy without saving it", () => {
  assert.ok(toolNames.includes("draft_product_listing"));
  const start = toolsCode.indexOf('name: "draft_product_listing"');
  const end = toolsCode.indexOf("/* ----- categories ----- */", start);
  const block = toolsCode.slice(start, end);
  assert.ok(block.includes("draftProductListing("));
  assert.ok(!block.includes("setProduct"));
  assert.ok(block.includes("saved: false"));
});

/* A field the portal can write has to be writable and readable here too. */
test("the listing fields ride every product tool that creates or edits a product", () => {
  const spreads = toolsCode.split("...listingProps,").length - 1;
  assert.ok(spreads >= 3, `listingProps is spread ${spreads} times`);
  assert.ok(toolsCode.includes("setProductListing(ctx.client, productId, listing)"));
  assert.ok(toolsCode.includes("seo_title: item.seoTitle || undefined"));
  assert.ok(toolsCode.includes("seo_title: found.product.seo_title || undefined"));
  assert.ok(!toolsCode.includes("setProductDescription("));
});
