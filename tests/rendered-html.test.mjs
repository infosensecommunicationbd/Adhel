import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { formatBdt, standardDeliveryFee } from "../lib/commerce-totals.ts";

/* Free delivery is switched off, so no shopper-facing page may promise it in
   any of the phrasings the pages used to carry. */
const FREE_DELIVERY_COPY = /free (delivery|over|once|from)|becomes free|deliver(ed|y) free/i;

const projectRoot = new URL("../", import.meta.url);

async function render(path = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the Adhel Mart storefront", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /Adhel Mart/);
  assert.match(html, /Loading the live store/);
  assert.doesNotMatch(html, /Good choices for your everyday home|Miniket Rice/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
  /* The storefront never links into the staff portal; prose mentions are fine. */
  assert.doesNotMatch(html, /href="\/staff-portal"/);
});

/* Categories, the shop, deals, hot picks, and delivery are real addresses now,
   not anchors into the homepage, so each has to answer on its own. */
test("the storefront's discovery pages are real routes", async () => {
  const paths = [
    "/categories",
    "/products",
    "/deals",
    "/hot-products",
    "/category/rice",
  ];
  const responses = await Promise.all(paths.map((path) => render(path)));

  for (const [index, response] of responses.entries()) {
    assert.equal(response.status, 200, `${paths[index]} should render`);
    const html = await response.text();
    /* Unconfigured, every catalog page shows the same honest checking state
       rather than authored placeholder products. */
    assert.match(html, /Loading the live store/, paths[index]);
    assert.doesNotMatch(html, /href="\/staff-portal"/, paths[index]);
  }
});

/* Delivery is information, not catalog, so an outage must not blank it. */
test("the delivery page stands on its own without the live catalog", async () => {
  const response = await render("/delivery");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /<title>Delivery \| Adhel Mart<\/title>/);
  assert.match(html, /How an order reaches you/);
  assert.match(html, /Cash on delivery/);
  /* The charge comes from the shop's delivery settings, so it cannot drift
     from what checkout actually bills. Supabase is blanked for these runs, so
     the page renders the fallback figure — asserted from the module rather
     than written here, because the shop can change the price from the portal.
     With the offer off, the threshold must not be on the page at all. */
  assert.ok(html.includes(formatBdt(standardDeliveryFee)));
  assert.doesNotMatch(html, FREE_DELIVERY_COPY);
  assert.doesNotMatch(html, /Loading the live store/);
});

/* About, contact, and terms are information pages like delivery: they must
   answer in full when the catalog is down, and every figure on them has to be
   the shop's own. */
test("the about, contact, and terms pages stand on their own", async () => {
  const pages = [
    { path: "/about", title: "About", body: /Simple rules we shop by/ },
    { path: "/contact", title: "Contact", body: /Write your message here/ },
    { path: "/terms", title: "Terms &amp; Conditions", body: /Returns and problems/ },
  ];

  for (const page of pages) {
    const response = await render(page.path);
    assert.equal(response.status, 200, `${page.path} should render`);
    const html = await response.text();
    assert.match(html, new RegExp(`<title>${page.title} \\| Adhel Mart</title>`), page.path);
    assert.match(html, page.body, page.path);
    assert.doesNotMatch(html, /Loading the live store/, page.path);
    assert.doesNotMatch(html, /href="\/staff-portal"/, page.path);
    /* Both channels reach every page, taken from the one contact module. */
    assert.match(html, /contact@example\.com/, page.path);
    assert.match(html, /wa\.me\/8801712345678/, page.path);
  }

  /* The terms quote the delivery charge, so it comes from the same module
     checkout bills from — never typed into the prose — and, with the offer
     off, they promise no free delivery. */
  const terms = await (await render("/terms")).text();
  assert.ok(terms.includes(formatBdt(standardDeliveryFee)));
  assert.doesNotMatch(terms, FREE_DELIVERY_COPY);
  const contact = await (await render("/contact")).text();
  assert.doesNotMatch(contact, FREE_DELIVERY_COPY);
  /* The composer offers no form that posts nowhere: the send buttons are
     links into the shopper's own WhatsApp and mail app. */
  assert.match(contact, /href="https:\/\/wa\.me\/8801712345678\?text=/);
  assert.match(contact, /href="mailto:contact@example\.com\?subject=/);
  /* The header's search box is the only form on the page. */
  assert.doesNotMatch(contact, /<form(?![^>]*header-search)/);
});

test("the header and footer link to the new pages instead of homepage anchors", async () => {
  const html = await (await render()).text();

  for (const href of [
    "/categories",
    "/products",
    "/deals",
    "/hot-products",
    "/delivery",
    "/about",
    "/contact",
    "/terms",
  ]) {
    assert.match(html, new RegExp(`href="${href}"`), `${href} should be linked`);
  }

  /* With nothing saved, the footer advertises the two ways the checkout can
     actually be paid and no social links at all — never a placeholder. */
  assert.match(html, /We accept/);
  assert.match(html, /Cash on delivery/);
  assert.match(html, /bKash/);
  assert.doesNotMatch(html, /Follow us/);
  /* The announcement bar states the flat charge; the free-delivery line it
     used to carry is gone along with the offer. */
  /* React separates adjacent text children with empty comment nodes, so
     the bar's "Flat ", the amount and " delivery" arrive with markers
     between them; the copy is checked with those stripped. */
  assert.ok(
    html
      .replace(/<!-- -->/g, "")
      .includes(`Flat ${formatBdt(standardDeliveryFee)} delivery`),
  );
  assert.doesNotMatch(html, FREE_DELIVERY_COPY);
});

test("the staff portal lives on its own route behind a sign-in screen", async () => {
  const response = await render("/staff-portal");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /Staff portal/);
  assert.match(html, /Sign in/);
  assert.doesNotMatch(html, /contact@example\.com/);
  /* The workspace itself must not ship before sign-in. */
  assert.doesNotMatch(html, /Stock movement ledger/);

  /* The old shared address is gone; the portal is fully separate now. */
  const legacy = await render("/admin");
  assert.equal(legacy.status, 404);
});

test("the hero banner editor is wired into the administration shell", async () => {
  const [source, section] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../app/staff-portal/hero-banner-section.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(source, /label: "Hero"/);
  assert.match(source, /<HeroBannerSection/);
  /* Leaving the editor with unsaved work has to be confirmed, including via
     the storefront link, which is a client navigation. The guard is shared with
     the homepage sections editor, which batches its saves the same way. */
  assert.match(source, /confirmLeavingEditor/);
  assert.match(source, /Discard unsaved hero banner changes\?/);
  /* The export chain ends in a bare else that assumes staff access. */
  assert.match(source, /The hero banner has nothing to export/);

  assert.match(section, /loadHeroBannerAdmin/);
  assert.match(section, /saveHeroBannerConfig/);
  assert.match(section, /uploadHeroImage/);
  assert.match(section, /URL\.revokeObjectURL/);
});

test("the homepage sections editor is wired into the administration shell", async () => {
  const [source, section] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(
      new URL("../app/staff-portal/homepage-sections-section.tsx", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(source, /label: "Homepage"/);
  assert.match(source, /<HomepageSectionsSection/);
  /* Same batched-save guard as the hero editor. */
  assert.match(source, /Discard unsaved homepage section changes\?/);
  /* The export chain ends in a bare else that assumes staff access. */
  assert.match(source, /Homepage sections have nothing to export/);

  assert.match(section, /loadHomepageSectionsAdmin/);
  assert.match(section, /saveHomepageSections/);
  assert.match(section, /validateHomepageSections/);
});

/* Deleting must stay the counterpart to hiding rather than replacing it, and the
   line between them is what a customer did versus what the warehouse did. */
test("products can be deleted as well as archived", async () => {
  const [source, migration] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(
      new URL(
        "../supabase/migrations/20260730000400_delete_catalog_item_policy.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(source, /deleteCatalogItem/);
  assert.match(source, /window\.confirm\(/);
  /* Archiving is still offered, so a product with orders has somewhere to go. */
  assert.match(source, /item\.published \? "Hide" : "Publish"/);

  /* Customer records block the delete. So does the stock ledger, which is
     append-only: stock_movements_are_immutable rejects a delete outright, so the
     function has to refuse first and explain, never route around the trigger. */
  for (const record of ["order_items", "return_items", "stock_movements"]) {
    assert.match(
      migration,
      new RegExp(`from public\\.${record}\\s`),
      `${record} should be checked as a blocker`,
    );
    assert.doesNotMatch(
      migration,
      new RegExp(`delete from public\\.${record}\\s`),
      `${record} must never be deleted`,
    );
  }
  /* Nothing may disable, drop, or bypass the immutability guarantee. */
  assert.doesNotMatch(migration, /session_replication_role/);
  assert.doesNotMatch(migration, /disable trigger/i);
  assert.doesNotMatch(migration, /drop trigger/i);

  /* Warehouse paperwork is removed, in the order the foreign keys demand. */
  const order = [
    "purchase_order_receipt_items",
    "purchase_order_items",
    "inventory_balances",
    "products",
  ].map((table) => {
    const at = migration.indexOf(`delete from public.${table}`);
    assert.ok(at > -1, `${table} should be deleted`);
    return at;
  });

  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    "deletes must run in foreign-key order",
  );
  assert.match(migration, /Only an administrator or manager can delete a product/);
});

/* A rating is only worth showing if it came from a real buyer, so the table
   must have no way in except the function that checks the order history. */
test("product reviews can only be written by a shopper who received the product", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20260808000200_product_reviews.sql", import.meta.url),
    "utf8",
  );

  assert.match(migration, /alter table public\.product_reviews enable row level security/);
  /* No insert or update policy exists at all: save_product_review is the only
     writer, and it is security definer. */
  assert.doesNotMatch(migration, /create policy[\s\S]*?for insert/i);
  assert.doesNotMatch(migration, /create policy[\s\S]*?for update/i);
  assert.match(migration, /if not private\.has_purchased_product\(target_product_id\) then/);
  assert.match(migration, /'paid'::public\.order_status/);
  assert.match(migration, /'fulfilled'::public\.order_status/);
  /* An order that never arrived, or was undone, earns nothing. */
  for (const status of ["draft", "pending_payment", "cancelled", "refunded"]) {
    assert.doesNotMatch(
      migration,
      new RegExp(`'${status}'::public\\.order_status`),
      `${status} must not qualify a shopper to review`,
    );
  }
  /* An anonymous cart session is not an account. */
  assert.match(migration, /is_anonymous/);

  /* The public read must not expose who wrote the review beyond a first name. */
  assert.match(migration, /split_part\(coalesce\(c\.full_name, ''\), ' ', 1\)/);
  const publicRead = migration.slice(
    migration.indexOf("function public.get_product_reviews"),
    migration.indexOf("function public.save_product_review"),
  );
  for (const column of ["email", "phone", "photo_url"]) {
    assert.doesNotMatch(
      publicRead,
      new RegExp(`\\b${column}\\b`),
      `${column} must not reach the public review list`,
    );
  }
  /* The customer id is a join key inside the function and never a field it
     returns, so a reviewer cannot be matched back to an order. */
  assert.doesNotMatch(publicRead, /'customer_id'/);

  /* Only signed-in shoppers may write; reading stays open to the storefront. */
  assert.match(migration, /grant execute on function public\.get_product_reviews\(uuid\) to anon, authenticated/);
  assert.match(migration, /grant execute on function public\.save_product_review\(uuid, integer, text\) to authenticated/);
  assert.doesNotMatch(migration, /save_product_review\(uuid, integer, text\) to anon/);
});

/* Granting a function to authenticated does not take it away from anon:
   PostgreSQL grants EXECUTE to PUBLIC on creation, and Supabase's default
   privileges add an explicit anon entry on top. Both have to be revoked, or
   the storefront's anonymous cart session can reach a write. */
test("review writes are revoked from the anonymous storefront role", async () => {
  const grants = await readFile(
    new URL("../supabase/migrations/20260808000400_product_review_grants.sql", import.meta.url),
    "utf8",
  );

  for (const fn of [
    "save_product_review\\(uuid, integer, text\\)",
    "delete_product_review\\(uuid\\)",
    "get_my_product_review\\(uuid\\)",
  ]) {
    assert.match(
      grants,
      new RegExp(`revoke all on function public\\.${fn} from public`),
      `${fn} must lose the implicit PUBLIC grant`,
    );
    assert.match(
      grants,
      new RegExp(`revoke execute on function public\\.${fn} from anon`),
      `${fn} must lose the anon grant Supabase adds by default`,
    );
    assert.doesNotMatch(
      grants,
      new RegExp(`grant execute on function public\\.${fn} to anon`),
      `${fn} must never be handed back to anon`,
    );
  }

  /* Reading stays open, deliberately. */
  assert.match(grants, /grant execute on function public\.get_product_reviews\(uuid\) to anon, authenticated/);
});

/* The shopper's own review is readable so the form opens on what they wrote,
   and the function takes no customer argument, so it cannot be aimed at
   anybody else's review. */
test("a shopper can read back only their own review", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20260808000300_product_review_own_read.sql", import.meta.url),
    "utf8",
  );

  assert.match(migration, /create or replace function public\.get_my_product_review\(target_product_id uuid\)/);
  assert.match(migration, /security definer/);
  assert.match(migration, /private\.current_customer_id\(\)/);
  /* No caller-supplied identity anywhere in the signature or the body. */
  assert.doesNotMatch(migration, /target_customer|customer_id uuid/);
});

test("the administration workspace includes purchase-order creation controls", async () => {
  const source = await readFile(
    new URL("../app/staff-portal/page.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /"purchase_order"/);
  assert.match(source, /createPurchaseOrder/);
  /* The dialog is a sale-style split: a picker pane feeds the order lines. */
  assert.match(source, /purchase-order-split/);
  assert.match(source, /addPurchaseOrderLine\(id\)/);
  assert.match(source, /updatePurchaseOrderStatus/);
  assert.doesNotMatch(
    source,
    /Purchase-order creation is the next purchasing step/,
  );
});

test("the administration export action creates section-aware CSV files", async () => {
  const source = await readFile(
    new URL("../app/staff-portal/page.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /exportCurrentSection/);
  assert.match(source, /downloadCsv/);
  assert.match(source, /Buy rate BDT/);
  assert.match(source, /Profit per unit BDT/);
  assert.match(source, /Payment status/);
  assert.match(source, /Total spent BDT/);
  assert.doesNotMatch(source, /The current view is ready for CSV export/);
});

test("managers can dispose recorded damaged stock through the admin workflow", async () => {
  const [pageSource, inventorySource] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/supabase/inventory.ts", import.meta.url), "utf8"),
  ]);

  assert.match(pageSource, /"dispose"/);
  assert.match(pageSource, /quantity > item\.damaged/);
  assert.match(pageSource, /const client = requireWorkflowClient\(\)/);
  assert.doesNotMatch(pageSource, /changeLocalBalance\(item, -quantity, -quantity\)/);
  assert.match(pageSource, /await disposeDamagedStock/);
  assert.match(inventorySource, /client\.rpc\("dispose_damaged_stock"/);
});

test("administrators can manage audited staff access from the dashboard", async () => {
  const [pageSource, adminSource] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/supabase/admin.ts", import.meta.url), "utf8"),
  ]);

  assert.match(pageSource, /access: "Staff access"/);
  assert.match(pageSource, /aria-label="Staff access summary"/);
  assert.match(
    pageSource,
    /You can review team access\. An administrator must make changes\./,
  );
  assert.match(pageSource, /Only administrators can change staff access/);
  assert.match(pageSource, /await updateStaffAccess/);
  assert.match(adminSource, /client\.rpc\("set_user_role"/);
});

test("reports an explicit Supabase configuration state", async () => {
  const response = await render("/api/system/status");
  assert.equal(response.status, 503);

  const payload = await response.json();
  assert.equal(payload.status, "not_configured");
  assert.match(payload.message, /Supabase/);
});

test("server-renders the customer commerce routes", async () => {
  const [checkout, account, confirmation] = await Promise.all([
    render("/checkout"),
    render("/account"),
    render("/order-confirmation"),
  ]);

  assert.equal(checkout.status, 200);
  assert.equal(account.status, 200);
  assert.equal(confirmation.status, 200);

  assert.match(await checkout.text(), /Preparing your secure checkout/);
  const accountHtml = await account.text();
  assert.match(accountHtml, /Continue shopping/);
  /* Only the browser holds the session, so the server has no shopper to render
     the portal for and must not ship the tabs with it — an order history in
     public HTML is always somebody else's. */
  assert.doesNotMatch(accountHtml, /Order history/);
  const confirmationHtml = await confirmation.text();
  assert.match(confirmationHtml, /Verifying your order/);
  assert.doesNotMatch(confirmationHtml, /Thank you\. We have your order/);
});

/* Signing in and signing up are addresses a shopper can be sent to and
   bookmark, so each has to answer on its own and stay as free of staff links as
   the rest of the storefront. */
test("the sign-in and sign-up doors are public routes", async () => {
  const paths = ["/login", "/signup"];
  const responses = await Promise.all(paths.map((path) => render(path)));
  const pages = await Promise.all(
    responses.map(async (response, index) => ({
      path: paths[index],
      status: response.status,
      html: await response.text(),
    })),
  );

  for (const page of pages) {
    assert.equal(page.status, 200, `${page.path} should render`);
    assert.doesNotMatch(page.html, /href="\/staff-portal"/, page.path);
    /* A door is not the room behind it. */
    assert.doesNotMatch(page.html, /Order history/, page.path);
  }

  assert.match(pages[0].html, /<title>Log in \| Adhel Mart<\/title>/);
  assert.match(pages[1].html, /<title>Sign up \| Adhel Mart<\/title>/);
});

test("the staff workspace paginates real rows and uses one fulfillment location", async () => {
  const source = await readFile(
    new URL("../lib/supabase/admin.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /loadAllPages\("Stock movements"/);
  assert.match(source, /left\.code === "MAIN"/);
  assert.match(source, /const inventory: InventoryItem\[\] = variants\.flatMap/);
  assert.match(source, /balance\?\.on_hand \?\? 0/);
  assert.doesNotMatch(source, /\.limit\(200\)/);
});

test("the staff offline shell cannot replace public storefront routes", async () => {
  const [pageSource, workerSource] = await Promise.all([
    readFile(new URL("../app/staff-portal/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../public/sw.js", import.meta.url), "utf8"),
  ]);

  assert.match(pageSource, /scope: "\/staff-portal"/);
  assert.match(workerSource, /url\.pathname\.startsWith\("\/staff-portal"\)/);
});

test("customer checkout cannot create local preview orders or unverified confirmations", async () => {
  const [commerce, checkout, confirmation, callback] = await Promise.all([
    readFile(new URL("../app/commerce-context.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/checkout/checkout-client.tsx", import.meta.url), "utf8"),
    readFile(
      new URL(
        "../app/order-confirmation/order-confirmation-client.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(new URL("../app/auth/callback/route.ts", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(commerce, /PREVIEW-|adhel-preview-order/);
  assert.match(commerce, /checkoutAttemptKey/);
  /* Checkout may offer only the methods public.place_order accepts. bKash was
     added once that wrapper could take a transaction reference; nagad and card
     are still refused by the database, so offering them would produce orders
     the shop cannot process. */
  assert.match(checkout, /value="cash_on_delivery"/);
  assert.match(checkout, /value="bkash"/);
  assert.doesNotMatch(checkout, /value="nagad"|value="card"/);
  /* A bKash order is unverifiable without the transaction ID, so both fields
     are required rather than a convenience. */
  assert.match(checkout, /name="bkashReference"[\s\S]{0,400}?required/);
  assert.match(checkout, /name="bkashSender"[\s\S]{0,400}?required/);
  assert.match(confirmation, /getOrders\(\)/);
  assert.match(confirmation, /item\.id === orderId/);
  assert.match(callback, /value\.startsWith\("\/\/"\)/);
});

test("the staff order detail shows what the customer wrote and paid with", async () => {
  const pageSource = await readFile(
    new URL("../app/staff-portal/page.tsx", import.meta.url),
    "utf8",
  );

  /* The checkout order note was stored on every order and rendered nowhere,
     which made the field on the storefront worse than absent: a customer could
     write "call before 6pm" and no one would ever read it. */
  assert.match(pageSource, /<dt>Order note<\/dt>/);
  assert.match(pageSource, /order\.notes\?\.trim\(\)/);
  /* Nothing verifies a bKash transaction ID automatically, so staff have to be
     able to read it off the order to match it against the statement. */
  assert.match(pageSource, /<dt>Transaction ID<\/dt>/);
  assert.match(pageSource, /order\.paymentReference/);
});

test("an unconfigured product route does not render authored product data", async () => {
  const response = await render("/product/ADM-RIC-M25");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /<title>Product \| Adhel Mart<\/title>/);
  assert.match(html, /Loading this product/);
  assert.doesNotMatch(html, /Miniket Rice|Add to bag|৳74 per kg/);
});

test("product cards on the storefront open the detail page", async () => {
  const cardSource = await readFile(
    new URL("../app/product-card.tsx", import.meta.url),
    "utf8",
  );

  /* The card is opened by a stretched link so "Add" stays a real button. */
  assert.match(cardSource, /className="product-open"/);
  assert.match(cardSource, /productPath\(product\.sku\)/);
});

/* Admin-authored rows must show the shop's own card rather than a second one
   built to look like it, or the discount tag, stock pill, rating, and Add
   button drift apart from the main grid the first time either is touched. */
test("homepage sections render the shared product card", async () => {
  const sectionSource = await readFile(
    new URL("../app/home-section.tsx", import.meta.url),
    "utf8",
  );

  assert.match(sectionSource, /import \{ ProductCard \} from "\.\/product-card"/);
  assert.match(sectionSource, /<ProductCard product=\{product\} key=\{product\.id\} \/>/);
});

test("keeps brand assets and removes the disposable starter", async () => {
  const [layout, packageJson] = await Promise.all([
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(layout, /favicon\.png/);
  /* The share image is a JPEG now: the 1 MB PNG it replaced was the
     heaviest file on the site. */
  assert.match(layout, /og\.jpg/);
  await access(new URL("../public/og.jpg", import.meta.url));
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  await access(new URL("../public/adhel-logo.png", import.meta.url));
  await access(new URL("../public/adhel-mark.png", import.meta.url));
  await assert.rejects(access(new URL("app/_sites-preview", projectRoot)));
});

/* The shop's own domain is the one address search engines are told about.
   Every hostname serving this build used to canonicalise to the Vercel one,
   which is why Google kept ranking adhel-one.vercel.app above adhelmart.com. */
test("every storefront page declares www.adhelmart.com as its canonical address", async () => {
  for (const path of ["/", "/products", "/delivery"]) {
    const html = await (await render(path)).text();
    assert.ok(
      html.includes('<link rel="canonical" href="https://www.adhelmart.com'),
      `${path} should canonicalise to the shop domain`,
    );
    assert.ok(
      !html.includes("adhel-one.vercel.app"),
      `${path} still names the Vercel address`,
    );
  }
  const robots = await (await render("/robots.txt")).text();
  assert.ok(robots.includes("Sitemap: https://www.adhelmart.com/sitemap.xml"));
});

/* The Vercel hostnames still answer, but a page fetched there is sent to the
   shop domain with a permanent redirect — the signal Google acts on to drop
   the .vercel.app copy from the index. The connector, its OAuth documents,
   and the scanner's APK stay where the clients holding those URLs expect. */
test("a page fetched on a Vercel hostname is sent to www.adhelmart.com", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-redirect`);
  const { default: worker } = await import(workerUrl.href);
  const env = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const fetchAs = (path, host) =>
    worker.fetch(
      new Request(`http://localhost${path}`, { headers: { host, accept: "text/html" } }),
      env,
      ctx,
    );

  const moved = await fetchAs("/products?q=rice", "adhel-one.vercel.app");
  assert.equal(moved.status, 308);
  assert.equal(moved.headers.get("location"), "https://www.adhelmart.com/products?q=rice");

  const alias = await fetchAs("/", "example.vercel.app");
  assert.equal(alias.status, 308);
  assert.equal(alias.headers.get("location"), "https://www.adhelmart.com/");

  const api = await fetchAs("/api/system/status", "adhel-one.vercel.app");
  assert.notEqual(api.status, 308);

  const home = await fetchAs("/", "www.adhelmart.com");
  assert.equal(home.status, 200);
});
